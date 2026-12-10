// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readableParagraphWords, TEXTBOOK_INSTRUCTIONS } from './taskTextbook.mjs'
import { taskReadingCatalogue } from './taskMaterials.mjs'
import { createCodexConnection } from './codex.mjs'
import { taskQuestionProvider, taskCheckProvider } from '../scripts/phase10a/fixture.mjs'
vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
import { createTasksService } from './tasks.mjs'
import { createTaskStore } from './taskStore.mjs'
import { createMainlineStore } from './mainline.mjs'
import { createLearnStore } from './learn.mjs'
import { createListeningTaskFixture } from '../scripts/phase10b2/fixture.mjs'
import { listeningQuestions, listeningQuestionOptions, readListeningQuestions, listeningReplayMaterial } from './listeningQuestions.mjs'
import { preparationSamples, rememberListeningMaterial } from './listeningContinuity.mjs'
import { listeningPreparationSeconds } from '../src/learn/listeningPreparation.mjs'
import { transcript, fixtureCandidates, fixtureInput, provider, guessProvider, response } from '../scripts/listening-v2/fixture.mjs'
const roots = []
const temporary = async () => { const root = await mkdtemp(join(tmpdir(), 'phase11c-')); roots.push(root); return root }
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
const story = 'Dans notre village les voisins préparent ensemble une petite fête pour les enfants et leurs amis.'
const instruction = 'Écoutez les phrases puis répétez tous les mots et associez chaque couleur avec une image.'
async function fixture() {
  const root = await temporary(), directory = join(root, 'learn'), content = join(root, 'content')
  await createListeningTaskFixture(content, directory, false)
  // These cases are about Codex options: the learner chose Codex (new archives default to DeepSeek).
  await createLearnStore(directory).saveSettings({ generationService: 'codex' })
  const options = { directory, content }, service = createTasksService(options)
  return { root, directory, content, service, options }
}
async function exercisesOnly(content) {
  for (const page of [2, 3, 4, 5]) await writeFile(join(content, 'textbooks/latelier-a1/text', `${page}.json`), JSON.stringify({ paragraphs: [{ text: instruction.repeat(5) }] }))
}
const open = (service) => service.open({ ladderId: 'latelier-a1:1', rung: 1 })

describe('11c readable textbook passages', () => {
  it.each(TEXTBOOK_INSTRUCTIONS)('excludes %s, including OCR/number/track/letter prefixes', (verb) => {
    expect(readableParagraphWords(`${verb} les phrases puis répétez tous les mots et associez chaque couleur avec une image.`.normalize('NFD'))).toBe(0)
    for (const prefix of ['', '2. ', 'b) ', '♫ 02 · ', '3. a) Piste 12 — ', 'CD 2/15 : ', '» 1 b. '])
      expect(readableParagraphWords(`${prefix}${verb} les phrases puis répétez tous les mots et associez chaque couleur avec une image.`)).toBe(0)
  })
  it('excludes lists, short or unterminated passages and counts narrative', () => {
    expect(readableParagraphWords(`${story} | un | deux | trois`)).toBe(0)
    expect(readableParagraphWords(story.replace('.', ''))).toBe(0)
    expect(readableParagraphWords('Bonjour à tous.')).toBe(0)
    expect(readableParagraphWords(story)).toBe(16)
    expect(readableParagraphWords('a) Piste 12 : Un deux trois quatre cinq six sept huit neuf dix onze.')).toBe(0)
  })
  it('combines at most two immediate pages inside the same unit using readable words', async () => {
    const { content, options } = await fixture()
    for (const page of [2, 3, 4, 5]) await writeFile(join(content, 'textbooks/latelier-a1/text', `${page}.json`), JSON.stringify({ paragraphs: [{ text: story.repeat(page === 5 ? 1 : 2) }, { text: instruction.repeat(6) }] }))
    const position = await createMainlineStore(options).position()
    const catalogue = await taskReadingCatalogue({ content, stage: { bookId: 'latelier-a1', level: 'A1', units: ['0', '1'] }, position, books: position.books })
    expect(catalogue.map((m) => m.pages)).toEqual([[2, 3]])
  })
  it('assigns listening with an explicit reason when all reading pages are exercises', async () => {
    const { content, directory, service } = await fixture(); await exercisesOnly(content)
    const result = await open(service)
    expect(result.task).toMatchObject({ line: 'listening', lineChosenBy: 'availability', material: { kind: 'listening-track' } })
    expect(result.task.materialReason).toContain('这一级用听')
    expect((await createTaskStore(directory).read())[0].materialReason).toBe(result.task.materialReason)
  })
  it('does not append an empty assignment when neither line has material', async () => {
    const { content, directory, service } = await fixture(); await exercisesOnly(content)
    const path = join(content, 'textbooks/latelier-a1/manifest.json'), book = JSON.parse(await readFile(path, 'utf8'))
    book.media = []; await writeFile(path, JSON.stringify(book))
    expect(await open(service)).toMatchObject({ reason: expect.stringContaining('学到第 1 单元后') })
    expect(await createTaskStore(directory).read()).toEqual([])
  })
  it('offers a listening switch after replacement fails without rewriting the old assignment', async () => {
    const { content, directory, service } = await fixture()
    const before = await open(service), bytes = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    await exercisesOnly(content)
    expect(await service.replace({ taskId: before.task.taskId, reason: 'too-few-auto' })).toMatchObject({ canSwitchToListening: true, reason: expect.stringContaining('没有') })
    expect(await readFile(join(directory, 'tasks.jsonl'), 'utf8')).toBe(bytes)
    expect((await service.switchLine({ taskId: before.task.taskId })).task.line).toBe('listening')
  })
})

