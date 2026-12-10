// @vitest-environment node
// Batch 3b (12-04): numbered drafting, rejection reasons, evidence shares, partly checked OCR, one resend, diagnostics.
// Authored French only; every model is a fake.
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { transcribeAudioPath } from './transcription.mjs'
import { cleanListeningQuestions, GIST_VERIFIED_SHARE, levelPrompt, listeningGapSlots, listeningPolicy, listeningQuestions, listeningSchema, readDraft, LISTENING_DIAGNOSTICS_FILE } from './listeningQuestions.mjs'
import { cleanDiscrimination, cleanSentenceDictations, numberedSentences, wholeWordRanges } from './listeningEvidence.mjs'
import { partialTranscript, textbookListeningText, verifiedShare } from './listeningMaterials.mjs'
import { listeningWords, questionCounts } from './listeningRules.mjs'
import { transcript as rfiText, fixtureCandidates, fixtureInput, guessProvider as rfiGuesser, response } from '../scripts/listening-v2/fixture.mjs'

vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn(() => { throw new Error('禁止真实 Codex') }) }))
vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn(() => { throw new Error('禁止真实 DeepSeek') }) }))
vi.mock('./transcription.mjs', () => ({ transcribeAudioPath: vi.fn(() => { throw new Error('禁止真实 Whisper') }), preferredInstalledModelId: () => undefined, TRANSCRIPTION_SEGMENTATION: 'chunked-v2' }))

const roots = []
const temp = async () => { const root = await mkdtemp(join(tmpdir(), 'parcours-listening-3b-')); roots.push(root); return root }
afterEach(async () => {
  expect(createCodexConnection).not.toHaveBeenCalled()
  expect(createReadingConnection).not.toHaveBeenCalled()
  expect(transcribeAudioPath).not.toHaveBeenCalled()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  vi.clearAllMocks()
})

// Word tokens with a checked/unchecked flag, as the textbook importer stores them.
const tokens = (text, unchecked = []) => listeningWords(text).map((m) => ({ start: m.index, end: m.index + m[0].length, accuracy: unchecked.includes(m[0]) ? 'ocr' : 'ocr-verified' }))
const policyB1 = () => listeningPolicy('B1', true, undefined, rfiText)

