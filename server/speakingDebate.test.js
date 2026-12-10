import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanDebate, debateKey, DEBATE_SYSTEM, speakingDebate, validateDebateInput } from './speakingDebate.mjs'
import { createReadingConnection } from './readingProvider.mjs'

vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
const directories = []
const input = { document: 'Un cinéma interdit les téléphones.', question: 'Êtes-vous pour ?', transcript: 'Je suis pour l’interdiction. D’abord, les écrans\n  gênent les autres. Par exemple, hier au cinéma. Donc, je suis pour.' }
const result = () => ({ structure: { position: true, positionFr: "Je suis pour l'interdiction.",
  arguments: [{ summaryZh: '屏幕干扰他人', evidenceFr: 'les écrans gênent les autres', hasExample: true }],
  conclusion: true, connecteurs: ['D’abord', 'Donc'], adviceZh: '再展开一个论点。' },
  followUps: [{ questionFr: 'Comment rester joignable pour sa famille ?', whyZh: '回应反方。' }, { questionFr: 'Que feriez-vous si votre voisin utilisait son téléphone ?', whyZh: '展开例子。' }] })
let complete
let directory
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'debate-test-')); directories.push(directory)
  complete = vi.fn().mockImplementation(() => Promise.resolve({ choices: [{ message: { content: JSON.stringify(result()) } }] }))
  vi.mocked(createReadingConnection).mockReset().mockResolvedValue({ complete })
})
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }) })

describe('debate validation', () => {
  it('uses the approved prompt byte for byte', async () => expect(DEBATE_SYSTEM).toBe(await readFile(join(process.cwd(), 'docs/tasks/prompts/debate-feedback.txt'), 'utf8')))
  it('restores whitespace and apostrophes from the original transcript without rewriting meaning', () => {
    const cleaned = cleanDebate(result(), input.transcript)
    expect(cleaned.structure.positionFr).toBe('Je suis pour l’interdiction.')
    expect(cleaned.structure.arguments[0].evidenceFr).toBe('les écrans\n  gênent les autres')
    const raw = result(); raw.structure.positionFr = 'Inventée'; raw.structure.arguments[0].evidenceFr = 'Des cinémas'
    const rejected = cleanDebate(raw, input.transcript)
    expect(rejected.structure.positionFr).toBe('')
    expect(rejected.structure.arguments).toEqual([{ summaryZh: '屏幕干扰他人', evidenceFr: '', hasExample: true }])
    raw.structure.positionFr = 'interdiction'; raw.structure.arguments[0].evidenceFr = '  '
    expect(cleanDebate(raw, input.transcript).structure.arguments[0].evidenceFr).toBe('')
  })
  it('preserves case and accents, with the same normalization as step 4', () => {
    const raw = result(); raw.structure.positionFr = 'Dʼabord'; raw.structure.arguments[0].evidenceFr = 'les ecrans'
    const cleaned = cleanDebate(raw, input.transcript)
    expect(cleaned.structure.positionFr).toBe('D’abord')
    expect(cleaned.structure.arguments[0].evidenceFr).toBe('')
  })
  it.each([0, 1, 3])('rejects %i follow-ups', (count) => {
    const raw = result(); raw.followUps = Array.from({ length: count }, () => raw.followUps[0])
    expect(() => cleanDebate(raw, input.transcript)).toThrow('正好两个')
  })
  it('accepts exactly 25 words, rejects 26, empty questions and invalid structure', () => {
    const raw = result(); raw.followUps[0].questionFr = 'mot '.repeat(25).trim()
    expect(cleanDebate(raw, input.transcript).followUps).toHaveLength(2)
    raw.followUps[0].questionFr += ' mot'; expect(() => cleanDebate(raw, input.transcript)).toThrow('25 词')
    raw.followUps[0].questionFr = ' '; expect(() => cleanDebate(raw, input.transcript)).toThrow()
    expect(() => cleanDebate({ ...result(), structure: { ...result().structure, position: 'yes' } }, input.transcript)).toThrow('不完整')
  })
  it.each(['document', 'question', 'transcript'])('bounds %s and preserves confirmed text verbatim', (field) => {
    expect(validateDebateInput({ ...input, [field]: 'x'.repeat(6000) })[field]).toHaveLength(6000)
    for (const value of ['', null, 'x'.repeat(6001)]) expect(() => validateDebateInput({ ...input, [field]: value })).toThrow()
    expect(validateDebateInput(input)).toEqual(input)
  })
})

describe('debate service', () => {
  it('uses flash with reasoning and 8000 tokens; a fresh cache hit never opens a connection', async () => {
    const signal = new AbortController().signal
    const first = await speakingDebate(input, { directory, signal })
    expect(createReadingConnection).toHaveBeenCalledWith(signal, { thinking: 'enabled', maxTokens: 8000 })
    const [body, receivedSignal, schema] = complete.mock.calls[0]
    expect(body).toEqual({ model: 'deepseek-flash', messages: [{ role: 'system', content: DEBATE_SYSTEM }, { role: 'user', content: JSON.stringify(input) }] })
    expect(receivedSignal).toBe(signal); expect(schema.properties.followUps).toMatchObject({ minItems: 2, maxItems: 2 })
    const key = debateKey(input)
    expect(await readdir(join(directory, 'speaking-debate'))).toEqual([`${key}.json`])
    expect(JSON.parse(await readFile(join(directory, 'speaking-debate', `${key}.json`), 'utf8'))).toEqual(first)
    expect(await speakingDebate(input, { directory })).toEqual(first)
    expect(complete).toHaveBeenCalledOnce(); expect(createReadingConnection).toHaveBeenCalledOnce()
  })
  it('keys the version, document, question and confirmed transcript independently', () => {
    const original = debateKey(input)
    expect(debateKey(input, 'next-version')).not.toBe(original)
    for (const field of Object.keys(input)) expect(debateKey({ ...input, [field]: input[field] + ' ' })).not.toBe(original)
  })
  it('regenerates malformed caches and checks cached quotes again', async () => {
    await speakingDebate(input, { directory })
    const path = join(directory, 'speaking-debate', `${debateKey(input)}.json`)
    await writeFile(path, '{broken')
    await speakingDebate(input, { directory }); expect(complete).toHaveBeenCalledTimes(2)
    const raw = result(); raw.structure.positionFr = 'wrong quote'; await writeFile(path, JSON.stringify(raw))
    expect((await speakingDebate(input, { directory })).structure.positionFr).toBe('')
    expect(complete).toHaveBeenCalledTimes(2)
  })
  it.each([[401, '密钥无效'], [402, '额度已经用完'], [429, '请求过于频繁']])('returns a friendly %i failure without leaking transport details and permits retry', async (statusCode, message) => {
    complete.mockRejectedValueOnce(Object.assign(new Error('private transport details'), { statusCode }))
    await expect(speakingDebate(input, { directory })).rejects.toThrow(message)
    expect(await readdir(directory)).toEqual([])
    await expect(speakingDebate(input, { directory })).resolves.toHaveProperty('structure')
  })
  it.each(['invalid-json', 'length', 'followup'])('does not cache %s output', async (kind) => {
    const raw = result(); raw.followUps = []
    complete.mockResolvedValueOnce({ choices: [{ finish_reason: kind === 'length' ? 'length' : 'stop', message: { content: kind === 'followup' ? JSON.stringify(raw) : '{}' } }] })
    await expect(speakingDebate(input, { directory })).rejects.toThrow()
    expect(await readdir(directory)).toEqual([])
  })
})