it('11c gives only rung-one material generation the 15 minute Codex option', async () => {
  const { service, options } = await fixture()
  vi.mocked(createCodexConnection).mockResolvedValue(taskQuestionProvider)
  const view = await open(service)
  await createTasksService({ ...options, materialOptions: { checkProvider: taskCheckProvider } }).questions({ taskId: view.task.taskId })
  expect(createCodexConnection).toHaveBeenCalledWith('high', undefined, { answerTimeoutMs: 900_000 })
})

describe('11c listening continuity', () => {
  const setup = async (extra = {}) => ({ directory: await temporary(), provider, guessProvider, fetchTranscript: async () => transcript, ...extra })
  it('keeps qualified questions with zero checked points, caches the flag, and still rejects empty questions', async () => {
    const raw = { ...fixtureCandidates(), points: [] }, drafter = { complete: vi.fn(async () => response(raw)) }
    const options = await setup({ provider: drafter })
    const result = await listeningQuestions(fixtureInput(), options)
    expect(result).toMatchObject({ retellComparison: false, points: [] }); expect(result.questions.length).toBeGreaterThan(0)
    expect(await listeningQuestions(fixtureInput(), options)).toEqual(result); expect(drafter.complete).toHaveBeenCalledOnce()
    expect(await readListeningQuestions(result.cacheKey, options)).toMatchObject({ retellComparison: false })
    await expect(listeningQuestions({ ...fixtureInput(), refresh: true }, { ...options, provider: { complete: async () => response({ gist: [], gaps: [], sentences: [], discrimination: [], points: [] }) } })).rejects.toThrow('题目不足')
  })
  it('finds a legacy saved checked group across prompt versions and never overwrites it when generating new questions', async () => {
    const options = await setup(), input = fixtureInput(), result = await listeningQuestions(input, options)
    const path = join(options.directory, 'listening-questions', `${result.cacheKey}.json`)
    const legacy = { ...result, promptVersion: 'old-prompt' }; delete legacy.identity
    const bytes = JSON.stringify(legacy); await writeFile(path, bytes)
    // Exercise the record fallback, not just the new latest pointer.
    await rm(join(options.directory, 'listening-questions/latest'), { recursive: true })
    await createLearnStore(options.directory).addListening({ kind: 'blind', sourceId: input.sourceId, episodeId: input.episodeId, title: '自编',
      sessionId: 'legacy', correct: 1, total: 1, seconds: 10, replayed: false, questionCacheKey: result.cacheKey })
    expect((await listeningQuestionOptions(input, options)).previousKey).toBe(result.cacheKey)
    const next = await listeningQuestions({ ...input, refresh: true }, options)
    expect(next.cacheKey).not.toBe(result.cacheKey)
    expect(await readFile(path, 'utf8')).toBe(bytes)
    expect((await listeningQuestionOptions(input, options)).previousKey).toBe(next.cacheKey)
    await rm(join(options.directory, 'listening-questions', `${next.cacheKey}.json`)); await rm(path)
    expect((await listeningQuestionOptions(input, options)).previousKey).toBeUndefined()
  })
  it('records only successful fresh generations with effort, word length and elapsed time', async () => {
    const options = await setup()
    await createLearnStore(options.directory).saveSettings({ reasoningEffort: 'high' })
    await listeningQuestions(fixtureInput(), options); await listeningQuestions(fixtureInput(), options)
    const samples = await preparationSamples(options.directory)
    expect(samples).toHaveLength(1)
    expect(samples[0]).toMatchObject({ reasoningEffort: 'high', materialWords: 562, seconds: expect.any(Number) })
    expect(JSON.stringify(samples)).not.toContain(transcript)
    expect((await listeningQuestionOptions(fixtureInput(), options)).estimatedSeconds).toBe(samples[0].seconds)
  })
  it('uses the recent seven same-effort samples median and the unchanged table without observations', () => {
    expect(listeningPreparationSeconds('high')).toBe(180)
    const samples = [1000, 600, 360, 420, 480, 540, 660, 720].map((seconds) => ({ reasoningEffort: 'high', seconds }))
    expect(listeningPreparationSeconds('high', [...samples, { reasoningEffort: 'low', seconds: 9999 }])).toBe(540)
    expect(listeningPreparationSeconds('high', samples.slice(1, 5))).toBe(450)
  })
  it('persists new record markers while continuing to read old rows without inventing markers', async () => {
    const directory = await temporary(), store = createLearnStore(directory)
    const row = { kind: 'blind', sourceId: 'rfi-un-mot', episodeId: 'authored', title: '自编', correct: 1, total: 1, seconds: 2, replayed: false }
    await store.addListening({ ...row, sessionId: 'old' })
    await store.addListening({ ...row, sessionId: 'new', questionMode: 'redo', retellComparison: false, retell: { mode: 'typed', text: 'Mina parle.' } })
    const records = (await createLearnStore(directory).records()).listening
    expect(records[0].questionMode).toBeUndefined(); expect(records[1]).toMatchObject({ questionMode: 'redo', retellComparison: false })
  })
})