describe('numbered sentences and server-side filling', () => {
  const text = 'Titre sans point\nMina a pris le train. Elle prenait le bus. Il pleut.'
  it('numbers sentences from 1 and words from 0, with ranges into the transcript', () => {
    const numbered = numberedSentences(text)
    expect(numbered.map((s) => [s.id, s.text, s.complete])).toEqual([[1, 'Titre sans point', false], [2, 'Mina a pris le train.', true], [3, 'Elle prenait le bus.', true], [4, 'Il pleut.', true]])
    for (const s of numbered) for (const w of s.words) expect(text.slice(w.from, w.to)).toBe(w.text)
    expect(numbered[1].words.map((w) => w.text)).toEqual(['Mina', 'a', 'pris', 'le', 'train'])
  })
  it('fills discrimination from the numbered words, finds an off-by-one key again, and drops a key that is not there', () => {
    const policy = { discrimination: 4, discriminationCandidates: 8 }, reasons = []
    const base = { sentenceId: 2, wordIndex: 1, wordCount: 2, options: ['a pris', 'prenait', 'prendra'], answer: 0, explanationZh: '自编' }
    const [item] = cleanDiscrimination([base], text, policy)
    expect(item).toMatchObject({ kind: 'discrimination', sentence: 'Mina ___ le train.', options: ['a pris', 'prenait', 'prendra'], evidence: 'Mina a pris le train.' })
    // The number is off but the key stands once in the sentence: it goes back where it is.
    expect(cleanDiscrimination([{ ...base, wordIndex: 2 }], text, policy)).toEqual([item])
    expect(cleanDiscrimination([{ ...base, sentenceId: 3 }, { ...base, sentenceId: 9 }, { ...base, sentenceId: 1 }], text, policy, (r) => reasons.push(r))).toEqual([])
    expect(reasons).toEqual(['keyNotInSentence', 'notFound', 'notWholeSentence'])
    // The key's casing is the transcript's, whatever the model wrote.
    expect(cleanDiscrimination([{ ...base, options: ['A pris', 'prenait', 'prendra'] }], text, policy)[0].options[0]).toBe('a pris')
  })
  it('picks whole dictation sentences by number and records why others fail', () => {
    const policy = { sentences: 2, sentenceCandidates: 4, sentenceMaxWords: 4 }, reasons = []
    const cue = (sentenceId, extra = {}) => ({ sentenceId, cue: '听第二句', explanationZh: '自编', ...extra })
    expect(cleanSentenceDictations([cue(3)], text, policy)).toMatchObject([{ kind: 'sentence', answer: 'Elle prenait le bus.', position: { start: text.indexOf('Elle') } }])
    expect(cleanSentenceDictations([cue(1), cue(2), cue(7), cue(4, { cue: 'Il pleut.' }), cue(3), cue(3), { sentenceId: 3 }], text, policy, (r) => reasons.push(r)))
      .toHaveLength(1)
    expect(reasons).toEqual(['notWholeSentence', 'tooLong', 'notFound', 'cueLeak', 'duplicate', 'shape'])
  })
  it('inserts the missing blank of a quoted discrimination item only when the key stands there once', () => {
    const policy = { discrimination: 4, discriminationCandidates: 8 }, reasons = []
    const quoted = { sentence: 'Elle prenait le bus.', options: ['prenait', 'prend', 'prendra'], answer: 0, explanationZh: '自编' }
    expect(cleanDiscrimination([quoted], text, policy)).toMatchObject([{ sentence: 'Elle ___ le bus.', evidence: 'Elle prenait le bus.' }])
    expect(cleanDiscrimination([{ ...quoted, sentence: 'Elle prenait le bus prenait.' }], text, policy, (r) => reasons.push(r))).toEqual([])
    expect(reasons).toEqual(['shape'])
    expect(wholeWordRanges('Il apprenait et prenait.', 'prenait')).toEqual([{ from: 16, to: 23 }])
  })
  it('fills gaps from numbered words, checks the echoed word, and gives the same result as the quoted form', () => {
    const rejected = {}, raw = fixtureCandidates(), numbered = numberedSentences(rfiText)
    const quoted = { gaps: raw.gaps.map(({ sentenceId, wordIndex, explanationZh }) => { const s = numbered[sentenceId - 1], w = s.words[wordIndex]
      return { sentence: `${s.text.slice(0, w.from - s.from)}___${s.text.slice(w.to - s.from)}`, answer: w.text, explanationZh } }) }
    const byNumber = cleanListeningQuestions({ gaps: raw.gaps }, rfiText, policyB1()).gaps
    expect(byNumber).toHaveLength(8)
    expect(cleanListeningQuestions(quoted, rfiText, policyB1()).gaps).toEqual(byNumber)
    const first = raw.gaps[0]
    const result = cleanListeningQuestions({ gaps: [{ ...first, wordIndex: 0 }, { ...first, sentenceId: 999 }, { ...first, word: 'introuvable' }, first, { ...first, explanationZh: '' }] }, rfiText, policyB1(), rejected)
    // A wrong number with the right word is found again; it then repeats the first item.
    expect(result.gaps).toHaveLength(1)
    expect(rejected.gaps).toEqual({ notFound: 1, wordMismatch: 1, duplicate: 1, shape: 1 })
  })
})

