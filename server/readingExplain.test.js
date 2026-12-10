import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanExplanation, CODEX_EXPLANATION_VERSION, EXPLANATION_VERSION, REDO_EXPLANATION_VERSIONS, explanationKey, explanationStatus, explainReading, validateExplainInput } from './readingExplain.mjs'
import { createReadingConnection } from './readingProvider.mjs'
import { createCodexConnection } from './codex.mjs'
import { createLearnStore } from './learn.mjs'

vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
const directories = []
const paragraph = 'Il fallait qu’elle vînt. Elle ne disait rien.'
const valid = { meaningZh: '她必须来。她什么也没说。', notes: [{ fr: 'Il fallait', zh: '未完成过去时，说明过去的必要性。' }] }
const deepseekResult = { ...valid, provider: 'deepseek', cacheKey: explanationKey(paragraph), redo: false }
const codexResult = { ...valid, provider: 'codex', cacheKey: explanationKey(paragraph, CODEX_EXPLANATION_VERSION), redo: true }
const provider = (answer = valid) => ({ complete: vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify(answer) } }] }) })
const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), 'reading-explain-'))
  directories.push(path)
  return path
}
afterEach(async () => { vi.resetAllMocks(); await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })

describe('paragraph explanation contract', () => {
  it('keys exact text and prompt version with sha256, excluding title and effort', () => {
    expect(explanationKey(paragraph)).toBe(createHash('sha256').update(`${EXPLANATION_VERSION}\u0000${paragraph}`).digest('hex'))
    expect(explanationKey(paragraph)).toHaveLength(64)
    expect(explanationKey(paragraph, 'v2')).not.toBe(explanationKey(paragraph))
    expect(explanationKey(`${paragraph} `)).not.toBe(explanationKey(paragraph))
  })
  it('preserves exact text and rejects missing or overlong paragraphs', () => {
    expect(validateExplainInput({ text: '  Il\u00a0vient.\n' }).text).toBe('  Il\u00a0vient.\n')
    expect(validateExplainInput({ text: 'a'.repeat(3000) }).text).toHaveLength(3000)
    for (const payload of [null, {}, { text: ' ' }, { text: 1 }, { text: 'a'.repeat(3001) }, { text: paragraph, context: 1 }]) {
      expect(() => validateExplainInput(payload)).toThrow()
    }
  })
  it('keeps at most three verbatim excerpts, discards invalid notes, and requires a meaning', () => {
    const notes = [{ fr: 'elle vint', zh: '改写，不可接受' }, { fr: '', zh: '空' }, null, { fr: 'Elle', zh: ' ' }, ...Array.from({ length: 4 }, () => valid.notes[0])]
    expect(cleanExplanation({ ...valid, notes }, paragraph).notes).toEqual(Array.from({ length: 3 }, () => valid.notes[0]))
    expect(cleanExplanation({ ...valid, notes: [] }, paragraph).notes).toEqual([])
    expect(() => cleanExplanation({ meaningZh: ' ', notes: [] }, paragraph)).toThrow('没有给出整段')
  })
  it.each([
    ["Il fallait qu'elle vînt.", 'qu’elle', "qu'elle"],
    ['Il fallait qu’elle vînt.', "qu'elle", 'qu’elle'],
    ['Il fallait quʼelle vînt.', 'qu’elle', 'quʼelle'],
    ['Il fallait qu’elle vînt.', 'quʼelle', 'qu’elle'],
  ])('matches apostrophe variants and restores the exact original in %s', (text, fr, expected) => {
    expect(cleanExplanation({ ...valid, notes: [{ fr, zh: '结构。' }] }, text).notes).toEqual([{ fr: expected, zh: '结构。' }])
  })
  it.each([
    ['Voilà\u00a0: il\u202fvient. Alors\n  elle part.', 'il vient. Alors elle', 'il\u202fvient. Alors\n  elle'],
    ['Il vient, puis elle part.', 'puis\u00a0\u202f\telle', 'puis elle'],
    ['🎭\u00a0\u202f Il\n  disait : « qu’elle vînt ».', "qu'elle vînt", 'qu’elle vînt'],
  ])('maps collapsed whitespace back to exact offsets in %s', (text, fr, expected) => {
    expect(cleanExplanation({ ...valid, notes: [{ fr, zh: '结构。' }] }, text).notes).toEqual([{ fr: expected, zh: '结构。' }])
  })
  it('still rejects changed words, pronouns, accents and letter case after normalization', () => {
    const notes = ['qui vient', 'il vient', 'qu’elle vint', 'elle vînt demain'].map((fr) => ({ fr, zh: '不在原文。' }))
    expect(cleanExplanation({ ...valid, notes }, 'Il fallait qu’elle vînt.')).toEqual({ ...valid, notes: [] })
  })
})

