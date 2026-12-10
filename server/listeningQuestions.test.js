import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { createLearnStore } from './learn.mjs'
import { cleanListeningQuestions, filterListeningCandidates, LISTENING_PROMPT, LISTENING_PROMPT_VERSION, listeningQuestions, listeningQuestionsKey, shuffleListeningOptions, validateQuestionsInput, requireEnough } from './listeningQuestions.mjs'

vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
import { transcript as longText, fixtureCandidates, fixtureInput, guessProvider as longGuesser } from '../scripts/listening-v2/fixture.mjs'
const sentences = ['Il fallait qu’elle vînt.', 'Voilà\u00a0: il\u202fvient.', 'Alors\n  elle part.', 'Personne ne connaît la fin.',
  'Le rendez-vous commence aujourd’hui.', 'Elle apporte vingt livres.', 'Le porte-monnaie est bleu.', 'Nous attendons 12 personnes.']
const answers = ['vînt', 'vient', 'part', 'fin', 'aujourd’hui', 'vingt', 'porte-monnaie', '12']
const transcript = `🎭 Voici une histoire. ${sentences.join(' ')} Cette fin reste hors des questions.`
const valid = {
  gist: [0, 1].map((index) => ({ question: `Quel est le sujet ${index + 1} ?`, options: ['Une attente', 'Une promenade', 'Un repas'], answer: index, evidence: index ? sentences[0] : 'Voici une histoire.', explanationZh: '原文明确说明。' })),
  gaps: sentences.map((sentence, index) => ({ sentence: sentence.replace(answers[index], '___'), answer: answers[index], explanationZh: `第 ${index + 1} 个词的意思。` })),
}
const input = { sourceId: 'rfi-mots-actualite', episodeId: 'episode-1', pageUrl: 'https://francaisfacile.rfi.fr/fr/episode-1', title: 'Episode title should never reach the blind guesser' }
const directories = []
const directory = async () => { const dir = await mkdtemp(join(tmpdir(), 'listening-questions-')); directories.push(dir); return dir }
const provider = (raw = valid) => ({ complete: vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify(raw) } }] }) })
// Serves fixed guesses in candidate order, however the blind check splits them into requests.
const inOrder = (all) => { const used = { gist: 0, discrimination: 0, gaps: 0 }
  return vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
    const take = (k) => (all[k] ?? []).slice(used[k], used[k] += p[k].length)
    return { choices: [{ message: { content: JSON.stringify({ gist: take('gist'), discrimination: take('discrimination'), gaps: take('gaps') }) } }] } }) }
/** Picks, for each shown question, the option text `pick(question)` names, wherever the round put it. */
const reader = (pick, gaps = []) => { let used = 0
  return vi.fn(async (body) => { const p = JSON.parse(body.messages[1].content)
    return { choices: [{ message: { content: JSON.stringify({ gist: p.gist.map((q) => q.options.indexOf(pick(q))), discrimination: [], gaps: gaps.slice(used, used += p.gaps.length) }) } }] } }) }
const sentAll = (fake) => fake.complete.mock.calls.map(([body]) => JSON.parse(body.messages[1].content))
  .reduce((all, p) => ({ gist: [...all.gist, ...p.gist], discrimination: [...all.discrimination, ...p.discrimination], gaps: [...all.gaps, ...p.gaps] }), { gist: [], discrimination: [], gaps: [] })

const candidates = () => cleanListeningQuestions(valid, transcript)
beforeEach(() => { vi.mocked(createReadingConnection).mockRejectedValue(new Error('没有找到 DeepSeek 密钥')) })
afterEach(async () => { vi.resetAllMocks(); await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))) })