describe('gist evidence shares and partly checked OCR', () => {
  // 20 words, one unchecked (« bleu »): 95 % of the whole text, 6 of 7 (86 %) of its own sentence.
  const text = 'Paul cherche sa clé dans la cuisine. Sa mère regarde sous la table. Il trouve la clé dans le sac bleu.'
  const ocr = (extra = {}) => ({ kind: 'audio', mediaFile: 'p.wav', text, accuracy: 'ocr', gradingEligible: true, verifiedRatio: 0.93, tokens: tokens(text, ['bleu']), ...extra })
  it('treats partly checked OCR as its own source, not a machine transcript', () => {
    expect(partialTranscript(ocr())).toBe(true)
    expect(partialTranscript(ocr({ tokens: tokens(text, ['Paul', 'cherche', 'sa', 'clé', 'dans']) }))).toBe(false) // under 80 % checked
    expect(partialTranscript(ocr({ tokens: undefined }))).toBe(false)
    expect(partialTranscript(ocr({ pairingConfirmed: false }))).toBe(false)
    expect(partialTranscript(ocr({ accuracy: 'ocr-verified', verifiedRatio: 0.97 }))).toBe(false) // reliable already
    const policy = listeningPolicy('A1', false, { transcript: ocr(), frequentWords: new Set(), text })
    expect(policy).toMatchObject({ source: 'ocr-partial', details: true, reliable: false, gaps: 0, discrimination: 0, sentences: 0, points: 0 })
    expect(listeningSchema(policy).properties.gist.items.properties.focus.enum).toEqual(['gist', 'detail'])
    const prompt = levelPrompt(policy)
    expect(prompt).not.toContain('机器转写')
    expect(prompt).toContain('教材 OCR')
    const asr = listeningPolicy('A1', false, { transcript: undefined, frequentWords: new Set(), text }, text)
    expect(asr.source).toBe('asr')
    expect(levelPrompt(asr)).toContain('机器转写')
    expect(listeningSchema(asr).properties.gist.items.properties.focus.enum).toEqual(['gist'])
  })
  it(`passes gist evidence with at least ${GIST_VERIFIED_SHARE * 100} % checked words and detail evidence only when fully checked`, () => {
    const transcript = ocr()
    const policy = listeningPolicy('A1', false, { transcript, frequentWords: new Set(), text })
    const at = (quote) => [text.indexOf(quote), text.indexOf(quote) + quote.length]
    expect(verifiedShare(transcript, ...at(text))).toBeCloseTo(19 / 20)
    expect(policy.allowGist(...at(text), 'gist')).toBe(true)
    expect(policy.allowGist(...at('Il trouve la clé dans le sac bleu.'), 'gist')).toBe(false)
    expect(policy.allowGist(...at(text), 'detail')).toBe(false)
    expect(policy.allowGist(...at('Sa mère regarde sous la table.'), 'detail')).toBe(true)
    const question = (focus, evidence) => ({ focus, question: `Question ${focus} ${evidence.length} ?`, options: ['Une clé.', 'Un vélo.', 'Un livre.'], answer: 0, evidence, explanationZh: '自编' })
    const rejected = {}
    const clean = cleanListeningQuestions({ gist: [question('gist', text), question('gist', 'Il trouve la clé dans le sac bleu.'),
      question('detail', 'Sa mère regarde sous la table.'), question('detail', 'Il trouve la clé dans le sac bleu.')] }, text, policy, rejected)
    expect(clean.gist.map((q) => [q.focus, q.evidence])).toEqual([['gist', text], ['detail', 'Sa mère regarde sous la table.']])
    expect(rejected.gist).toEqual({ unreliableAudio: 1, detailUnverified: 1 })
    // A reviewed transcript (verifiedRatio ≥ 0.95) with one unchecked word follows the same shares (track 22 on 12-04).
    const reviewed = listeningPolicy('A1', true, { transcript: { ...transcript, accuracy: 'ocr-verified', verifiedRatio: 0.96 }, frequentWords: new Set() })
    expect(reviewed.source).toBe('reviewed')
    expect(reviewed.allowGist(...at(text), 'gist')).toBe(true)
  })
  it('drafts at least four gist candidates for a short track', () => {
    expect(questionCounts('A1', {}, 29)).toMatchObject({ gist: 1, gistCandidates: 4 })
    expect(questionCounts('B1', { textbook: false }, 560)).toMatchObject({ gist: 8, gistCandidates: 16 })
    expect(questionCounts('A1', { gist: false }, 29)).toMatchObject({ gist: 0, gistCandidates: 0 })
  })
})

