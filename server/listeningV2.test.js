// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { programmeListeningLevel, questionCounts, listeningWords } from './listeningRules.mjs'
import { cleanListeningPoints, cleanSentenceDictations, cleanDiscrimination } from './listeningEvidence.mjs'
import { listeningQuestions, listeningPolicy, requireEnough, LISTENING_PROMPT_VERSION, textbookQuestionsKey } from './listeningQuestions.mjs'
import { cleanRetellFeedback, listeningRetell, readListeningFeedback } from './listeningRetell.mjs'
import { createLearnStore, validateListening, validateListeningRetell } from './learn.mjs'
import { transcript, fixtureCandidates, quotedFixtureCandidates, fixtureInput, provider, guessProvider, retellText, retellConnection, response } from '../scripts/listening-v2/fixture.mjs'

const roots = []
async function directory() { const root = await mkdtemp(join(tmpdir(), 'listening-v2-test-')); roots.push(root); return root }
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
const policy = () => listeningPolicy('B1', true, undefined, transcript)
const oldRow = { kind: 'blind', sourceId: 'old-programme', episodeId: 'old', title: '自编', sessionId: 'session-1', correct: 1, total: 2, seconds: 20, replayed: false }
const row = () => ({ ...oldRow, total: 6, correct: 3, gaps: 1, gapsCorrect: 1, level: 'B1', playCount: 1, levelSource: 'programme',
  comprehension: { total: 2, correct: 1 }, discrimination: { total: 2, correct: 1 }, sentenceDictation: { total: 1, correct: 0 }, retell: { mode: 'skipped' } })

const sentAll = (fake) => fake.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
  .reduce((all, p) => ({ gist: [...all.gist, ...p.gist], discrimination: [...all.discrimination, ...p.discrimination], gaps: [...all.gaps, ...p.gaps] }), { gist: [], discrimination: [], gaps: [] })

