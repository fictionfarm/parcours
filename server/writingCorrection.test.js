import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanWritingCorrection, correctWriting, validateWritingInput, WRITING_SYSTEM, WRITING_VERSION, writingKey } from './writingCorrection.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { createCodexConnection } from './codex.mjs'
import { createLearnStore } from './learn.mjs'

vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
const directories = []
const input = { consigne: 'Un paragraphe.', text: 'Je suis allé à Lyon. Il a une idée.' }
const correction = { original: 'allé', corrected: 'allée', type: 'accord', explanationZh: '这里的主语是女性。' }
const valid = { corrections: [correction], structure: { problematique: false, arguments: 1, exemples: true, connecteurs: [], conclusion: false, adviceZh: '例子可以更具体。' }, correctedText: 'Je suis allée à Lyon. Il a une idée.' }
const connection = (value = valid) => ({ complete: vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify(value) } }] }) })
const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), 'writing-correction-'))
  directories.push(path)
  return path
}
afterEach(async () => { vi.resetAllMocks(); await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })

describe('writing correction contract', () => {
  it('uses the approved prompt byte for byte and a SHA256 key with separate provider and exact text', async () => {
    expect(WRITING_SYSTEM).toBe(await readFile('docs/tasks/prompts/writing-correction.txt', 'utf8'))
    expect(writingKey(input)).toBe(createHash('sha256').update(JSON.stringify([WRITING_VERSION, 'deepseek', input.consigne, input.text])).digest('hex'))
    for (const changes of [{ consigne: 'Autre' }, { provider: 'codex' }, { text: `${input.text} ` }]) expect(writingKey({ ...input, ...changes })).not.toBe(writingKey(input))
    expect(writingKey(input, 'v2')).not.toBe(writingKey(input))
    expect(writingKey({ ...input, reasoningEffort: 'high' })).toBe(writingKey(input))
  })
  it('validates exact input at the 6000-character limit', () => {
    expect(validateWritingInput({ consigne: 'Sujet', text: ' é\n' }).text).toBe(' é\n')
    expect(validateWritingInput({ ...input, text: 'a'.repeat(6000) }).provider).toBe('deepseek')
    expect(validateWritingInput({ ...input, redo: true })).toMatchObject({ provider: 'deepseek', redo: true })
    // The client never names the redo service: that comes from the saved settings.
    for (const payload of [null, {}, { ...input, text: '' }, { ...input, text: 'a'.repeat(6001) }, { ...input, consigne: 1 }, { ...input, provider: 'other' }, { ...input, provider: 'codex' }, { ...input, redo: 'yes' }, { ...input, reasoningEffort: {} }]) expect(() => validateWritingInput(payload)).toThrow()
  })
  it('restores original apostrophes and whitespace, rejects changed letters/case and invalid edits, maps unknown types', () => {
    const text = "🎭 quʼil\u00a0\u202f va. qu’il va."
    const edits = [
      null, { ...correction, original: 'inventé' }, { ...correction, original: 'Qu’il va' },
      { ...correction, original: 'qu’il va', corrected: 'qu’il\nva' },
      { ...correction, original: 'qu’il va', corrected: ' ' },
      { ...correction, original: "qu'il va", corrected: 'qu’il aille', type: 'unknown' },
      { ...correction, original: 'qu’il va', corrected: 'qu’il aille' },
    ]
    expect(cleanWritingCorrection({ ...valid, corrections: edits }, text).corrections).toEqual([
      { ...correction, original: 'quʼil\u00a0\u202f va', corrected: 'qu’il aille', type: 'grammaire' },
      { ...correction, original: 'qu’il va', corrected: 'qu’il aille' },
    ])
  })
  it('allows zero corrections but rejects malformed structure or missing full corrected text', () => {
    expect(cleanWritingCorrection({ ...valid, corrections: [] }, input.text).corrections).toEqual([])
    for (const raw of [null, { ...valid, corrections: null }, { ...valid, structure: { ...valid.structure, arguments: -1 } }, { ...valid, structure: { ...valid.structure, exemples: 'yes' } }, { ...valid, correctedText: '' }]) expect(() => cleanWritingCorrection(raw, input.text)).toThrow('不完整')
  })
})