// A textbook book with two invented tracks: « 22 » reviewed with one unchecked word, « 17 » partly checked OCR.
const track22 = 'Paul cherche sa clé dans la cuisine. Sa mère regarde sous la table. La clé est dans le sac bleu. Paul part vite à l’école avec son ami.'
const track17 = 'Bonjour, je m’appelle Léo. J’habite à Lyon avec ma sœur Clara. Le samedi, nous allons au marché à neuf heures. Clara achète des pommes et du fromage. Moi, je prends le pain. Ensuite, nous rentrons à pied. Le dimanche, nous restons à la maison avec nos parents.'
const frequent = ['cuisine', 'table', 'sac', 'mère', 'ami']
const media = [{ id: 'audio-22', kind: 'audio', file: 'p22.wav', page: 2, piste: 22, unit: '0', locations: [] }, { id: 'audio-17', kind: 'audio', file: 'p17.wav', page: 2, piste: 17, unit: '0', locations: [] }]
const book = { id: 'latelier-a1', title: 'Livre inventé A1', units: [{ unit: '0', title: 'Unité inventée', startPage: 2, endPage: 4 }], media }
async function textbook() {
  const root = await temp(), content = join(root, 'content'), directory = join(root, 'learn'), folder = join(content, 'textbooks', book.id)
  await mkdir(join(folder, 'media'), { recursive: true })
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(book))
  await writeFile(join(folder, 'transcripts.json'), JSON.stringify([
    { kind: 'audio', mediaFile: 'p22.wav', text: track22, accuracy: 'ocr-verified', gradingEligible: true, verifiedRatio: 28 / 29, tokens: tokens(track22, ['vite']) },
    { kind: 'audio', mediaFile: 'p17.wav', text: track17, accuracy: 'ocr', gradingEligible: true, verifiedRatio: 0.93, tokens: tokens(track17, ['Lyon', 'fromage', 'pied']) },
    { text: `${frequent.join(' ')}. Encore ${frequent.join(' ')}. Toujours ${frequent.join(' ')}.`, accuracy: 'ocr-verified', gradingEligible: true },
  ]))
  for (const medium of media) await writeFile(join(folder, 'media', medium.file), 'synthetic audio')
  return { content, directory }
}
const payloadOf = (fake, call = 0) => JSON.parse(fake.complete.mock.calls[call][0].messages[1].content)
// Misses every question and gap: nothing is removed as guessable.
const misses = (draft) => {
  const keys = new Set([...(draft.gist ?? []), ...(draft.discrimination ?? [])].map((q) => q.options[q.answer]))
  return { complete: vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content), miss = ({ options }) => options.findIndex((o) => !keys.has(o))
    return response({ gist: p.gist.map(miss), discrimination: p.discrimination.map(miss), gaps: p.gaps.map(() => 'inconnu') }) }) }
}
const gist = (focus, evidence, i) => ({ focus, question: `Question inventée ${i} ?`, options: ['Il cherche une clé.', 'Il lave un vélo.', 'Il range un livre.'], answer: 0, evidence, explanationZh: '自编' })