describe('listening v2 validation', () => {
  it('uses the new finalized prompt byte for byte and a separate v2 cache key', async () => {
    expect(LISTENING_PROMPT).toBe(await readFile(join(process.cwd(), 'docs/tasks/prompts/listening-questions.txt'), 'utf8'))
    expect(LISTENING_PROMPT_VERSION).toBe('listening-v2-2026-12-04.11')
    expect(listeningQuestionsKey(input.episodeId)).toBe(createHash('sha256').update(`${LISTENING_PROMPT_VERSION}\u0000${input.episodeId}`).digest('hex'))
    expect(listeningQuestionsKey(input.episodeId, 'listening-questions-v1')).not.toBe(listeningQuestionsKey(input.episodeId))
  })
  it('restores exact gist evidence, gap sentences and answer words after whitespace/apostrophe normalization', () => {
    const raw = structuredClone(valid)
    raw.gist[1].evidence = "Il fallait qu'elle vînt."
    raw.gaps[0].sentence = "Il fallait qu'elle ___."
    raw.gaps[1].sentence = 'Voilà : il ___.'
    raw.gaps[2].sentence = 'Alors elle ___.'
    raw.gaps[4].answer = "aujourd'hui"
    const result = cleanListeningQuestions(raw, transcript)
    expect(result.gist[1].evidence).toBe(sentences[0])
    expect(result.gaps.map((gap) => gap.evidence)).toEqual(sentences)
    expect(result.gaps.map((gap) => gap.sentence.replace('___', gap.answer))).toEqual(sentences)
    expect(result.gaps.map((gap) => gap.answer)).toEqual(answers)
  })
  it.each([
    { sentence: 'Il fallait qu’elle vînt.', answer: 'vînt' },
    { sentence: 'Il ___ qu’elle ___.', answer: 'vînt' },
    { sentence: 'Il fallait qu’elle ___.', answer: 'vint' },
    { sentence: 'Demain elle ___.', answer: 'vînt' },
    { sentence: 'Il fallait ___.', answer: 'qu’elle vînt' },
    { sentence: 'Il fallait qu’elle ___.', answer: 'vînt.' },
    { sentence: 'Il fallait qu’elle ___.', answer: '' },
  ])('drops an invalid gap rather than repairing its wording: %#', (invalid) => {
    const raw = { ...valid, gaps: [{ ...valid.gaps[0], ...invalid }, ...valid.gaps.slice(1)] }
    const result = cleanListeningQuestions(raw, transcript)
    expect(result.gaps).toHaveLength(7)
    expect(result.gaps.some((gap) => gap.evidence === sentences[0])).toBe(false)
  })
  it('orders gaps by the transcript, removes duplicate sentences and keeps apostrophe/hyphen/numeric answers', () => {
    const result = cleanListeningQuestions({ ...valid, gaps: [...valid.gaps].reverse().concat(valid.gaps[0]) }, transcript)
    expect(result.gaps.map((gap) => gap.answer)).toEqual(answers)
  })
  it('drops unmatched gist evidence and malformed choices', () => {
    for (const change of [{ evidence: 'Inventé.' }, { options: ['Oui', ' Oui ', 'Non'] }, { options: ['Oui', 'Non'] }, { answer: 3 }, { answer: 0.5 }]) {
      expect(cleanListeningQuestions({ ...valid, gist: [{ ...valid.gist[0], ...change }, valid.gist[1]] }, transcript).gist).toHaveLength(1)
    }
  })
  it('requires at least one gist and three valid gaps', () => {
    expect(() => requireEnough(cleanListeningQuestions({ ...valid, gist: [] }, transcript), { minGist: 1, minGaps: 3 })).toThrow('题目不足')
    expect(() => requireEnough(cleanListeningQuestions({ ...valid, gaps: valid.gaps.slice(0, 2) }, transcript), { minGist: 1, minGaps: 3 })).toThrow('题目不足')
    expect(cleanListeningQuestions({ gist: valid.gist.slice(0, 1), gaps: valid.gaps.slice(0, 3) }, transcript).gaps).toHaveLength(3)
  })
  it('shuffles a selected gist reproducibly, preserving the answer and varying positions across episodes', () => {
    const original = candidates().gist.slice(0, 1)
    const positions = new Set()
    for (let seed = 0; seed < 20; seed++) {
      const shuffled = shuffleListeningOptions(original, `episode-${seed}`)
      expect(shuffled).toEqual(shuffleListeningOptions(original, `episode-${seed}`))
      expect(shuffled[0].options[shuffled[0].answer]).toBe(original[0].options[original[0].answer])
      positions.add(shuffled[0].answer)
    }
    expect(positions.size).toBe(3)
  })
  it.each([null, {}, { ...input, sourceId: 'edito' }, { ...input, episodeId: '' }, { ...input, title: 'x'.repeat(501) }, { ...input, pageUrl: 'https://evil.example/' }])('rejects invalid input %#', (payload) => {
    expect(() => validateQuestionsInput(payload)).toThrow()
  })
})