it('11c keeps the already selected programme playback metadata alongside its checked group', async () => {
  const directory = await temporary(), input = fixtureInput()
  const material = { source: { id: input.sourceId, name: 'Émission inventée', minutes: 3 }, episode: {
    id: input.episodeId, title: input.title, pageUrl: input.pageUrl, audioUrl: '/authored.wav', duration: '00:01', publishedAt: '' } }
  await rememberListeningMaterial(material, directory)
  const group = await listeningQuestions(input, { directory, provider, guessProvider, fetchTranscript: async () => transcript })
  expect((await readListeningQuestions(group.cacheKey, { directory })).material).toEqual(material)
})


it('11c resolves legacy replay audio for the exact recorded programme even if its question file is gone', async () => {
  const directory = await temporary(), input = fixtureInput(), cacheKey = 'f'.repeat(64)
  await createLearnStore(directory).addListening({ kind: 'blind', sourceId: input.sourceId, episodeId: input.episodeId, title: input.title,
    sessionId: 'old-programme', correct: 1, total: 1, seconds: 2, replayed: false, questionCacheKey: cacheKey })
  const episode = { id: input.episodeId, title: input.title, pageUrl: input.pageUrl, audioUrl: '/authored.wav' }
  const fetchFeed = vi.fn(async () => [{ ...episode, id: 'another-episode' }, episode])
  expect((await listeningReplayMaterial(cacheKey, { directory, fetchFeed })).episode).toEqual(episode)
  expect(fetchFeed).toHaveBeenCalledOnce()
  await expect(listeningReplayMaterial(cacheKey, { directory, fetchFeed: async () => [{ ...episode, id: 'another-episode' }] })).rejects.toThrow('已不再提供这一期')
})


it('11c accepts importer media IDs containing filename extensions without using them as paths', async () => {
  const directory = await temporary()
  expect(await listeningQuestionOptions({ textbook: 'latelier-a1', media: 'audio-01.dialogue.mp3' }, { directory })).toMatchObject({ estimatedSeconds: 60 })
  await expect(listeningQuestionOptions({ textbook: '../outside', media: 'audio-01.mp3' }, { directory })).rejects.toThrow('音轨编号无效')
})
