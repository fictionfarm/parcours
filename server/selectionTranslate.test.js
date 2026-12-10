import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearTranslateCache, selectionKind, translateSelection, validateTranslateInput } from './selectionTranslate.mjs'
import { createReadingConnection } from './readingProvider.mjs'

vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))

function provider(answer) {
  return { complete: vi.fn(async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] })) }
}

afterEach(() => { clearTranslateCache(); vi.clearAllMocks() })

describe('selectionKind', () => {
  it('treats up to four words as a lookup and longer spans as translation', () => {
    expect(selectionKind('remplace')).toBe('lexical')
    expect(selectionKind('se rendre compte de')).toBe('lexical')
    expect(selectionKind("l'avenir")).toBe('lexical')
    expect(selectionKind('Les machines ne peuvent pas remplacer un réalisateur.')).toBe('sentence')
    expect(selectionKind('Oui. Non')).toBe('sentence')
  })
})

describe('validateTranslateInput', () => {
  it('normalises whitespace and rejects empty or oversized selections', () => {
    expect(validateTranslateInput({ selection: '  la\n venue ', context: 'x'.repeat(3000) })).toEqual({ selection: 'la venue', context: 'x'.repeat(1800) })
    expect(() => validateTranslateInput({ selection: '  ' })).toThrow('没有划选到法语文字')
    expect(() => validateTranslateInput({ selection: '123' })).toThrow('没有划选到法语文字')
    expect(() => validateTranslateInput({ selection: 'a'.repeat(801) })).toThrow('超过 800 字')
  })
})

describe('translateSelection', () => {
  it('translates even short collected fragments as sentences, with a separate cache from lexical lookups', async () => {
    const fake = provider({ lemma: 'venir', meaningZh: '来', translationZh: '他来了。' })
    expect((await translateSelection({ selection: 'Il vient.' }, { provider: fake })).kind).toBe('lexical')
    expect((await translateSelection({ selection: 'Il vient.', mode: 'sentence' }, { provider: fake })).translationZh).toBe('他来了。')
    expect(fake.complete).toHaveBeenCalledTimes(2)
    expect(() => validateTranslateInput({ selection: 'Il vient.', mode: 'unknown' })).toThrow('模式')
  })
  it('uses DeepSeek flash and the existing schema, without applying Codex effort or reconnecting on a cache hit', async () => {
    const fake = provider({ lemma: 'mot', meaningZh: '词' })
    vi.mocked(createReadingConnection).mockResolvedValue(fake)
    const signal = new AbortController().signal
    await translateSelection({ selection: 'mot', reasoningEffort: 'high' }, { signal })
    expect(createReadingConnection).toHaveBeenCalledWith(signal)
    expect(fake.complete.mock.calls[0][0].model).toBe('deepseek-flash')
    expect(fake.complete.mock.calls[0][2].required).toContain('meaningZh')
    await translateSelection({ selection: 'mot' })
    expect(createReadingConnection).toHaveBeenCalledOnce()
    expect(fake.complete).toHaveBeenCalledOnce()
  })
  it.each([[401, '密钥无效'], [402, '额度已经用完']])('reports failure %i safely without caching it', async (statusCode, message) => {
    const fake = provider({ meaningZh: '词' })
    fake.complete.mockRejectedValueOnce(Object.assign(new Error('raw response must not be shown'), { statusCode }))
    await expect(translateSelection({ selection: 'mot' }, { provider: fake })).rejects.toThrow(message)
    expect((await translateSelection({ selection: 'mot' }, { provider: fake })).cached).toBe(false)
    expect(fake.complete).toHaveBeenCalledTimes(2)
  })
  it('returns a lookup for a word, keeps only lexical fields, and caches by selection and context', async () => {
    const fake = provider({ lemma: 'remplacer', partOfSpeech: '动词', gender: '', meaningZh: '取代', translationZh: '不该出现', noteZh: '' })
    const input = { selection: 'remplace', context: 'Les machines ne peuvent pas remplace un réalisateur.' }
    const first = await translateSelection(input, { provider: fake })
    expect(first).toMatchObject({ kind: 'lexical', lemma: 'remplacer', partOfSpeech: '动词', meaningZh: '取代', translationZh: '', cached: false })
    expect(fake.complete.mock.calls[0][0].messages[1].content).toContain('上下文：Les machines')
    const second = await translateSelection(input, { provider: fake })
    expect(second.cached).toBe(true)
    expect(fake.complete).toHaveBeenCalledTimes(1)
  })

  it('returns a translation for a sentence and drops lexical fields', async () => {
    const fake = provider({ lemma: 'x', partOfSpeech: 'x', gender: 'm', meaningZh: 'x', translationZh: '机器取代不了导演。', noteZh: '' })
    const result = await translateSelection({ selection: 'Les machines ne peuvent pas remplacer un réalisateur.' }, { provider: fake })
    expect(result).toMatchObject({ kind: 'sentence', translationZh: '机器取代不了导演。', lemma: '', gender: '' })
  })

  it('rejects an answer without the needed field instead of showing an empty card', async () => {
    await expect(translateSelection({ selection: 'remplace' }, { provider: provider({ lemma: 'remplacer', partOfSpeech: '', gender: '', meaningZh: '', translationZh: '', noteZh: '' }) })).rejects.toThrow('没有给出译文')
    await expect(translateSelection({ selection: 'remplace' }, { provider: { complete: async () => ({ choices: [{ message: { content: 'oops' } }] }) } })).rejects.toThrow('不是有效 JSON')
  })
})