describe('listening-v2 programme levels and one count policy', () => {
  it.each([['A2–B1', 'A2'], ['B1–B2', 'B1'], ['B2', 'B2'], [' A1-A2 ', 'A1']])('%s uses %s', (range, expected) => expect(programmeListeningLevel(range)).toBe(expected))
  it.each(['', 'C1', 'B9', 'A2junk', undefined])('rejects an unknown range %s', (range) => expect(() => programmeListeningLevel(range)).toThrow())
  it.each([[12, 1, 1], [39, 1, 1], [40, 3, 2], [210, 3, 2], [280, 4, 2], [350, 5, 3], [560, 8, 4], [1400, 8, 4]])('understands %i words: target %i minimum %i', (words, target, minimum) => {
    expect(questionCounts('A2', { textbook: false }, words)).toMatchObject({ gist: target, minGist: minimum, gistCandidates: Math.max(4, 2 * target) })
  })
  it('sets every category and keeps short-track/frequency restrictions', () => {
    expect(listeningWords(transcript)).toHaveLength(562)
    expect(policy()).toMatchObject({ gist: 8, minGist: 4, discrimination: 4, minDiscrimination: 2, gaps: 8, minGaps: 5, sentences: 2, minSentences: 1, points: 7 })
    expect(questionCounts('A2', { textbook: false }, 560)).toMatchObject({ gaps: 0, sentences: 3, minSentences: 2, sentenceMaxWords: 12 })
    expect(questionCounts('A1', {}, 39)).toMatchObject({ gist: 1, gaps: 5, minGaps: 3, discrimination: 0, sentences: 0 })
    expect(questionCounts('A2', { textbook: false }, 39)).toMatchObject({ gist: 1, gaps: 0, discrimination: 2, sentences: 2 })
    expect(questionCounts('B1', { reliable: false }, 560)).toMatchObject({ gaps: 0, discrimination: 0, sentences: 0, points: 0 })
  })
  it('scales retell points down for short textbook tracks but keeps 4–8 for RFI', () => {
    expect(questionCounts('A1', {}, 30)).toMatchObject({ points: 1, minPoints: 1 })
    expect(questionCounts('A1', {}, 200)).toMatchObject({ points: 3, minPoints: 2 })
    expect(questionCounts('A2', {}, 400)).toMatchObject({ points: 5, minPoints: 3 })
    expect(questionCounts('A2', { textbook: false }, 120)).toMatchObject({ points: 4, minPoints: 4 })
    expect(questionCounts('B1', { textbook: false }, 900)).toMatchObject({ points: 8, minPoints: 4 })
    const id = 'a'.repeat(64), typed = (points) => ({ mode: 'typed', text: 'Nora habite ici.', feedbackId: id, points })
    expect(validateListeningRetell(typed({ covered: 1, partial: 0, missed: 1, wrong: 0 })).points).toEqual({ covered: 1, partial: 0, missed: 1, wrong: 0 })
    expect(() => validateListeningRetell(typed({ covered: 0, partial: 0, missed: 0, wrong: 0 }))).toThrow('总数')
    expect(() => validateListeningRetell(typed({ covered: 3, partial: 3, missed: 3, wrong: 0 }))).toThrow('总数')
  })
  it('fails below any minimum, except when verified sentences suffice', () => {
    const empty = { gist: [], discrimination: [], gaps: [], sentences: [] }
    expect(() => requireEnough({ ...empty, gist: [{}] }, policy())).toThrow('这次没出成')
    expect(requireEnough({ ...empty, sentences: [{}] }, policy())[0]).toContain('整句听写够数')
    expect(() => requireEnough(empty, policy())).toThrow('这次没出成')
    expect(() => requireEnough({ ...empty, sentences: [{}] }, listeningPolicy('A2', true, undefined, transcript))).toThrow('整句听写 1/2')
  })
})
describe('exact official evidence gates', () => {
  it('restores typography, locates points, and drops altered/partial or unverified sentences', () => {
    const raw = fixtureCandidates().points
    const points = cleanListeningPoints(raw, transcript, policy())
    expect(points).toHaveLength(7)
    for (const point of points) point.positions.forEach((range, i) => expect(transcript.slice(range.start, range.end)).toBe(point.evidence[i]))
    expect(cleanListeningPoints([{ ...raw[0], evidence: ['Mina invente une réponse.'] }, ...raw.slice(1)], transcript, policy())).toHaveLength(7)
    expect(cleanListeningPoints([{ ...raw[0], evidence: [raw[0].evidence[0].slice(8)] }], transcript, policy())).toEqual([])
    expect(cleanListeningPoints(raw, transcript, { ...policy(), allowEvidence: () => false })).toEqual([])
    const typographic = 'L’élève vient.\n  Son amie attend.'
    expect(cleanListeningPoints([{ summaryZh: '自编', evidence: ["L'élève vient."] }], typographic, { points: 4 })[0].evidence).toEqual(['L’élève vient.'])
  })
  it('keeps only complete short dictations and exact grammar forms', () => {
    const raw = fixtureCandidates()
    expect(cleanSentenceDictations(raw.sentences, transcript, policy())).toHaveLength(3)
    const quoted = quotedFixtureCandidates()
    expect(cleanSentenceDictations(quoted.sentences, transcript, policy())).toEqual(cleanSentenceDictations(raw.sentences, transcript, policy()))
    expect(cleanSentenceDictations([{ ...quoted.sentences[0], answer: 'nous ouvrirons plus tôt.' }], transcript, policy())).toEqual([])
    expect(cleanDiscrimination(quoted.discrimination, transcript, policy())).toEqual(cleanDiscrimination(raw.discrimination, transcript, policy()))
    expect(cleanSentenceDictations(raw.sentences, transcript, { ...policy(), sentenceMaxWords: 2 })).toEqual([])
    expect(cleanDiscrimination(raw.discrimination, transcript, policy())).toHaveLength(8)
    expect(cleanDiscrimination([{ ...raw.discrimination[0], answer: 1 }], transcript, policy())).toEqual([])
    expect(cleanDiscrimination(raw.discrimination, transcript, { ...policy(), allowEvidence: () => false })).toEqual([])
  })
})
describe('real pipeline with fake providers and local isolated persistence', () => {
  it('uses programme B1 despite mainline A1, filters, caches, and rechecks modified evidence', async () => {
    const dir = await directory(), drafter = { complete: vi.fn(provider.complete) }, guesser = { complete: vi.fn(guessProvider.complete) }
    const options = { directory: dir, level: 'A1', provider: drafter, guessProvider: guesser, fetchTranscript: async () => transcript }
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'high', generationService: 'codex' })
    const result = await listeningQuestions(fixtureInput(), options)
    expect(result).toMatchObject({ level: 'B1', levelSource: 'programme', promptVersion: LISTENING_PROMPT_VERSION, filtered: true })
    expect(result.questions.filter((q) => q.kind === 'gist')).toHaveLength(8)
    expect(result.questions.filter((q) => q.kind === 'discrimination')).toHaveLength(4)
    expect(result.questions.filter((q) => q.kind === 'sentence')).toHaveLength(2)
    expect(result.points).toHaveLength(7)
    // Stage counts are numbers only and never shrink upwards: raw >= verified >= kept.
    for (const kind of ['gist', 'discrimination', 'gaps', 'sentences']) {
      expect(result.stages.raw[kind]).toBeGreaterThanOrEqual(result.stages.verified[kind])
      expect(result.stages.verified[kind]).toBeGreaterThanOrEqual(result.stages.kept[kind])
    }
    expect(result.stages.kept.gist + result.stages.kept.discrimination + result.stages.kept.gaps + result.stages.kept.sentences).toBe(result.questions.length)
    // One request per comprehension and per form question; none mixes categories.
    const bodies = guesser.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
    expect(bodies.every((b) => [b.gist.length, b.discrimination.length, b.gaps.length].filter(Boolean).length === 1)).toBe(true)
    const visible = sentAll(guesser)
    // Every checked candidate is shown; questions the guesser hit are shown again in later rounds.
    expect(new Set(visible.gist.map((q) => q.question)).size).toBe(16); expect(new Set(visible.discrimination.map((q) => q.sentence)).size).toBe(8)
    for (const secret of ['evidence', 'explanationZh', 'answer', 'points', 'title', transcript]) expect(JSON.stringify(visible)).not.toContain(secret)
    expect(drafter.complete.mock.calls[0][0].model).toBe('gpt-6-astra')
    expect(drafter.complete.mock.calls[0][2].properties.gist.maxItems).toBe(16)
    expect(await listeningQuestions(fixtureInput(), options)).toEqual(result)
    expect(drafter.complete).toHaveBeenCalledOnce()
    const path = join(dir, 'listening-questions', `${result.cacheKey}.json`)
    const damaged = structuredClone(result); damaged.points[0].evidence = ['Inventé hors du texte.']
    await writeFile(path, JSON.stringify(damaged))
    await listeningQuestions(fixtureInput(), options)
    expect(drafter.complete).toHaveBeenCalledTimes(2)
    expect(textbookQuestionsKey('book', 'media', 'text', 'A1')).not.toBe(textbookQuestionsKey('book', 'media', 'text', 'A2'))
    expect(LISTENING_PROMPT_VERSION).not.toBe('listening-level-v4')
  })
  it('gives an A2 programme sentence dictations without textbook frequency words', async () => {
    const result = await listeningQuestions(fixtureInput('rfi-nouvelles-12-bis'), { directory: await directory(), level: 'B2', provider, guessProvider, fetchTranscript: async () => transcript })
    expect(result.level).toBe('A2')
    expect(result.questions.filter((q) => q.kind === 'sentence')).toHaveLength(3)
    expect(result.questions.filter((q) => q.kind === 'gap')).toEqual([])
  })
  it('fails closed on blind-provider errors but preserves qualified questions without retell points', async () => {
    const dir = await directory()
    await expect(listeningQuestions(fixtureInput(), { directory: dir, provider, fetchTranscript: async () => transcript,
      guessProvider: { complete: async () => { throw new Error('offline') } } })).rejects.toThrow('盲猜核对')
    await expect(listeningQuestions(fixtureInput(), { directory: dir, provider: { complete: async () => response({ ...fixtureCandidates(), points: [] }) }, guessProvider,
      fetchTranscript: async () => transcript })).resolves.toMatchObject({ retellComparison: false, points: [], filtered: true })
  })
  it('saves feedback separately, validates learner quotations, and attaches a late retry without another session', async () => {
    const dir = await directory(), store = createLearnStore(dir)
    const questions = await listeningQuestions(fixtureInput(), { directory: dir, provider, guessProvider, fetchTranscript: async () => transcript })
    const connection = { complete: vi.fn(retellConnection.complete) }
    const feedback = await listeningRetell({ cacheKey: questions.cacheKey, text: retellText, points: [{ id: 'untrusted' }] }, { directory: dir, connection })
    expect(feedback.points).toEqual({ covered: 2, partial: 2, wrong: 2, missed: 1 })
    expect((await readListeningFeedback(feedback.id, { directory: dir })).items).toEqual(feedback.items)
    expect((await listeningRetell({ cacheKey: questions.cacheKey, text: retellText }, { directory: dir, connection })).id).toBe(feedback.id)
    expect(connection.complete).toHaveBeenCalledOnce()
    const saved = await store.addListening({ ...row(), questionCacheKey: questions.cacheKey, retell: { mode: 'typed', text: retellText } })
    const base = await readFile(join(dir, 'listening.jsonl'), 'utf8')
    await store.attachListeningRetell(saved.sessionId, feedback)
    expect(await readFile(join(dir, 'listening.jsonl'), 'utf8')).toBe(base)
    const reopened = await createLearnStore(dir).records()
    expect(reopened.listening).toHaveLength(1)
    expect(reopened.listening[0]).toMatchObject({ at: saved.at, retell: { text: retellText, feedbackId: feedback.id, points: feedback.points } })
    await expect(store.attachListeningRetell(saved.sessionId, { ...feedback, text: 'Autre texte.' })).rejects.toThrow('不匹配')
  })
})
describe('retell comparison and record compatibility', () => {
  it('validates response length, answer type and choice range while reading old records unchanged', async () => {
    const responses = [0, 1, 2, 0, 'élève', 'Demain nous ouvrirons.']
    const input = { ...row(), responses }
    expect(validateListening(input).responses).toEqual(responses)
    for (const bad of [[], responses.slice(1), [...responses, 'extra'], [true, ...responses.slice(1)], [3, ...responses.slice(1)],
      [0.5, ...responses.slice(1)], ['0', ...responses.slice(1)], [...responses.slice(0, 5), 1], [null, ...responses.slice(1)], 'not-an-array']) {
      expect(() => validateListening({ ...row(), responses: bad })).toThrow('答案')
    }
    expect(validateListening(oldRow)).not.toHaveProperty('responses')
    const dir = await directory(), store = createLearnStore(dir)
    await store.addListening(input)
    expect((await createLearnStore(dir).records()).listening[0].responses).toEqual(responses)
  })
  it('keeps all four categories, downgrades false quotes and removes fabricated explanations', () => {
    const points = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
    const items = points.map((p, i) => ({ pointId: p.id, status: ['covered', 'partial', 'missed', 'wrong'][i], quote: i === 2 ? '' : 'Mina organise une rencontre.', explanationZh: '原文说明。' }))
    expect(cleanRetellFeedback({ items }, points, retellText).points).toEqual({ covered: 1, partial: 1, missed: 1, wrong: 1 })
    for (const i of [0, 1, 3]) items[i].quote = 'Une citation inventée.'
    const result = cleanRetellFeedback({ items }, points, retellText)
    expect(result.points).toEqual({ covered: 0, partial: 0, missed: 4, wrong: 0 })
    expect(result.warnings).toHaveLength(3)
    expect(result.items.every((item) => !item.quote && !item.explanationZh)).toBe(true)
    expect(() => cleanRetellFeedback({ items: items.slice(1) }, points, retellText)).toThrow('不完整')
  })
  it('reads old rows without fabricated metrics and validates new category totals and retells', async () => {
    expect(validateListening(oldRow)).toEqual(oldRow)
    expect(validateListening(row())).toEqual(row())
    for (const bad of [ { levelSource: 'learner' }, { discrimination: { total: 2, correct: 3 } }, { sentenceDictation: { total: 2, correct: 0 } },
      { retell: { mode: 'skipped', text: 'non' } }, { retell: { mode: 'typed', text: '' } },
      { retell: { mode: 'spoken', text: retellText, points: { covered: 4, partial: 0, missed: 0, wrong: 0 }, feedbackId: '../secret' } } ]) expect(() => validateListening({ ...row(), ...bad })).toThrow()
    const dir = await directory(), store = createLearnStore(dir)
    await store.addListening(oldRow); await store.addListening({ ...row(), sessionId: 'new' })
    expect((await createLearnStore(dir).records()).listening).toHaveLength(2)
  })
})