describe('DeepSeek blind-guess selection', () => {
  const policy = { gist: 2, minGist: 1, gaps: 8, minGaps: 3 }
  it('sends only visible questions, filters every guessed answer and never backfills', async () => {
    // « Une attente » is the first question's key (picked in all three rounds) and not the second's (missed at once).
    const clean = candidates(), fake = { complete: reader(() => 'Une attente', answers.map((a, i) => i % 2 ? 'inconnu' : a)) }
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    const signal = new AbortController().signal
    const result = await filterListeningCandidates(clean, '自编节目', { signal, policy, transcript })
    expect(createReadingConnection).toHaveBeenCalledWith(signal, { thinking: 'disabled', temperature: 1 })
    // Each comprehension question alone, then the gaps together: the guesser never reads gap sentences while
    // answering comprehension, nor other comprehension questions. Two more rounds for the question it hit.
    expect(fake.complete).toHaveBeenCalledTimes(clean.gist.length + 1 + 2)
    const [[body, actualSignal]] = fake.complete.mock.calls
    expect(body.model).toBe('deepseek-flash'); expect(actualSignal).toBe(signal)
    const bodies = fake.complete.mock.calls.map(([b]) => JSON.parse(b.messages[1].content))
    const { question, options } = clean.gist[0]
    expect(bodies).toEqual([...clean.gist.map(({ question, options }) => ({ programme: '自编节目', gist: [{ question, options }], gaps: [], discrimination: [] })),
      { programme: '自编节目', gist: [], gaps: clean.gaps.map(({ sentence }) => ({ sentence })), discrimination: [] },
      // Rounds 2 and 3 rotate the options, so a position habit cannot hit the key every time.
      ...[1, 2].map((round) => ({ programme: '自编节目', gist: [{ question, options: [0, 1, 2].map((i) => options[(i + round) % 3]) }], gaps: [], discrimination: [] }))])
    expect(result.questions[0].question).toBe(valid.gist[1].question)
    expect(result.questions.slice(1).map((q) => q.answer)).toEqual(answers.filter((_, i) => i % 2))
  })
  it('guesses at most six requests at a time and starts none after a failure', async () => {
    const many = { ...candidates(), gist: Array.from({ length: 14 }, (_, i) => ({ ...candidates().gist[0], question: `Question inventée ${i} ?` })) }
    let open = 0, peak = 0
    const slow = { complete: vi.fn(async (body) => { open++; peak = Math.max(peak, open); await new Promise((r) => setTimeout(r, 5)); open--
      const p = JSON.parse(body.messages[1].content)
      return { choices: [{ message: { content: JSON.stringify({ gist: p.gist.map(() => 2), discrimination: [], gaps: p.gaps.map(() => 'inconnu') }) } }] } }) }
    await filterListeningCandidates(many, '自编', { policy: { ...policy, minGaps: 0 }, transcript, guessProvider: slow }).catch(() => {})
    expect(slow.complete).toHaveBeenCalledTimes(15); expect(peak).toBe(6)
    const failing = { complete: vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); throw new Error('offline') }) }
    await expect(filterListeningCandidates(many, '自编', { policy, transcript, guessProvider: failing })).rejects.toThrow('盲猜核对')
    expect(failing.complete.mock.calls.length).toBeLessThanOrEqual(6)
  })
  it('fails when all keys can be guessed, including case/accent variants', async () => {
    const guesses = answers.map((a) => a.toUpperCase().normalize('NFD').replace(/\p{M}/gu, ''))
    await expect(filterListeningCandidates(candidates(), '自编', { policy, transcript,
      guessProvider: { complete: reader((q) => q.question.endsWith('1 ?') ? 'Une attente' : 'Une promenade', guesses) } })).rejects.toThrow('这次没出成')
  })
  it.each(['missing key', 'network', 'malformed JSON', 'wrong count', 'invalid choice'])('surfaces %s without an unchecked fallback', async (failure) => {
    const fake = provider()
    if (failure === 'missing key') vi.mocked(createReadingConnection).mockRejectedValue(new Error('没有找到 DeepSeek 密钥'))
    else {
      vi.mocked(createReadingConnection).mockResolvedValue(fake)
      if (failure === 'network') fake.complete.mockRejectedValue(new Error('offline'))
      else fake.complete.mockResolvedValue({ choices: [{ message: { content: failure === 'malformed JSON' ? '{broken' : JSON.stringify({ gist: failure === 'invalid choice' ? [3, 0] : [0, 1], gaps: [], discrimination: [] }) } }] })
    }
    await expect(filterListeningCandidates(candidates(), '自编', { policy, transcript })).rejects.toThrow('盲猜核对')
  })
  it('does not hide cancellation as success', async () => {
    const controller = new AbortController(), fake = provider()
    fake.complete.mockImplementation(async () => { controller.abort(); throw new Error('aborted') })
    await expect(filterListeningCandidates(candidates(), '自编', { signal: controller.signal, guessProvider: fake, policy, transcript })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('local listening service settings and old caches', () => {
  it('uses saved effort, ignores client text and keeps old cache files untouched', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'high', generationService: 'codex' })
    const old = join(dir, 'listening-questions', `${listeningQuestionsKey(input.episodeId, 'listening-level-v4')}.json`)
    await mkdir(join(dir, 'listening-questions')); await writeFile(old, '{"questions":[]}')
    const fake = provider({ ...fixtureCandidates(), privateExtra: 'discard' })
    vi.mocked(createCodexConnection).mockResolvedValue(fake)
    vi.mocked(createReadingConnection).mockResolvedValue(longGuesser)
    const signal = new AbortController().signal
    const result = await listeningQuestions({ ...fixtureInput(), transcript: 'untrusted', reasoningEffort: 'low' }, { directory: dir, fetchTranscript: async () => longText, signal })
    expect(createCodexConnection).toHaveBeenCalledWith('high', expect.any(AbortSignal), { answerTimeoutMs: 900_000 })
    expect(vi.mocked(createCodexConnection).mock.calls[0][1]).not.toBe(signal)
    const [body] = fake.complete.mock.calls[0]
    expect(body.model).toBe('gpt-6-astra')
    expect(JSON.parse(body.messages[1].content).transcript).toBe(longText)
    expect(await readFile(old, 'utf8')).toBe('{"questions":[]}')
    expect(await readFile(join(dir, 'listening-questions', `${result.cacheKey}.json`), 'utf8')).not.toContain('privateExtra')
  })
  it('does not cache malformed or insufficient output and supports retry', async () => {
    const dir = await directory(), fake = provider(fixtureCandidates())
    const options = { directory: dir, provider: fake, guessProvider: longGuesser, fetchTranscript: async () => longText }
    // Each bad reply is resent once with the same request; two in a row fail.
    fake.complete.mockResolvedValueOnce({ choices: [{ message: { content: 'broken' } }] }).mockResolvedValueOnce({ choices: [{ message: { content: '' } }] })
    await expect(listeningQuestions(fixtureInput(), options)).rejects.toThrow('不是有效 JSON')
    const empty = { choices: [{ message: { content: JSON.stringify({ ...fixtureCandidates(), gist: [], gaps: [], discrimination: [], sentences: [] }) } }] }
    fake.complete.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty)
    await expect(listeningQuestions(fixtureInput(), options)).rejects.toThrow('题目不足')
    expect(fake.complete).toHaveBeenCalledTimes(4)
    // Only the counts-only diagnostics file was written; no question group was cached.
    expect(await readdir(dir)).toEqual(['ai-status'])
    expect(await readdir(join(dir, 'ai-status'))).toEqual(['listening-diagnostics.jsonl'])
    expect((await listeningQuestions(fixtureInput(), options)).questions.length).toBeGreaterThan(6)
  })
  it('drafts on DeepSeek V4 Pro when chosen, blind-checks on flash, and never opens Codex', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'deepseek' })
    const fetch = vi.fn(async () => ({ json: async () => ({ choices: [{ message: { content: JSON.stringify(fixtureCandidates()) } }] }) }))
    const guesser = { complete: vi.fn(longGuesser.complete) }
    vi.mocked(createReadingConnection).mockResolvedValue(guesser)
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], fetch }
    const result = await listeningQuestions(fixtureInput(), { directory: dir, fetchTranscript: async () => longText, generationDeps })
    expect(createCodexConnection).not.toHaveBeenCalled()
    const body = JSON.parse(fetch.mock.calls[0][2].body)
    expect(body.model).toBe('deepseek-v4-pro')
    expect(JSON.parse(body.messages[1].content).transcript).toBe(longText)
    expect(guesser.complete).toHaveBeenCalled()
    expect(guesser.complete.mock.calls.every(([request]) => request.model === 'deepseek-flash')).toBe(true)
    expect(result.drafter).toEqual({ service: 'deepseek', model: 'deepseek-v4-pro' })
    expect(result.questions.length).toBeGreaterThan(6)
  })
  it('refuses DeepSeek drafting without a second model, and does not fall back to Codex', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'deepseek' })
    const fetch = vi.fn()
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash'], fetch }
    await expect(listeningQuestions(fixtureInput(), { directory: dir, fetchTranscript: async () => longText, generationDeps })).rejects.toThrow('两个不同模型')
    expect(fetch).not.toHaveBeenCalled(); expect(createCodexConnection).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it('reports a missing Claude key without any request', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'claude' })
    await expect(listeningQuestions(fixtureInput(), { directory: dir, fetchTranscript: async () => longText, generationDeps: { claude: { readKey: async () => null } } }))
      .rejects.toThrow('还没有 Claude 密钥')
    expect(createCodexConnection).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it('fails for unavailable transcripts without either model', async () => {
    await expect(listeningQuestions(input, { directory: await directory(), fetchTranscript: async () => { throw new Error('offline') } })).rejects.toThrow('RFI 的文稿暂时取不到')
    expect(createCodexConnection).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled()
  })
})