describe('local explanation service', () => {
  it('returns a disk cache before opening DeepSeek, even with a different title or effort', async () => {
    const dir = await directory()
    await mkdir(join(dir, 'explanations'))
    await writeFile(join(dir, 'explanations', `${explanationKey(paragraph)}.json`), JSON.stringify(valid))
    expect(await explainReading({ text: paragraph, context: 'Autre titre', reasoningEffort: 'high' }, { directory: dir })).toEqual(deepseekResult)
    expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it.each(['reading-explain-v1', 'reading-explain-v2-deepseek'])('does not reuse or delete old cache %s', async (version) => {
    const dir = await directory()
    await mkdir(join(dir, 'explanations'))
    const oldPath = join(dir, 'explanations', `${explanationKey(paragraph, version)}.json`)
    await writeFile(oldPath, JSON.stringify({ ...valid, meaningZh: '旧缓存' }))
    const fake = provider()
    expect(EXPLANATION_VERSION).toBe('reading-explain-v3-deepseek')
    expect(await explainReading({ text: paragraph }, { directory: dir, provider: fake })).toEqual(deepseekResult)
    expect(fake.complete).toHaveBeenCalledOnce()
    expect(JSON.parse(await readFile(oldPath, 'utf8')).meaningZh).toBe('旧缓存')
  })
  it('uses flash independently of Codex effort, one paragraph and schema, then reopens a cleaned cache', async () => {
    const dir = await directory()
    const fake = provider({ ...valid, notes: [...valid.notes, { fr: 'inventé', zh: '不在原文' }] })
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    const result = await explainReading({ text: paragraph, context: 'Titre', reasoningEffort: 'medium' }, { directory: dir })
    expect(result).toEqual(deepseekResult)
    expect(createReadingConnection).toHaveBeenCalledWith(undefined, { thinking: 'enabled' })
    const [body, , schema] = fake.complete.mock.calls[0]
    expect(body.model).toBe('deepseek-flash')
    expect(body.messages[0].content).toContain('写完后逐条核对，不合格的删掉')
    expect(JSON.parse(body.messages[1].content)).toEqual({ text: paragraph, context: 'Titre' })
    expect(schema.properties.notes.maxItems).toBe(3)
    expect(JSON.parse(await readFile(join(dir, 'explanations', `${explanationKey(paragraph)}.json`), 'utf8'))).toEqual(valid)
    expect(await explainReading({ text: paragraph }, { directory: dir })).toEqual(deepseekResult)
    expect(fake.complete).toHaveBeenCalledOnce()
  })
  it('switches only a flagged paragraph to Codex, persists its separate cache, and re-flags Codex without switching back', async () => {
    const dir = await directory()
    const fake = provider()
    const codex = provider()
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    vi.mocked(createCodexConnection).mockResolvedValue(codex)
    await explainReading({ text: paragraph, context: 'Titre' }, { directory: dir })
    const other = `${paragraph} Encore.`
    await explainReading({ text: other }, { directory: dir })
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'high', generationService: 'codex' })
    const itemId = `explain:${explanationKey(paragraph)}`
    await createLearnStore(dir).addFlag({ itemId, note: '时态的说明矛盾。' })
    expect((await createLearnStore(dir).records()).flags).toMatchObject([{ itemId, note: '时态的说明矛盾。' }])
    await expect(readFile(join(dir, 'explanations', `${explanationKey(paragraph)}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(fake.complete).toHaveBeenCalledTimes(2)
    expect(await explanationStatus({ text: paragraph }, { directory: dir })).toEqual({ provider: 'codex', cacheKey: codexResult.cacheKey, redo: true })
    expect(createCodexConnection).not.toHaveBeenCalled()
    expect(await explainReading({ text: paragraph, context: 'Titre', reasoningEffort: 'low' }, { directory: dir })).toEqual(codexResult)
    expect(createCodexConnection).toHaveBeenCalledWith('high', undefined)
    const [body, , schema] = codex.complete.mock.calls[0]
    expect(body.model).toBe('gpt-6-astra')
    expect(body.messages).toEqual(fake.complete.mock.calls[0][0].messages)
    expect(schema).toEqual(fake.complete.mock.calls[0][2])
    expect(JSON.parse(await readFile(join(dir, 'explanations', `${codexResult.cacheKey}.json`), 'utf8'))).toEqual(valid)
    expect(await explainReading({ text: paragraph, context: 'Autre titre' }, { directory: dir })).toEqual(codexResult)
    expect(codex.complete).toHaveBeenCalledOnce()
    await explainReading({ text: other }, { directory: dir })
    expect(fake.complete).toHaveBeenCalledTimes(2)
    await createLearnStore(dir).addFlag({ itemId: `explain:${codexResult.cacheKey}`, note: '仍有错误。' })
    await expect(readFile(join(dir, 'explanations', `${codexResult.cacheKey}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await createLearnStore(dir).records()).flags).toHaveLength(2)
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'ultra' })
    expect(await explainReading({ text: paragraph }, { directory: dir })).toEqual(codexResult)
    expect(createCodexConnection).toHaveBeenLastCalledWith('ultra', undefined)
    expect(codex.complete).toHaveBeenCalledTimes(2)
    expect(fake.complete).toHaveBeenCalledTimes(2)
  })
  it('redoes a flagged paragraph on the chosen DeepSeek drafting model, in a cache of its own', async () => {
    const dir = await directory()
    await createLearnStore(dir).saveSettings({ generationService: 'deepseek' })
    await mkdir(join(dir, 'explanations'))
    // A Codex redo cached earlier is not shown once DeepSeek is chosen.
    await writeFile(join(dir, 'explanations', `${codexResult.cacheKey}.json`), JSON.stringify({ ...valid, meaningZh: '旧的 Codex 讲解。' }))
    await createLearnStore(dir).addFlag({ itemId: `explain:${explanationKey(paragraph)}` })
    const status = await explanationStatus({ text: paragraph }, { directory: dir })
    expect(status).toEqual({ provider: 'deepseek', cacheKey: explanationKey(paragraph, REDO_EXPLANATION_VERSIONS.deepseek), redo: true })
    expect(status.cacheKey).not.toBe(explanationKey(paragraph))
    const fetch = vi.fn(async () => ({ json: async () => ({ choices: [{ message: { content: JSON.stringify(valid) } }] }) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], fetch }
    expect(await explainReading({ text: paragraph }, { directory: dir, generationDeps })).toEqual({ ...valid, ...status })
    expect(JSON.parse(fetch.mock.calls[0][2].body)).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' } })
    expect(createCodexConnection).not.toHaveBeenCalled(); expect(createReadingConnection).not.toHaveBeenCalled()
    await createLearnStore(dir).saveSettings({ generationService: 'claude' })
    await expect(explainReading({ text: paragraph }, { directory: dir, generationDeps: { claude: { readKey: async () => null } } })).rejects.toThrow('还没有 Claude 密钥')
  })
  it('ignores client provider choices and unflagged Codex cache files', async () => {
    const dir = await directory()
    await mkdir(join(dir, 'explanations'))
    await writeFile(join(dir, 'explanations', `${codexResult.cacheKey}.json`), JSON.stringify(valid))
    const fake = provider()
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    expect(await explanationStatus({ text: paragraph, provider: 'codex' }, { directory: dir })).toEqual({ provider: 'deepseek', cacheKey: deepseekResult.cacheKey, redo: false })
    expect(createReadingConnection).not.toHaveBeenCalled()
    expect(await explainReading({ text: paragraph, provider: 'codex' }, { directory: dir })).toEqual(deepseekResult)
    expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('keeps Codex failures retryable without returning an old DeepSeek cache or switching providers', async () => {
    const dir = await directory()
    await mkdir(join(dir, 'explanations'))
    await writeFile(join(dir, 'explanations', `${deepseekResult.cacheKey}.json`), JSON.stringify(valid))
    // A Codex flag alone is enough to preserve the user's choice after reopening.
    await createLearnStore(dir).addFlag({ itemId: `explain:${codexResult.cacheKey}` })
    await createLearnStore(dir).saveSettings({ reasoningEffort: 'medium', generationService: 'codex' })
    vi.mocked(createCodexConnection).mockRejectedValueOnce(new Error('Codex 未登录'))
    await expect(explainReading({ text: paragraph }, { directory: dir })).rejects.toThrow('Codex 未登录')
    const codex = provider({ ...valid, notes: [{ fr: "qu'elle", zh: '同样恢复原文。' }] })
    vi.mocked(createCodexConnection).mockResolvedValue(codex)
    codex.complete.mockResolvedValueOnce({ choices: [{ message: { content: 'not-json' } }] })
    await expect(explainReading({ text: paragraph }, { directory: dir })).rejects.toThrow('Codex 返回的内容不是有效 JSON')
    await expect(readFile(join(dir, 'explanations', `${codexResult.cacheKey}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    const signal = new AbortController().signal
    expect(await explainReading({ text: paragraph }, { directory: dir, signal })).toMatchObject({ ...codexResult, notes: [{ fr: 'qu’elle', zh: '同样恢复原文。' }] })
    expect(createCodexConnection).toHaveBeenLastCalledWith('medium', signal)
    expect(codex.complete.mock.calls.at(-1)[1]).toBe(signal)
    expect(createReadingConnection).not.toHaveBeenCalled()
  })
  it('reports friendly DeepSeek failures without caching them, allowing retry', async () => {
    const dir = await directory()
    const fake = provider()
    fake.complete.mockRejectedValueOnce(Object.assign(new Error('raw provider failure'), { statusCode: 402 }))
    await expect(explainReading({ text: paragraph }, { directory: dir, provider: fake })).rejects.toThrow('额度已经用完')
    await expect(readFile(join(dir, 'explanations', `${explanationKey(paragraph)}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await explainReading({ text: paragraph }, { directory: dir, provider: fake })).toEqual(deepseekResult)
    expect(createCodexConnection).not.toHaveBeenCalled()
  })
  it('rejects malformed JSON and empty meaning, and replaces damaged cache on explicit retry', async () => {
    const dir = await directory()
    const fake = provider()
    fake.complete.mockResolvedValueOnce({ choices: [{ message: { content: 'not-json' } }] })
    await expect(explainReading({ text: paragraph }, { directory: dir, provider: fake })).rejects.toThrow('不是有效 JSON')
    await expect(explainReading({ text: paragraph }, { directory: dir, provider: provider({ meaningZh: '' }) })).rejects.toThrow('没有给出整段')
    await mkdir(join(dir, 'explanations'))
    await writeFile(join(dir, 'explanations', `${explanationKey(paragraph)}.json`), '{broken')
    expect(await explainReading({ text: paragraph }, { directory: dir, provider: fake })).toEqual(deepseekResult)
  })
})