describe('writing service', () => {
  it('defaults to flash with thinking enabled, sends only the explicit piece, writes and reopens cache', async () => {
    const dir = await directory()
    const fake = connection()
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    const signal = new AbortController().signal
    expect(await correctWriting(input, { directory: dir, signal })).toEqual({ ...valid, provider: 'deepseek' })
    expect(createReadingConnection).toHaveBeenCalledWith(signal, { thinking: 'enabled', maxTokens: 12000 })
    const [body, requestSignal, schema] = fake.complete.mock.calls[0]
    expect(body.model).toBe('deepseek-flash')
    expect(body.messages).toEqual([{ role: 'system', content: WRITING_SYSTEM }, { role: 'user', content: JSON.stringify(input) }])
    expect(requestSignal).toBe(signal)
    expect(schema.required).toEqual(['corrections', 'structure', 'correctedText'])
    expect(JSON.parse(await readFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`), 'utf8'))).toEqual(valid)
    expect(await correctWriting(input, { directory: dir })).toEqual({ ...valid, provider: 'deepseek' })
    expect(createReadingConnection).toHaveBeenCalledOnce()
    expect(fake.complete).toHaveBeenCalledOnce()
    expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('returns a pre-existing valid cache without opening either provider', async () => {
    const dir = await directory()
    await mkdir(join(dir, 'writing-corrections'))
    await writeFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`), JSON.stringify(valid))
    expect(await correctWriting(input, { directory: dir })).toMatchObject({ provider: 'deepseek' })
    expect(createReadingConnection).not.toHaveBeenCalled()
    expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('a redo with Codex chosen keeps the Codex model, effort, request and cache key', async () => {
    const dir = await directory()
    const fake = connection()
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    await correctWriting(input, { directory: dir })
    const codex = connection({ ...valid, correctedText: 'Codex' })
    vi.mocked(createCodexConnection).mockResolvedValue(codex)
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'high', generationService: 'codex' })
    const payload = { ...input, redo: true }
    expect(await correctWriting(payload, { directory: dir })).toMatchObject({ provider: 'codex', correctedText: 'Codex' })
    // Same cache file as before second opinions followed the setting, so earlier Codex corrections still open.
    expect(JSON.parse(await readFile(join(dir, 'writing-corrections', `${writingKey({ ...input, provider: 'codex' })}.json`), 'utf8'))).toMatchObject({ correctedText: 'Codex' })
    expect(writingKey({ ...input, provider: 'codex' })).toBe(createHash('sha256').update(JSON.stringify([WRITING_VERSION, 'codex', input.consigne, input.text])).digest('hex'))
    expect(createCodexConnection).toHaveBeenCalledWith('high', undefined)
    expect(codex.complete.mock.calls[0][0].model).toBe('gpt-6-astra')
    expect(codex.complete.mock.calls[0][0].messages).toEqual(fake.complete.mock.calls[0][0].messages)
    await correctWriting({ ...payload, reasoningEffort: 'low' }, { directory: dir })
    expect(codex.complete).toHaveBeenCalledOnce()
    await correctWriting({ ...payload, text: `${input.text} Encore.`, reasoningEffort: 'medium' }, { directory: dir })
    expect(createCodexConnection).toHaveBeenLastCalledWith('medium', undefined)
  })
  it('a redo with DeepSeek chosen uses its drafting model and its own cache, never flash', async () => {
    const dir = await directory()
    const flash = connection()
    vi.mocked(createReadingConnection).mockResolvedValue(flash)
    await correctWriting(input, { directory: dir })
    await createLearnStore(dir).saveSettings({ generationService: 'deepseek' })
    const redo = { ...valid, correctedText: 'Redo' }
    const fetch = vi.fn(async () => ({ json: async () => ({ choices: [{ message: { content: JSON.stringify(redo) } }] }) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], fetch }
    expect(await correctWriting({ ...input, redo: true }, { directory: dir, generationDeps })).toEqual({ ...redo, provider: 'deepseek' })
    const sent = JSON.parse(fetch.mock.calls[0][2].body)
    expect(sent).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' }, max_tokens: 12000 })
    expect(sent.messages.slice(0, 2)).toEqual(flash.complete.mock.calls[0][0].messages)
    const redoKey = writingKey({ ...input, provider: 'deepseek-redo:deepseek-v4-pro' })
    expect(redoKey).not.toBe(writingKey(input))
    expect(JSON.parse(await readFile(join(dir, 'writing-corrections', `${redoKey}.json`), 'utf8'))).toEqual(redo)
    expect(JSON.parse(await readFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`), 'utf8'))).toEqual(valid)
    // The first correction still reads flash; the redo reopens its own cache.
    expect(await correctWriting(input, { directory: dir })).toEqual({ ...valid, provider: 'deepseek' })
    expect(await correctWriting({ ...input, redo: true }, { directory: dir, generationDeps })).toEqual({ ...redo, provider: 'deepseek' })
    expect(fetch).toHaveBeenCalledOnce(); expect(flash.complete).toHaveBeenCalledOnce()
    expect(createReadingConnection).toHaveBeenCalledOnce(); expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('a Claude redo is sent the effort saved in 设置 (not the client\'s), and is keyed by it', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'claude', reasoningEffort: 'high' })
    const sent = []
    const client = { messages: { stream: (params) => { sent.push(params)
      return { finalMessage: async () => ({ model: params.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...valid, correctedText: 'Claude' }) }] }) } } } }
    const generationDeps = { claude: { readKey: async () => 'test-key-not-real', createClient: () => client } }
    expect(await correctWriting({ ...input, redo: true, reasoningEffort: 'low' }, { directory: dir, generationDeps })).toMatchObject({ provider: 'claude', correctedText: 'Claude' })
    expect(sent[0]).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'high' } })
    expect(JSON.parse(await readFile(join(dir, 'writing-corrections', `${writingKey({ ...input, provider: 'claude-redo:claude-opus-5-5:high' })}.json`), 'utf8'))).toMatchObject({ correctedText: 'Claude' })
    expect(createCodexConnection).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it('a DeepSeek redo without a drafting model fails instead of falling back to flash or Codex', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'deepseek' })
    const fetch = vi.fn()
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash'], fetch }
    await expect(correctWriting({ ...input, redo: true }, { directory: dir, generationDeps })).rejects.toMatchObject({ message: expect.stringContaining('没有可用的起草模型'), statusCode: 503 })
    expect(fetch).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled(); expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('a redo with Claude chosen and no Claude key sends nothing and says so', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'claude' })
    const fake = connection()
    await expect(correctWriting({ ...input, redo: true }, { directory: dir, connection: fake, generationDeps: { claude: { readKey: async () => null } } }))
      .rejects.toMatchObject({ message: expect.stringContaining('还没有 Claude 密钥'), statusCode: 503 })
    await expect(correctWriting({ ...input, redo: true }, { directory: dir, generationDeps: { claude: { readKey: async () => null } } })).rejects.toThrow('还没有 Claude 密钥')
    expect(createReadingConnection).not.toHaveBeenCalled(); expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('reports friendly failures without caching or switching providers and can retry', async () => {
    const dir = await directory()
    const fake = connection()
    fake.complete.mockRejectedValueOnce(Object.assign(new Error('private upstream detail'), { statusCode: 402 }))
    await expect(correctWriting(input, { directory: dir, connection: fake })).rejects.toThrow('额度已经用完')
    await expect(readFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await correctWriting(input, { directory: dir, connection: fake })).toMatchObject({ provider: 'deepseek' })
    await createLearnStore(dir).saveSettings({ generationService: 'codex' })
    vi.mocked(createCodexConnection).mockRejectedValueOnce(new Error('Codex 未登录'))
    await expect(correctWriting({ ...input, redo: true }, { directory: dir })).rejects.toThrow('Codex 未登录')
    expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it.each(['{truncated', JSON.stringify(valid)])('reports length truncation before JSON parsing, never caches it, and allows retry (%s)', async (content) => {
    const dir = await directory()
    const fake = connection()
    fake.complete.mockResolvedValueOnce({ choices: [{ finish_reason: 'length', message: { content } }] })
    await expect(correctWriting(input, { directory: dir, connection: fake })).rejects.toThrow('批改内容太长被截断了，请重试；习作很长时可以分两次交。')
    await expect(readFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await correctWriting(input, { directory: dir, connection: fake })).toEqual({ ...valid, provider: 'deepseek' })
    expect(fake.complete).toHaveBeenCalledTimes(2)
  })
  it('rejects invalid JSON and replaces damaged cache on the next explicit request', async () => {
    const dir = await directory()
    const fake = connection()
    fake.complete.mockResolvedValueOnce({ choices: [{ message: { content: '{broken' } }] })
    await expect(correctWriting(input, { directory: dir, connection: fake })).rejects.toThrow('不是有效 JSON')
    await mkdir(join(dir, 'writing-corrections'))
    await writeFile(join(dir, 'writing-corrections', `${writingKey(input)}.json`), '{broken')
    expect(await correctWriting(input, { directory: dir, connection: fake })).toEqual({ ...valid, provider: 'deepseek' })
  })
})