describe('question groups are keyed by the drafting service', () => {
  it('does not reuse another service\'s group after switching, and keeps each service\'s own', async () => {
    const dir = await directory(), store = createLearnStore(dir)
    const drafter = { complete: vi.fn(provider.complete) }
    const options = { directory: dir, provider: drafter, guessProvider, fetchTranscript: async () => transcript }
    await store.saveSettings({ generationService: 'codex' })
    const codex = await listeningQuestions(fixtureInput(), options)
    expect(codex.drafter.service).toBe('codex')
    await store.saveSettings({ generationService: 'deepseek' })
    const deepseek = await listeningQuestions(fixtureInput(), options)
    expect(drafter.complete).toHaveBeenCalledTimes(2)
    expect(deepseek.drafter.service).toBe('deepseek')
    expect(deepseek.generationKey).not.toBe(codex.generationKey)
    await store.saveSettings({ generationService: 'codex' })
    expect((await listeningQuestions(fixtureInput(), options)).cacheKey).toBe(codex.cacheKey)
    expect(drafter.complete).toHaveBeenCalledTimes(2)
  })

  it('reads a pre-existing group at the old key only for the service that drafted it', async () => {
    const dir = await directory(), store = createLearnStore(dir)
    const drafter = { complete: vi.fn(provider.complete) }
    const options = { directory: dir, provider: drafter, guessProvider, fetchTranscript: async () => transcript }
    await store.saveSettings({ generationService: 'codex' })
    const fresh = await listeningQuestions(fixtureInput(), options)
    // Rewrite it the way groups were saved before the service joined the key: at the plain key, no drafter.
    const { createHash } = await import('node:crypto')
    const input = fixtureInput(), legacyKey = textbookQuestionsKey(input.sourceId, input.episodeId, createHash('sha256').update(transcript).digest('hex'), 'B1', '')
    const { drafter: _drafter, ...legacy } = { ...fresh, cacheKey: legacyKey, generationKey: legacyKey }
    await rm(join(dir, 'listening-questions'), { recursive: true, force: true })
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(dir, 'listening-questions'), { recursive: true })
    await writeFile(join(dir, 'listening-questions', `${legacyKey}.json`), JSON.stringify(legacy))
    expect((await listeningQuestions(fixtureInput(), options)).cacheKey).toBe(legacyKey)
    expect(drafter.complete).toHaveBeenCalledTimes(1)
    await store.saveSettings({ generationService: 'claude' })
    const claude = await listeningQuestions(fixtureInput(), options)
    expect(drafter.complete).toHaveBeenCalledTimes(2)
    expect(claude.drafter.service).toBe('claude')
    expect(claude.cacheKey).not.toBe(legacyKey)
  })
})
