// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createListeningTasks } from './listeningTasks.mjs'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { transcribeAudioPath } from './transcription.mjs'
import { cleanListeningQuestions, filterListeningCandidates, listeningPolicy, listeningQuestions, listeningQuestionsKey, textbookQuestionsKey, TEXTBOOK_LISTENING_VERSION, requireEnough } from './listeningQuestions.mjs'
import { frequentTextbookWords, groupListeningMaterials, listeningCatalogue, resolveTextbookTrack, textbookListeningText } from './listeningMaterials.mjs'
import { createLearnStore } from './learn.mjs'
import { answers, candidates as legacyCandidates, transcript, sentences } from '../scripts/phase5/fixture.mjs'

vi.mock('./codex.mjs', () => ({ createCodexConnection: vi.fn(() => { throw new Error('禁止真实 Codex') }), friendlyCodexError: (error) => error.message }))
vi.mock('./readingProvider.mjs', () => ({ createReadingConnection: vi.fn(() => { throw new Error('禁止真实 DeepSeek') }), READING_MODEL: 'deepseek-flash' }))
vi.mock('./transcription.mjs', () => ({ transcribeAudioPath: vi.fn(() => { throw new Error('禁止真实 Whisper') }), preferredInstalledModelId: () => undefined, TRANSCRIPTION_SEGMENTATION: 'chunked-v2' }))
const roots = []
const medium = { id: 'audio-1', kind: 'audio', file: 'invented.wav', page: 2, piste: 1, unit: '0', locations: [] }
const official = { kind: 'audio', mediaFile: medium.file, text: transcript, accuracy: 'ocr-verified', gradingEligible: true }
const sourceRef = { kind: 'textbook', id: 'latelier-a1', label: 'Livre inventé A1' }
const book = { id: 'latelier-a1', title: sourceRef.label, sourceRef, units: [{ unit: '0', title: 'Unité inventée', startPage: 2, endPage: 4 }], media: [medium] }
const corpus = { text: `${answers.join(' ')}. Encore ${answers.join(' ')}.`, accuracy: 'ocr-verified', gradingEligible: true }
const input = { textbook: book.id, media: medium.id, level: 'A1' }
const response = (value) => ({ choices: [{ message: { content: JSON.stringify(value) } }] })
const candidates = { ...legacyCandidates,
  gist: [...legacyCandidates.gist, { ...legacyCandidates.gist[0], question: 'Quelle action ouvre ce récit ?' }],
  points: sentences.slice(0, 4).map((evidence, i) => ({ summaryZh: `自编要点 ${i}`, evidence: [evidence] })),
  discrimination: [3, 4].map((i) => { const word = i === 3 ? 'porte' : 'cherche'; return { sentence: sentences[i].replace(word, '___'), options: [word, `${word}ra`, `${word}rait`],
    answer: 0, evidence: sentences[i], explanationZh: '自编现在时形式' } }),
  sentences: [6, 7].map((i) => ({ answer: sentences[i], cue: `第 ${i + 1} 句`, explanationZh: '自编听写' })),
}
const drafter = () => ({ complete: vi.fn(async () => response(candidates)) })
// Serves fixed guesses in candidate order, however the blind check splits them into requests.
const inOrder = (all) => { const used = { gist: 0, discrimination: 0, gaps: 0 }
  return vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
    const take = (k) => (all[k] ?? []).slice(used[k], used[k] += p[k].length)
    return { choices: [{ message: { content: JSON.stringify({ gist: take('gist'), discrimination: take('discrimination'), gaps: take('gaps') }) } }] } }) }
const withoutGroupIds = ({ cacheKey: _key, questions, ...group }) => ({ ...group, questions: questions.map(({ itemId: _id, ...q }) => q) })
const sentAll = (fake) => fake.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
  .reduce((all, p) => ({ gist: [...all.gist, ...p.gist], discrimination: [...all.discrimination, ...p.discrimination], gaps: [...all.gaps, ...p.gaps] }), { gist: [], discrimination: [], gaps: [] })

