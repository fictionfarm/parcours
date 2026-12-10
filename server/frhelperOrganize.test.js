// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { organizeFrhelperBatch, validateOrganizedEntry, FRHELPER_SCHEMA, FRHELPER_SYSTEM } from './frhelperOrganize.mjs'
import { createReadingConnection } from './readingProvider.mjs'

vi.mock('./readingProvider.mjs', async (original) => ({ ...await original(), createReadingConnection: vi.fn() }))
const examples = JSON.parse(readFileSync(new URL('../tests/fixtures/frhelper-review2.json', import.meta.url), 'utf8'))
const response = (items) => ({ choices: [{ message: { content: JSON.stringify({ items }) } }] })
afterEach(() => vi.resetAllMocks())

describe('DeepSeek word organization', () => {
  it('uses flash with thinking disabled, sends only word and 300 cleaned characters, and normalizes the five examples', async () => {
    const complete = vi.fn().mockResolvedValue(response(examples.map((example) => example.result)))
    vi.mocked(createReadingConnection).mockResolvedValue({ complete })
    const rows = examples.map(({ row }) => ({ ...row, definition: `${row.definition} 法 语 助 手 版 权 所 有 www .fr hel per.com ${'字'.repeat(500)}` }))
    const signal = new AbortController().signal
    const organized = await organizeFrhelperBatch(rows, { signal, at: '2026-10-23T00:00:00Z' })
    expect(createReadingConnection).toHaveBeenCalledWith(signal, { thinking: 'disabled', maxTokens: 8000 })
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ model: 'deepseek-flash', messages: [
      { role: 'system', content: FRHELPER_SYSTEM }, { role: 'user', content: expect.any(String) },
    ] }), signal, FRHELPER_SCHEMA)
    const sent = JSON.parse(complete.mock.calls[0][0].messages[1].content)
    for (const row of sent) {
      expect(Object.keys(row)).toEqual(['word', 'definition'])
      expect([...row.definition]).toHaveLength(300)
      expect(row.definition).not.toMatch(/版\s*权|fr hel/u)
    }
    organized.forEach((entry, index) => {
      const { word, ...expected } = examples[index].result
      expect(entry).toMatchObject(expected)
      expect(entry.forms[0]).toMatchObject({ form: word, source: 'frhelper' })
      expect(entry.ipa).toBe(examples[index].row.ipa)
      expect(entry.starred).toBe(examples[index].row.starred)
    })
  })
  it('returns null for malformed or misaligned entries, without discarding valid neighbors', async () => {
    const items = examples.map((example) => ({ ...example.result }))
    items[1].meaningZh = null
    items[2].partOfSpeech = 'adj.'
    items[3].word = 'another word'
    items[4].lemma = ''
    const entries = await organizeFrhelperBatch(examples.map((example) => example.row), { provider: { complete: async () => response(items) } })
    expect(entries[0].lemma).toBe('cours')
    expect(entries.slice(1)).toEqual([null, null, null, null])
  })
  it.each([
    { word: 'panneaux', definition: 'n. m. 路边指示方向的牌子（自编测试）', lemma: 'panneau', partOfSpeech: '阳性名词', gender: 'm', meaningZh: '路牌' },
    { word: 'civile', definition: 'adj. 与公民生活有关的（自编测试）', lemma: 'civil', partOfSpeech: '形容词', gender: '', meaningZh: '公民的' },
    { word: 'conference', definition: 'n. f. 围绕一个主题举办的报告会（自编测试）', lemma: 'conférence', partOfSpeech: '阴性名词', gender: 'f', meaningZh: '报告会' },
    { word: 'sais', definition: '动词变位提示：sais可能是动词savoir的变位形式（自编测试）', lemma: 'savoir', partOfSpeech: '动词', gender: '', meaningZh: '', alsoVerbFormOf: 'savoir' },
    { word: "d'ailleurs", definition: 'loc. adv. 用来补充一个理由（自编测试）', lemma: 'd’ailleurs', kind: 'phrase', partOfSpeech: '副词短语', gender: '', meaningZh: '此外' },
    { word: 'celle-là', definition: 'pron. 指代远处的那个对象（自编测试）', lemma: 'celle-là', kind: 'phrase', partOfSpeech: '指示代词', gender: 'f', meaningZh: '那个' },
  ])('accepts $word and preserves its original form', ({ word, definition, ...fields }) => {
    const row = { word, definition, ipa: '', starred: false }
    const value = { word, kind: 'word', alsoVerbFormOf: null, ...fields }
    const entry = validateOrganizedEntry(value, row, '2026-10-23T00:00:00Z')
    expect(entry).toMatchObject({ kind: 'word', lemma: fields.lemma, partOfSpeech: fields.partOfSpeech,
      gender: word === 'celle-là' ? '' : fields.gender, meaningZh: fields.meaningZh, alsoVerbFormOf: value.alsoVerbFormOf })
    expect(entry.forms).toEqual([{ form: word, context: '', source: 'frhelper', at: '2026-10-23T00:00:00Z' }])
    expect(entry.frhelper.definition).toBe(definition)
  })
  it.each(['', '   '])('accepts an empty meaning for a valid independent adjective (%j)', (meaningZh) => {
    const { row, result } = examples[1]
    expect(validateOrganizedEntry({ ...result, meaningZh }, row)).toMatchObject({ lemma: 'étudié', partOfSpeech: '形容词', meaningZh: '' })
  })
  it('keeps the first two senses when the model returns more', () => {
    const { row, result } = examples[1]
    expect(validateOrganizedEntry({ ...result, meaningZh: '深思熟虑的； 做作的；考究的' }, row)).toMatchObject({ meaningZh: '深思熟虑的；做作的' })
  })
  it('still rejects a completely empty result for réai', () => {
    const row = { word: 'réai', definition: '无法识别的拼写（自编测试）', ipa: '', starred: false }
    expect(validateOrganizedEntry({ word: row.word, kind: 'word', lemma: '', partOfSpeech: '', gender: '', meaningZh: '', alsoVerbFormOf: null }, row)).toBeNull()
  })
  it('derives Chinese kind and its checks from the original word, ignoring the model kind', () => {
    const { row, result } = examples[4]
    expect(validateOrganizedEntry({ ...result, kind: 'phrase' }, row)).toMatchObject({ kind: 'zh', lemma: 'études de licence', meaningZh: '本科' })
    for (const fields of [{ meaningZh: '' }, { meaningZh: '学位' }, { lemma: '本科' }]) {
      expect(validateOrganizedEntry({ ...result, kind: 'word', ...fields }, row)).toBeNull()
    }
    const phrase = examples[3]
    expect(validateOrganizedEntry({ ...phrase.result, kind: 'zh' }, phrase.row)).toMatchObject({ kind: 'phrase', lemma: 'tandis que' })
  })
  it('clears inapplicable gender while retaining noun gender validation', () => {
    const adjective = examples[1], noun = examples[0]
    expect(validateOrganizedEntry({ ...adjective.result, gender: 'unknown' }, adjective.row)).toMatchObject({ lemma: 'étudié', gender: '' })
    expect(validateOrganizedEntry({ ...noun.result, gender: 'unknown' }, noun.row)).toBeNull()
  })
  it('rejects the reviewed artifacts and a noun incorrectly changed into its possible verb', async () => {
    const items = examples.map(({ result }, index) => index === 0
      ? { ...result, lemma: 'courir', partOfSpeech: '动词', gender: '' }
      : { ...result, meaningZh: ['', 'étudié,', 'bondissant,', 'conj.', 'běn'][index] })
    const entries = await organizeFrhelperBatch(examples.map((entry) => entry.row), { provider: { complete: async () => response(items) } })
    expect(entries).toEqual([null, null, null, null, null])
  })
  it('rejects non-JSON and wrong-sized responses, and propagates cancellation', async () => {
    const rows = [examples[0].row]
    await expect(organizeFrhelperBatch(rows, { provider: { complete: async () => ({}) } })).rejects.toThrow('JSON')
    await expect(organizeFrhelperBatch(rows, { provider: { complete: async () => response([]) } })).rejects.toThrow('数量')
    const controller = new AbortController()
    controller.abort()
    const complete = vi.fn()
    await expect(organizeFrhelperBatch(rows, { signal: controller.signal, provider: { complete } })).rejects.toMatchObject({ name: 'AbortError' })
    expect(complete).not.toHaveBeenCalled()
  })
})