describe('textbook drafting by number', () => {
  it('offers A1 gaps only at checked frequent positions and keeps gist evidence over one unchecked word', async () => {
    const options = await textbook()
    // The fake model takes every offered slot by number, plus one word outside the list and the unchecked word by position.
    const provider = { complete: vi.fn(async (body) => { const { gapSlots } = JSON.parse(body.messages[1].content)
      return response({ gist: [gist('gist', track22, 0), gist('gist', 'Paul part vite à l’école avec son ami.', 1), gist('detail', 'Sa mère regarde sous la table.', 2), gist('gist', 'La clé est dans le sac bleu.', 3)],
        gaps: [{ sentenceId: 1, wordIndex: 1, word: 'cherche', explanationZh: '自编' }, { sentenceId: 4, wordIndex: 2, word: 'vite', explanationZh: '自编' }, ...gapSlots.map(({ slot, word }) => ({ slot, word, explanationZh: '自编' }))],
        discrimination: [], sentences: [], points: [{ summaryZh: '自编', evidence: ['La clé est dans le sac bleu.'] }] }) }) }
    let draft
    const guessProvider = { complete: vi.fn(async (body) => misses(draft).complete(body)) }
    const result = await listeningQuestions({ textbook: book.id, media: 'audio-22', level: 'A1' }, { ...options, provider, guessProvider, onDraftReview: (raw) => { draft = raw } })
    const payload = payloadOf(provider), slotWords = payload.gapSlots.map((slot) => slot.word)
    // The track itself counts toward frequency, so « la » (three times here) is offered too; « vite » (unchecked) is not.
    expect([...new Set(slotWords.map((w) => w.toLocaleLowerCase('fr')))].sort()).toEqual([...frequent, 'la'].sort())
    expect(payload).not.toHaveProperty('frequentWords')
    expect(payload.sentences.map((s) => s.id)).toEqual([1, 2, 3, 4])
    expect(payload.sentences[3]).toMatchObject({ checked: false })
    expect(provider.complete.mock.calls[0][2].properties.gist.minItems).toBe(4)
    const gapAnswers = result.questions.filter((q) => q.kind === 'gap').map((q) => q.answer)
    // Four sentences for ten candidates: a sentence may hold two gaps at least two words apart (« la cuisine » is too
    // close, « table » would be a third); « La » and the second « la » repeat « la ».
    expect(gapAnswers).toEqual(['la', 'mère', 'sac', 'ami'])
    expect(provider.complete.mock.calls[0][2].properties.gaps).toMatchObject({ minItems: 8, maxItems: 8 })
    expect(result.questions.filter((q) => q.kind === 'gist')).toHaveLength(1)
    expect(payload.gapSlots.map((slot) => slot.slot)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(provider.complete.mock.calls[0][2].properties.gaps.items).toMatchObject({ required: ['slot', 'word', 'explanationZh'], properties: { slot: { type: 'integer', minimum: 1, maximum: 8 } } })
    // Positions off the slots are notInSlots (the unchecked « vite » and the infrequent « cherche »), never notFrequent.
    expect(result.stages.rejected).toEqual({ gist: { unreliableAudio: 1 }, gaps: { notInSlots: 2, pairTooClose: 1, duplicate: 1, sameWord: 2 } })
    expect(result.stages.slots).toEqual({ gapSlots: 8, gapSentences: 4, twoGapsPerSentence: true })
    expect(result.stages.verified).toMatchObject({ gist: 3, gaps: 6 })
  })
  it('drafts details on partly checked OCR span by span, from the OCR text, never ASR', async () => {
    const options = await textbook()
    const draft = { gist: [gist('detail', 'Le samedi, nous allons au marché à neuf heures.', 0), gist('detail', 'Clara achète des pommes et du fromage.', 1),
      gist('gist', track17, 2), gist('gist', 'J’habite à Lyon avec ma sœur Clara.', 3), gist('detail', 'Moi, je prends le pain.', 4), gist('gist', 'Ensuite, nous rentrons à pied.', 5)],
    gaps: [], discrimination: [], sentences: [], points: [] }
    const provider = { complete: vi.fn(async () => response(draft)) }
    expect(await textbookListeningText({ textbook: book.id, media: 'audio-17' }, options)).toMatchObject({ text: track17, accuracy: 'ocr', reliable: false, partial: true })
    const result = await listeningQuestions({ textbook: book.id, media: 'audio-17', level: 'A1' }, { ...options, provider, guessProvider: misses(draft) })
    const [system] = provider.complete.mock.calls[0][0].messages
    expect(system.content).not.toContain('机器转写')
    expect(provider.complete.mock.calls[0][2].properties.gist.items.properties.focus.enum).toEqual(['gist', 'detail'])
    expect(payloadOf(provider).sentences.filter((s) => s.checked === false).map((s) => s.id)).toEqual([2, 4, 6])
    expect(result.transcript).toEqual({ text: track17, accuracy: 'ocr' })
    expect(result.questions.filter((q) => q.kind === 'gist').map((q) => q.focus).sort()).toEqual(['detail', 'detail', 'gist'])
    expect(result.stages.rejected.gist).toEqual({ detailUnverified: 1, unreliableAudio: 2 })
    expect(result.questions.some((q) => q.kind !== 'gist')).toBe(false)
  })
})

describe('one resend of an unusable draft', () => {
  const options = async (provider, guessProvider = rfiGuesser) => ({ directory: await temp(), provider, guessProvider, fetchTranscript: async () => rfiText })
  const reply = (content, finish_reason = 'stop') => ({ choices: [{ message: { content }, finish_reason }] })
  it.each([
    ['empty', ''], ['parse', '{"gist": ['], ['notObject', '[]'], ['allEmpty', JSON.stringify({ gist: [], gaps: [], discrimination: [], sentences: [], points: [] })],
  ])('resends a %s reply once with the same request and records only its kind and size', async (problem, content) => {
    const provider = { complete: vi.fn().mockResolvedValueOnce(reply(content)).mockResolvedValueOnce(response(fixtureCandidates())) }
    const result = await listeningQuestions(fixtureInput(), await options(provider))
    expect(provider.complete).toHaveBeenCalledTimes(2)
    const [first, second] = provider.complete.mock.calls
    expect(second[0]).toEqual(first[0]); expect(second[2]).toEqual(first[2])
    expect(result.stages.draft).toEqual([{ attempt: 1, problem, chars: content.length, finishReason: 'stop' }])
    expect(readDraft(content).problem).toBe(problem)
  })
  it('does not resend a timeout or a reply cut at the output limit', async () => {
    const timeout = { complete: vi.fn().mockRejectedValue(Object.assign(new Error('timeout'), { code: 'DEEPSEEK_TIMEOUT' })) }
    await expect(listeningQuestions(fixtureInput(), await options(timeout))).rejects.toThrow()
    expect(timeout.complete).toHaveBeenCalledOnce()
    const cut = { complete: vi.fn().mockResolvedValue(reply('{"gist":', 'length')) }
    await expect(listeningQuestions(fixtureInput(), await options(cut))).rejects.toThrow('截断')
    expect(cut.complete).toHaveBeenCalledOnce()
  })
})

describe('rejection reasons and the counts-only diagnostics file', () => {
  const allWords = new Set(listeningWords(rfiText).map(([w]) => w.toLocaleLowerCase('fr')))
  it('records a reason for every kind, including what the blind check removed', async () => {
    const raw = fixtureCandidates()
    raw.gist.push({ ...raw.gist[0], question: 'Question inventée ?', evidence: 'Absent du texte.' })
    raw.gaps.push({ sentenceId: 999, wordIndex: 0, word: 'x', explanationZh: '自编' })
    raw.discrimination.push({ ...raw.discrimination[0], options: ['partira', 'part', 'partait'] })
    const answer = numberedSentences(rfiText)[raw.sentences[0].sentenceId - 1].text
    raw.sentences.unshift({ ...raw.sentences[0], cue: `听：${answer}` })
    raw.sentences.push({ ...raw.sentences[0], sentenceId: 999 })
    // The guesser knows the key of the first comprehension question only.
    const key = raw.gist[0].options[raw.gist[0].answer]
    const guessProvider = { complete: async (body) => { const p = JSON.parse(body.messages[1].content)
      return response({ gist: p.gist.map(({ question, options }) => question === raw.gist[0].question ? options.indexOf(key) : options.findIndex((o) => o !== key)),
        discrimination: p.discrimination.map(() => 2), gaps: p.gaps.map(() => 'inconnu') }) } }
    const result = await listeningQuestions(fixtureInput(), { directory: await temp(), provider: { complete: async () => response(raw) }, guessProvider, fetchTranscript: async () => rfiText })
    expect(result.stages.rejected).toMatchObject({ gist: { evidenceNotFound: 1, guessed: 1 }, gaps: { notFound: 1 }, discrimination: { keyNotInSentence: 1 }, sentences: { cueLeak: 1, notFound: 1 } })
  })
  it('appends one line of numbers and fixed codes when preparation fails, and never any text', async () => {
    const directory = await temp(), raw = fixtureCandidates()
    // A guesser that knows every key removes everything.
    const keys = new Set([...raw.gist, ...raw.discrimination].map((q) => q.options[q.answer]))
    const knows = { complete: async (body) => { const p = JSON.parse(body.messages[1].content), hit = ({ options }) => options.findIndex((o) => keys.has(o))
      return response({ gist: p.gist.map(hit), discrimination: p.discrimination.map(hit), gaps: p.gaps.map(() => 'inconnu') }) } }
    const provider = { complete: vi.fn().mockResolvedValueOnce(response({ gist: [], gaps: [], discrimination: [], sentences: [], points: [] }))
      .mockResolvedValue(response({ ...raw, gaps: [], sentences: [] })) }
    await expect(listeningQuestions(fixtureInput(), { directory, provider, guessProvider: knows, fetchTranscript: async () => rfiText })).rejects.toThrow('这次没出成')
    const file = await readFile(join(directory, LISTENING_DIAGNOSTICS_FILE), 'utf8')
    const lines = file.trim().split('\n').map((line) => JSON.parse(line))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ failure: 'notEnough', material: 'rfi', transcriptSource: 'official', level: 'B1', words: listeningWords(rfiText).length,
      draft: [{ attempt: 1, problem: 'allEmpty' }], stages: { raw: { gist: 16 }, kept: { gist: 0 }, rejected: { gist: { guessed: 16 }, discrimination: { guessed: 8 } } } })
    const strings = []
    const walk = (value) => { if (typeof value === 'string') strings.push(value); else if (value && typeof value === 'object') Object.values(value).forEach(walk) }
    walk(lines[0])
    // Only codes, identifiers, the version and a timestamp: no spaces, no word of the transcript, no question text.
    for (const value of strings) {
      expect(value).toMatch(/^[\w.:+-]+$/u)
      expect(allWords.has(value.toLocaleLowerCase('fr'))).toBe(false)
    }
    for (const text of [rfiText.slice(0, 30), raw.gist[0].question, raw.gist[0].options[0]]) expect(file).not.toContain(text)
    // Nothing else was written: no question group.
    expect(await readdir(directory)).not.toContain('listening-questions')
  })
  it('records an unreadable reply after the resend by kind and size', async () => {
    const directory = await temp(), provider = { complete: vi.fn().mockResolvedValue({ choices: [{ message: { content: 'pas du JSON' }, finish_reason: 'stop' }] }) }
    await expect(listeningQuestions(fixtureInput(), { directory, provider, guessProvider: rfiGuesser, fetchTranscript: async () => rfiText })).rejects.toThrow('不是有效 JSON')
    expect(provider.complete).toHaveBeenCalledTimes(2)
    const [line] = (await readFile(join(directory, LISTENING_DIAGNOSTICS_FILE), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
    expect(line).toMatchObject({ failure: 'invalidJson', draft: [{ attempt: 1, problem: 'parse', chars: 11, finishReason: 'stop' }, { attempt: 2, problem: 'parse', chars: 11, finishReason: 'stop' }] })
    expect(JSON.stringify(line)).not.toContain('pas du JSON')
  })
})

describe('gap slots', () => {
  it('lists only checked, frequent words with a unique context', () => {
    const transcript = { text: track22, accuracy: 'ocr-verified', gradingEligible: true, tokens: tokens(track22, ['sac']) }
    const policy = listeningPolicy('A1', true, { transcript, frequentWords: new Set([...frequent, 'clé']) })
    const slots = listeningGapSlots(track22, policy)
    // « sac » is unchecked; « clé » is frequent and both of its places have a context of their own.
    expect(slots.map((s) => s.word)).toEqual(['clé', 'cuisine', 'mère', 'table', 'clé', 'ami'])
    const numbered = numberedSentences(track22)
    for (const slot of slots) expect(numbered[slot.sentenceId - 1].words[slot.wordIndex].text).toBe(slot.word)
  })
})