// Options reach the guesser shuffled, so a guesser that always misses has to read them, not count positions.
const keysOf = (draft) => new Set([...draft.gist, ...draft.discrimination ?? []].map((q) => q.options[q.answer]))
const guesser = (draft = candidates) => {
  const keys = keysOf(draft), miss = ({ options }) => options.findIndex((option) => !keys.has(option))
  return { complete: vi.fn(async (body) => {
    const payload = JSON.parse(body.messages[1].content)
    return response({ gist: payload.gist.map(miss), gaps: payload.gaps.map(() => 'inconnu'), discrimination: payload.discrimination.map(miss) })
  }) }
}
async function fixture(transcripts = [official, corpus]) {
  const root = await mkdtemp(join(tmpdir(), 'parcours-listening-test-')); roots.push(root)
  const content = join(root, 'content'), directory = join(root, 'learn'), folder = join(content, 'textbooks', book.id)
  await mkdir(join(folder, 'media'), { recursive: true })
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(book))
  await writeFile(join(folder, 'transcripts.json'), JSON.stringify(transcripts))
  await writeFile(join(folder, 'media', medium.file), Buffer.from('synthetic audio; decoder is replaced'))
  return { content, directory, folder }
}
afterEach(async () => {
  expect(createCodexConnection).not.toHaveBeenCalled()
  expect(createReadingConnection).not.toHaveBeenCalled()
  expect(transcribeAudioPath).not.toHaveBeenCalled()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  vi.clearAllMocks()
})
describe('textbook listening catalogue and reliability', () => {
  it.each([
    ['Mina ouvre la porte.', true],
    ['Mina ouvre la porte puis regarde le jardin.', true],
    ['Mina ouvre la porte puis regarde le jardin avec sa petite voisine.', false],
  ])('checks the word boundary before drafting: %s', async (text, listenOnly) => {
    const options = await fixture([{ ...official, text }])
    const track = (await listeningCatalogue([], options))[0].units[0].tracks[0]
    expect(track).toMatchObject({ gist: !listenOnly, dictation: false, listenOnly })
    if (listenOnly) {
      const provider = drafter(), guessProvider = guesser(), transcribe = vi.fn()
      expect(await listeningQuestions(input, { ...options, provider, guessProvider, transcribe })).toMatchObject({ listenOnly: true, questions: [] })
      expect(provider.complete).not.toHaveBeenCalled()
      expect(guessProvider.complete).not.toHaveBeenCalled()
      expect(transcribe).not.toHaveBeenCalled()
    }
  })
  it('counts only reviewed words, and needs three frequent gaps plus four words per required gap', () => {
    const eleven = 'Mina ouvre la porte puis regarde le jardin avec sa voisine.'
    const twelve = 'Mina ouvre la porte puis regarde le jardin avec sa petite voisine.'
    const frequentWords = new Set(['porte', 'jardin', 'voisine'])
    const partial = { ...official, text: twelve, tokens: [{ start: 0, end: 20, accuracy: 'ocr-verified' }, { start: 21, end: twelve.length, accuracy: 'ocr' }] }
    expect(listeningPolicy('A1', true, { transcript: partial, frequentWords })).toMatchObject({ gist: 0, gaps: 0, minGaps: 0 })
    expect(listeningPolicy('A1', true, { transcript: { ...official, text: 'Jardin. Porte. Voisine.' }, frequentWords })).toMatchObject({ gist: 0, gaps: 0 })
    expect(listeningPolicy('A1', true, { transcript: { ...official, text: eleven }, frequentWords })).toMatchObject({ gist: 0, gaps: 0 })
    expect(listeningPolicy('A1', true, { transcript: { ...official, text: twelve }, frequentWords })).toMatchObject({ gist: 1, gaps: 5, minGaps: 3 })
    expect(listeningPolicy('A2', true, { transcript: { ...official, text: twelve }, frequentWords: new Set(['porte', 'jardin']) })).toMatchObject({ gist: 1, gaps: 0 })
    expect(listeningPolicy('A1', true, { transcript: { ...official, text: twelve, tokens: [{ start: 0, end: twelve.length, accuracy: 'ocr' }] }, frequentWords })).toMatchObject({ gist: 0, gaps: 0 })
    const words = (n) => Array.from({ length: n }, (_, i) => `mot${i}`).join(' ')
    expect(listeningPolicy('B1', true, { transcript: { ...official, text: words(31) }, frequentWords })).toMatchObject({ gist: 3, gaps: 0 })
    expect(listeningPolicy('B1', true, { transcript: { ...official, text: words(32) }, frequentWords })).toMatchObject({ gist: 3, gaps: 8, minGaps: 8 })
  })
  it('keeps a track with eleven words listen-only even when three words are frequent', async () => {
    const text = 'Mina ouvre la porte puis regarde le jardin avec sa voisine.'
    const options = await fixture([{ ...official, text }, { ...corpus, text: 'porte jardin voisine porte jardin voisine' }])
    expect((await listeningCatalogue([], options))[0].units[0].tracks[0]).toMatchObject({ gist: false, dictation: false, listenOnly: true })
    const provider = drafter()
    expect(await listeningQuestions(input, { ...options, provider, guessProvider: guesser() })).toMatchObject({ listenOnly: true, questions: [] })
    expect(provider.complete).not.toHaveBeenCalled()
  })
  it('keeps fewer cleaned candidates than the level minimum, but not none', () => {
    const text = 'Mina ouvre la porte puis regarde le jardin avec sa petite voisine.'
    const policy = listeningPolicy('A1', true, { transcript: { ...official, text }, frequentWords: new Set(['porte', 'jardin', 'voisine']) })
    const gaps = [['Mina ouvre la ___', 'porte'], ['regarde le ___', 'jardin']].map(([sentence, answer]) => ({ sentence, answer, explanationZh: '自编词义' }))
    expect(cleanListeningQuestions({ gist: [], gaps }, text, policy).gaps.map((q) => q.answer)).toEqual(['porte', 'jardin'])
    expect(() => requireEnough(cleanListeningQuestions({ gist: [], gaps: [] }, text, policy), policy)).toThrow('题目不足')
  })
  it.each(['ocr', 'asr', 'draft'])('uses a short unverified %s text as a read-only estimate', async (accuracy) => {
    const options = await fixture(accuracy === 'draft' ? [] : [{ ...official, text: 'Mina ouvre la porte.', accuracy }])
    if (accuracy === 'draft') await writeFile(join(options.folder, 'asr-drafts.json'), JSON.stringify([{ file: medium.file, text: 'Mina ouvre la porte.', segmentation: 'chunked-v2' }]))
    expect((await listeningCatalogue([], options))[0].units[0].tracks[0].listenOnly).toBe(true)
    const transcribe = vi.fn(), provider = drafter(), guessProvider = guesser()
    expect(await listeningQuestions(input, { ...options, transcribe, provider, guessProvider })).toMatchObject({ listenOnly: true })
    expect(transcribe).not.toHaveBeenCalled()
    expect(provider.complete).not.toHaveBeenCalled()
    expect(guessProvider.complete).not.toHaveBeenCalled()
  })
  it('persists a short ASR conclusion and reuses it in catalogue, material and subsequent requests', async () => {
    const options = await fixture([]), transcribe = vi.fn(async () => ({ text: 'Mina ouvre la porte.', truncated: false }))
    const provider = drafter(), guessProvider = guesser()
    expect((await listeningCatalogue([], options))[0].units[0].tracks[0].listenOnly).toBe(false)
    const run = () => listeningQuestions(input, { ...options, transcribe, provider, guessProvider })
    expect(await run()).toMatchObject({ listenOnly: true, questions: [] })
    const cacheDir = join(options.directory, 'listening-transcripts')
    const [cache] = await readdir(cacheDir)
    expect(JSON.parse(await readFile(join(cacheDir, cache), 'utf8')).listenOnly).toBe(true)
    expect((await listeningCatalogue([], options))[0].units[0].tracks[0].listenOnly).toBe(true)
    expect((await resolveTextbookTrack(input, options)).material.listenOnly).toBe(true)
    expect(await run()).toMatchObject({ listenOnly: true })
    expect(transcribe).toHaveBeenCalledOnce()
    expect(provider.complete).not.toHaveBeenCalled()
    expect(guessProvider.complete).not.toHaveBeenCalled()
    // Replacing the audio or importing a reliable transcript invalidates the conclusion.
    await writeFile(join(options.folder, 'media', medium.file), 'different authored audio')
    expect((await resolveTextbookTrack(input, options)).material.listenOnly).toBe(false)
    await writeFile(join(options.folder, 'transcripts.json'), JSON.stringify([official, corpus]))
    expect((await resolveTextbookTrack(input, options)).material).toMatchObject({ listenOnly: false, dictation: true })
  })
  it('groups book/unit/track, keeps unknown units honest, excludes videos, shows persisted last result', () => {
    const books = [{ manifest: { ...book, media: [...book.media, { ...medium, id: 'video', kind: 'video' }, { ...medium, id: 'unknown', page: null, unit: null, file: 'unknown.wav' }] }, transcripts: [official, corpus] }]
    const [group] = groupListeningMaterials(books, [{ sourceRef: { ...sourceRef, media: medium.id }, correct: 3, total: 5, at: '2026-10-29' }])
    expect(group.units.map((u) => u.unit)).toEqual(['0', null])
    expect(group.units[0].tracks).toHaveLength(1)
    expect(group.units[0].tracks[0]).toMatchObject({ dictation: true, sourceRef: { media: 'audio-1', unit: '0', page: 2 }, lastResult: { correct: 3, total: 5 } })
    expect(group.units[1]).toMatchObject({ title: '单元待核对', tracks: [{ dictation: false }] })
    // Tasks read the known length; an unknown length stays absent instead of looking short.
    expect(group.units[0].tracks[0].usableWords).toBeGreaterThan(0)
    expect(group.units[1].tracks[0]).not.toHaveProperty('usableWords')
    // The book goes by its shelf name, not the file's own long title.
    const [named] = groupListeningMaterials([{ ...books[0], manifest: { ...books[0].manifest, title: 'Livre inventé niv A1 éd2099 Livre numérique élève' } }])
    expect(named.title).toBe('Livre inventé A1')
    expect(named.units[0].tracks[0]).toMatchObject({ source: { name: 'Livre inventé A1' }, sourceRef: { label: 'Livre inventé A1' } })
  })
  it.each(['ocr', 'asr'])('does not use %s as a dictation reference even if a flag is mistakenly true', async (accuracy) => {
    const options = await fixture([{ ...official, accuracy }])
    expect((await resolveTextbookTrack(input, options)).material.dictation).toBe(false)
    const transcribe = vi.fn(async () => ({ text: transcript, truncated: false }))
    const result = await textbookListeningText(input, { ...options, transcribe })
    expect(result).toMatchObject({ reliable: false, accuracy: 'asr', text: transcript })
    expect(transcribe).toHaveBeenCalledOnce()
  })
  it('requires gradingEligible, selects by media identity, and will not match unrelated same-page text', async () => {
    const options = await fixture([{ ...official, gradingEligible: false }, { ...official, mediaFile: 'other.wav', page: 2 }])
    expect((await resolveTextbookTrack(input, options)).material.dictation).toBe(false)
    await writeFile(join(options.folder, 'transcripts.json'), JSON.stringify([{ ...official, mediaFile: 'other.wav', page: 2 }]))
    expect((await resolveTextbookTrack(input, options)).transcript).toBeUndefined()
    await writeFile(join(options.folder, 'transcripts.json'), JSON.stringify([{ ...official, verifiedRatio: 0.94 }]))
    expect((await resolveTextbookTrack(input, options)).material.dictation).toBe(false)
  })
  it('allows reviewed joined B-level text and only the verified word spans in A-level text', () => {
    const from = transcript.indexOf('jardin')
    const verified = { ...official, tokens: [...transcript.matchAll(/\p{L}+/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length, accuracy: m.index === from ? 'ocr' : 'ocr-verified' })) }
    const policy = listeningPolicy('A1', true, { transcript: verified, frequentWords: new Set(answers) })
    const clean = cleanListeningQuestions(candidates, transcript, policy)
    expect(clean.gaps.map((q) => q.answer)).not.toContain('jardin')
    expect(clean.gist.map((q) => q.evidence)).not.toContain(candidates.gist[0].evidence)
    const b = { ...official, accuracy: 'joined' }
    expect(cleanListeningQuestions(candidates, transcript, listeningPolicy('B1', true, { transcript: b })).gaps).toHaveLength(8)
  })
  it('counts >=3 exact normalized word forms, retaining accents, excluding unverified and duplicate text', () => {
    expect([...frequentTextbookWords([official, corpus])]).toEqual(expect.arrayContaining(answers))
    expect(frequentTextbookWords([official, official, official]).has('jardin')).toBe(false)
    expect(frequentTextbookWords([{ ...official, text: 'Été été été. ete ete.' }]).has('été')).toBe(true)
    expect(frequentTextbookWords([{ ...official, text: 'Été été été. ete ete.' }]).has('ete')).toBe(false)
    expect(frequentTextbookWords([{ ...official, text: 'rare rare rare', tokens: [{ start: 0, end: 14, accuracy: 'ocr' }] }]).size).toBe(0)
  })
  it('uses current complete imported ASR, caches local ASR outside content, and rejects truncation', async () => {
    const options = await fixture([]), transcribe = vi.fn(async () => ({ text: transcript, truncated: false }))
    const before = await readFile(join(options.folder, 'transcripts.json'), 'utf8')
    const first = await textbookListeningText(input, { ...options, transcribe })
    expect((await textbookListeningText(input, { ...options, transcribe })).version).toBe(first.version)
    expect(transcribe).toHaveBeenCalledOnce()
    expect(await readFile(join(options.folder, 'transcripts.json'), 'utf8')).toBe(before)
    await writeFile(join(options.folder, 'media', medium.file), 'changed audio')
    await expect(textbookListeningText(input, { ...options, transcribe: async () => ({ text: 'partiel', truncated: true }) })).rejects.toThrow('不完整')
    await writeFile(join(options.folder, 'asr-drafts.json'), JSON.stringify([{ file: medium.file, text: transcript, segmentation: 'chunked-v2' }]))
    expect((await textbookListeningText(input, options)).accuracy).toBe('asr')
  })
  it('rejects unsupported/exam ids and symlink audio, and reports a missing installed model', async () => {
    const options = await fixture([])
    await expect(resolveTextbookTrack({ textbook: 'abc-delf-b2', media: medium.id }, options)).rejects.toThrow('没有')
    await expect(textbookListeningText(input, options)).rejects.toThrow('安装本机转写模型')
    const target = join(options.folder, 'media', medium.file)
    await rm(target); await symlink(join(options.folder, 'manifest.json'), target)
    await expect(textbookListeningText(input, options)).rejects.toThrow('符号链接')
    expect((await listeningCatalogue([], options))[0].id).toBe(book.id)
  })
})
describe('level-specific questions, cache and persisted metrics', () => {
  it.each([['A1', 39, 1], ['A1', 40, 3], ['A1', 41, 3], ['A2', 39, 1], ['A2', 40, 3]])('targets %s gist count at %i usable words', async (level, count, target) => {
    const extra = count - transcript.split(/\s+/u).length
    const text = `${transcript} ${Array.from({ length: extra }, () => 'Mot').join(' ')}`
    const options = await fixture([{ ...official, text }, corpus]), provider = drafter()
    const result = await listeningQuestions({ ...input, level }, { ...options, provider, guessProvider: guesser() })
    expect(result.questions.filter((q) => q.kind === 'gist')).toHaveLength(target)
    expect(result.questions.filter((q) => q.kind === 'gap')).toHaveLength(5)
    expect(provider.complete.mock.calls[0][0].messages[0].content).toContain(`目标 ${target}，最低 ${Math.ceil(target / 2)}`)
  })
  it('names the programme by the textbook label, not the file title', async () => {
    const options = await fixture()
    await writeFile(join(options.folder, 'manifest.json'), JSON.stringify({ ...book, title: 'Livre inventé niv A1 éd2099 Livre numérique élève' }))
    const blind = guesser()
    await listeningQuestions(input, { ...options, provider: drafter(), guessProvider: blind })
    expect(blind.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content).programme)).toEqual(expect.arrayContaining([sourceRef.label]))
    expect(new Set(blind.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content).programme))).toEqual(new Set([sourceRef.label]))
  })
  it('does not count unverified words toward the second gist threshold', () => {
    const text = Array.from({ length: 40 }, (_, i) => `mot${i}`).join(' ')
    const tokens = [...text.matchAll(/\w+/gu)].map((m, i) => ({ start: m.index, end: m.index + m[0].length, accuracy: i === 39 ? 'ocr' : 'ocr-verified' }))
    expect(listeningPolicy('A1', true, { transcript: { ...official, text, tokens }, frequentWords: new Set() })).toMatchObject({ gist: 1, minGist: 1 })
  })
  it('keeps a textbook session below its gap minimum with a note, also when reopened from the cache', async () => {
    const options = await fixture(), provider = drafter()
    const guessProvider = { complete: async ({ messages }) => {
      const visible = JSON.parse(messages[1].content)
      return response({ gist: visible.gist.map(() => 2), gaps: answers.map((word, i) => i < 2 ? 'inconnu' : word), discrimination: [] })
    } }
    const note = '这条音轨能出的挖空题较少（挖空 2/3）。'
    const first = await listeningQuestions(input, { ...options, provider, guessProvider })
    expect(first.warnings).toEqual([note])
    expect(first.questions.filter((q) => q.kind === 'gap')).toHaveLength(2)
    await expect(readFile(join(options.directory, 'ai-status', 'listening-diagnostics.jsonl'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    const again = await listeningQuestions(input, { ...options, provider, guessProvider })
    expect(provider.complete).toHaveBeenCalledOnce()
    expect(again).toMatchObject({ cacheKey: first.cacheKey, warnings: [note] })
  })
  it('reports actual stages and saved effort; shutdown before filtering prevents the second model and cache write', async () => {
    const options = await fixture(), provider = drafter(), guessProvider = guesser(), events = []
    await createLearnStore(options.directory).saveSettings({ reasoningEffort: 'high' })
    await listeningQuestions({ ...input, reasoningEffort: 'low' }, { ...options, provider, guessProvider, onProgress: (event) => events.push(event) })
    expect(events.map((event) => event.stage)).toEqual(['preparing', 'drafting', 'checking', 'filtering', 'saving'])
    expect(events.every((event) => event.reasoningEffort === 'high')).toBe(true)
    const fresh = await fixture(), tasks = createListeningTasks(), blind = guesser()
    await expect(listeningQuestions(input, { ...fresh, provider: drafter(), guessProvider: blind, tasks,
      onProgress: ({ stage }) => { if (stage === 'checking') tasks.close() } })).rejects.toMatchObject({ name: 'AbortError' })
    expect(blind.complete).not.toHaveBeenCalled()
    await expect(readdir(join(fresh.directory, 'listening-questions'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it.each(['A1', 'A2', 'B1', 'B2'])('uses %s level, exact evidence, different provider blind guesses and stable local cache', async (level) => {
    const options = await fixture(), provider = drafter(), guessProvider = guesser()
    await createLearnStore(options.directory).saveSettings({ reasoningEffort: 'high', generationService: 'codex' })
    const result = await listeningQuestions({ ...input, level, reasoningEffort: 'low' }, { ...options, provider, guessProvider })
    const early = level.startsWith('A')
    expect(result.questions.filter((q) => q.kind === 'gist')).toHaveLength(early ? 1 : 3)
    expect(result.questions.filter((q) => q.kind === 'gap')).toHaveLength(early ? 5 : 6)
    expect(result.questions.every((q) => transcript.includes(q.evidence) && q.itemId && q.sourceRef.media === medium.id)).toBe(true)
    const request = provider.complete.mock.calls[0][0]
    expect(request.model).toBe('gpt-6-astra')
    expect(request.messages[0].content).toContain(level)
    expect(request.messages[0].content).toContain('避开理解题、听辨题题面已暴露的答案')
    const blind = guessProvider.complete.mock.calls[0][0]
    expect(blind.model).toBe('deepseek-flash')
    for (const key of ['evidence', 'answer', 'transcript', 'explanationZh']) expect(blind.messages[1].content).not.toContain(`"${key}"`)
    expect(await listeningQuestions({ ...input, level }, { ...options, provider, guessProvider })).toEqual(result)
    expect(provider.complete).toHaveBeenCalledOnce()
    await writeFile(join(options.folder, 'transcripts.json'), JSON.stringify([{ ...official, text: `${transcript} Une autre phrase inventée.` }, corpus]))
    const changed = await listeningQuestions({ ...input, level }, { ...options, provider, guessProvider })
    expect(changed.cacheKey).not.toBe(result.cacheKey)
    expect(provider.complete).toHaveBeenCalledTimes(2)
    await writeFile(join(options.directory, 'listening-questions', `${changed.cacheKey}.json`), JSON.stringify({ ...changed, transcript: { text: 'damaged cache', accuracy: 'original' } }))
    const rebuilt = await listeningQuestions({ ...input, level }, { ...options, provider, guessProvider })
    expect(withoutGroupIds(rebuilt)).toEqual(withoutGroupIds(changed))
    expect(rebuilt.cacheKey).not.toBe(changed.cacheKey)
    expect(provider.complete).toHaveBeenCalledTimes(3)
  })
  it('shuffles options before the blind check, so a first-option habit cannot drop drafted keys (sample 11-05)', async () => {
    const options = await fixture(), provider = drafter()
    // Every drafted key is option 0, and this guesser only ever answers 0.
    const guessProvider = { complete: vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
      return response({ gist: p.gist.map(() => 0), gaps: p.gaps.map(() => 'inconnu'), discrimination: p.discrimination.map(() => 0) }) }) }
    const result = await listeningQuestions({ ...input, level: 'B1' }, { ...options, provider, guessProvider })
    // The first round: one request per question, in candidate order (later rounds rotate the options).
    const firstRound = { complete: { mock: { calls: guessProvider.complete.mock.calls.slice(0, candidates.gist.length + candidates.discrimination.length + 1) } } }
    const sent = sentAll(firstRound)
    const shownKeys = [...sent.gist, ...sent.discrimination].map(({ options: shown }, i) =>
      shown.indexOf([...candidates.gist, ...candidates.discrimination][i].options[0]))
    expect(new Set(shownKeys).size).toBeGreaterThan(1)
    const { positions } = result.stages
    expect(positions.drafted.gist).toEqual([candidates.gist.length, 0, 0])
    expect(positions.shown.gist.reduce((a, b) => a + b)).toBe(candidates.gist.length)
    expect(positions.shown.gist[0]).toBeLessThan(candidates.gist.length)
    expect(positions.guessed.gist).toEqual([candidates.gist.length, 0, 0])
    // Rotating the options between rounds means a guesser that only ever answers 0 hits a key at most once in
    // three rounds, so it drops nothing.
    expect(result.stages.kept.gist).toBe(Math.min(3, candidates.gist.length))
    expect(JSON.stringify(result.stages)).not.toMatch(/[A-Za-zÀ-ÿ]{4,} [A-Za-zÀ-ÿ]{4,}/u)
  })
  it('creates only gist questions for ASR even when a drafter returns gaps', async () => {
    const options = await fixture([]), provider = drafter(), guessProvider = guesser()
    const result = await listeningQuestions({ ...input, level: 'B1' }, { ...options, provider, guessProvider, transcribe: async () => ({ text: transcript }) })
    expect(result.questions.map((q) => q.kind)).toEqual(['gist', 'gist', 'gist'])
    expect(result.transcript.accuracy).toBe('asr')
    expect(provider.complete.mock.calls[0][2].properties.gaps.maxItems).toBe(0)
  })
  it('does not save a short gist-only result after every eligible gap was exposed', async () => {
    // The exposing list is a distractor: a key that long would be dropped as a giveaway before any exposure check.
    const draft = { ...candidates, gist: [{ ...candidates.gist[0], options: ['Un autre récit.', answers.join(', '), 'Une autre activité.'], answer: 0 }] }
    const options = await fixture(), provider = drafter(), guessProvider = guesser(draft)
    provider.complete.mockResolvedValue(response(draft))
    await expect(listeningQuestions(input, { ...options, provider, guessProvider })).rejects.toThrow('听写 0/3')
    await expect(readdir(join(options.directory, 'listening-questions'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it.each(['duplicate answer', 'exposed answer', 'punctuation ambiguity'])('rejects a filtered cache containing a %s', async (damage) => {
    const text = 'Voici Malo. Il est italien! Voici Nino. Il est belge. Mina apporte un livre. Anna prend un LIVRE. Anna choisit un manteau.'
    const authored = { points: text.match(/[^.!?]+[.!?]/gu).slice(0, 4).map((quote, i) => ({ summaryZh: `自编 ${i}`, evidence: [quote.trim()] })), gist: [{ ...candidates.gist[0], evidence: 'Voici Malo.' }], gaps: [
      { sentence: 'Il est ___!', answer: 'italien', explanationZh: '自编词义' },
      { sentence: 'Mina apporte un ___.', answer: 'livre', explanationZh: '自编词义' },
      { sentence: 'Anna prend un ___.', answer: 'LIVRE', explanationZh: '自编词义' },
      { sentence: 'Anna choisit un ___.', answer: 'manteau', explanationZh: '自编词义' },
    ] }
    const options = await fixture([{ ...official, text }, { ...corpus, text: 'italien italien livre livre belge belge manteau manteau' }])
    const provider = drafter(), guessProvider = guesser()
    provider.complete.mockResolvedValue(response(authored))
    const result = await listeningQuestions(input, { ...options, provider, guessProvider })
    expect(result.questions.map((q) => q.kind)).toEqual(['gist', 'gap', 'gap', 'gap'])
    const damaged = structuredClone(result)
    if (damage === 'duplicate answer') damaged.questions.push({ kind: 'gap', ...authored.gaps[2], evidence: 'Anna prend un LIVRE.' })
    else if (damage === 'exposed answer') damaged.questions[0].question = 'Qui apporte le livre ?'
    else Object.assign(damaged.questions[1], { sentence: 'Il est ___!', evidence: 'Il est italien!' })
    const path = join(options.directory, 'listening-questions', `${result.cacheKey}.json`)
    await writeFile(path, JSON.stringify(damaged))
    const rebuilt = await listeningQuestions(input, { ...options, provider, guessProvider })
    expect(withoutGroupIds(rebuilt)).toEqual(withoutGroupIds(result))
    expect(rebuilt.cacheKey).not.toBe(result.cacheKey)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(damaged)
    expect(JSON.parse(await readFile(join(options.directory, 'listening-questions', `${rebuilt.cacheKey}.json`), 'utf8'))).toEqual(rebuilt)
    expect(provider.complete).toHaveBeenCalledTimes(2)
    // The damaged cache was rebuilt with a second, identical blind check.
    expect(guessProvider.complete.mock.calls.length % 2).toBe(0)
    expect(sentAll(guessProvider).gist).toHaveLength(2 * authored.gist.length)
  })
  it('discards unmatched evidence and guessed answers; cannot bypass a failed blind review', async () => {
    const policy = listeningPolicy('A1', false, undefined, transcript)
    const clean = cleanListeningQuestions({ gist: [...candidates.gist, { ...candidates.gist[0], question: 'Inventée ?', evidence: 'Absent.' }], gaps: [] }, transcript, policy)
    // A short track drafts at least four gist candidates, so all three matched ones stay.
    expect(clean.gist).toHaveLength(3)
    const keys = keysOf(clean), knows = { complete: vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
      return response({ gist: p.gist.map(({ options }) => options.findIndex((option) => keys.has(option))), gaps: [], discrimination: [] }) }) }
    await expect(filterListeningCandidates(clean, book.title, { policy, transcript, guessProvider: knows })).rejects.toThrow('题目不足')
    expect(knows.complete).toHaveBeenCalledTimes(clean.gist.length * 3)
    await expect(filterListeningCandidates(clean, book.title, { policy, guessProvider: { complete: async () => { throw new Error('offline') } } })).rejects.toThrow('盲猜核对')
  })
  it('keys include book, track, transcript version, level and frequency revision', () => {
    const base = ['latelier-a1', 'audio-1', 'v1', 'A1', 'words1']
    const key = textbookQuestionsKey(...base)
    expect(TEXTBOOK_LISTENING_VERSION).toBe('listening-v2-2026-12-04.11')
    expect(key).not.toBe(listeningQuestionsKey(JSON.stringify(base), 'listening-level-v3'))
    for (let i = 0; i < base.length; i++) expect(textbookQuestionsKey(...base.map((s, n) => i === n ? `${s}-changed` : s))).not.toBe(key)
  })
  it('round-trips sourceRef, unitRef, counts and playCount without storing percentages', async () => {
    const { directory } = await fixture(), store = createLearnStore(directory)
    const saved = await store.addListening({ kind: 'blind', sourceId: book.id, episodeId: 'a1:audio-1', itemId: 'a1:audio-1', title: '自编音频', sessionId: 'l-fixture',
      sourceRef: { ...sourceRef, media: medium.id }, unitRef: { ...sourceRef, unit: '0' }, total: 5, correct: 4, gaps: 4, gapsCorrect: 3, seconds: 5, replayed: true, playCount: 3, level: 'A1', transcriptVersion: 'v1' })
    expect((await store.records()).listening).toEqual([saved])
    const raw = await readFile(join(directory, 'listening.jsonl'), 'utf8')
    expect(raw).not.toMatch(/accuracy|percent|rate/)
    await expect(store.addListening({ ...saved, playCount: 1.5 })).rejects.toThrow('播放次数')
  })
})

describe('listening books from the app content library', () => {
  it('reads a textbook the content library has, while the local content folder is empty', async () => {
    const { readListeningBooks } = await import('./listeningMaterials.mjs')
    const library = await mkdtemp(join(tmpdir(), 'parcours-listening-library-'))
    const local = await mkdtemp(join(tmpdir(), 'parcours-listening-local-'))
    const previous = process.env.PARCOURS_BUNDLED_CONTENT
    try {
      // Invented manifest; the library layer is the bundle's ContentLibrary folder.
      await mkdir(join(library, 'textbooks', 'latelier-a1'), { recursive: true })
      await writeFile(join(library, 'textbooks', 'latelier-a1', 'manifest.json'), JSON.stringify({ id: 'latelier-a1', title: 'Livre inventé A1', media: [] }))
      process.env.PARCOURS_BUNDLED_CONTENT = library
      expect((await readListeningBooks(local)).map((book) => book.manifest.id)).toEqual(['latelier-a1'])
      delete process.env.PARCOURS_BUNDLED_CONTENT
      expect(await readListeningBooks(local)).toEqual([])
    } finally {
      if (previous === undefined) delete process.env.PARCOURS_BUNDLED_CONTENT; else process.env.PARCOURS_BUNDLED_CONTENT = previous
      await rm(library, { recursive: true, force: true }); await rm(local, { recursive: true, force: true })
    }
  })
})
