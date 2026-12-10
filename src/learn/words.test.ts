import { describe, expect, it } from 'vitest'
import { cleanDefinition, mergeWord, normalizeLemma, parseCsv, parseFrhelperCsv, validateWordInput, validateWordRecord } from './words.mjs'
const at = '2026-10-23T10:00:00.000Z'
const csv = '#,单词,星标,音标,释义\r\n'

describe('word records and merging', () => {
  it('accepts optional structured sources, keeps legacy forms, and does not attach a new source to an old context', () => {
    const sourceRef = { kind: 'literature', id: 'invented', label: 'Une histoire', paragraph: 0 }
    const old = validateWordRecord({ lemma: 'mot', forms: [{ form: 'mot', source: 'Old', context: 'Old sentence', at }], id: 'w', createdAt: at, updatedAt: at })
    const incoming = validateWordInput({ lemma: 'mot', forms: [{ form: 'mot', source: 'Une histoire', context: 'Un mot.', sourceRef, at }] })
    expect(incoming.forms[0].sourceRef).toEqual(sourceRef)
    const merged = mergeWord(old, incoming, at)
    expect(merged.forms).toHaveLength(2)
    expect(merged.forms[0]).not.toHaveProperty('sourceRef')
    expect(mergeWord(merged, incoming, at).forms).toHaveLength(2)
    expect(() => validateWordInput({ lemma: 'mot', forms: [{ form: 'mot', at, sourceRef: { ...sourceRef, paragraph: -1 } }] })).toThrow()
  })
  it('normalizes case, decomposed accents, apostrophes and spaces, keeping accents distinct', () => {
    expect(normalizeLemma("  L'e\u0301TE\u0301  ")).toBe('l’été')
    expect(normalizeLemma(' ou ')).not.toBe(normalizeLemma('où'))
    const entry = validateWordRecord({ ...validateWordInput({ lemma: ' Étudier ', meaningZh: '我的解释', starred: false, forms: [{ form: 'étudié', context: 'Texte.', source: 'Livre', at }] }), id: 'w', createdAt: at, updatedAt: at })
    const imported = validateWordInput({ lemma: 'étudier', meaningZh: '导入解释', ipa: 'etydje', starred: true, forms: [{ form: 'ÉTUDIÉ', context: 'Texte.', source: 'Livre', at: '2026-10-24T00:00:00Z' }, { form: 'étudions', at }], frhelper: { definition: 'v.t. 学习' } })
    const merged = mergeWord(entry, imported, at)
    expect(merged).toMatchObject({ id: 'w', meaningZh: '我的解释', starred: false, ipa: 'etydje', frhelper: { definition: 'v.t. 学习' } })
    expect(merged.forms).toHaveLength(2)
    expect(merged.forms.find((f) => f.form === 'étudié')?.at).toBe(at)
  })
  it('bounds fields, strips analysis, accepts future grammatical labels by shape', () => {
    expect(validateWordInput({ lemma: '词条', gender: 'future', partOfSpeech: 'future' }).kind).toBe('zh')
    expect(validateWordInput({ lemma: 'tout de suite' }).kind).toBe('phrase')
    const entry = validateWordInput({ lemma: 'mot', forms: [{ form: 'mot', context: '', source: '', at, analysis: 'never saved' }] })
    expect(entry.forms[0]).not.toHaveProperty('analysis')
    for (const bad of [null, [], { lemma: '' }, { lemma: 'a'.repeat(201) }, { lemma: 'mot', meaningZh: null }, { lemma: 'mot', forms: null }, { lemma: 'mot', starred: 'yes' }, { lemma: 'mot', forms: [{}] }, { lemma: 'mot', frhelper: { definition: 'x'.repeat(4001) } }]) expect(() => validateWordInput(bad)).toThrow()
    expect(() => validateWordRecord({ ...entry, id: 'w', createdAt: 'invalid', updatedAt: at })).toThrow()
  })
})

describe('French helper CSV', () => {
  it('reads BOM, CRLF, quoted commas, escaped quotes and multiline fields', () => {
    expect(parseCsv('\uFEFFa,b\r\n"a,b","un ""mot""\nencore"\r\n')).toEqual([['a', 'b'], ['a,b', 'un "mot"\nencore']])
    expect(() => parseCsv('a,"b')).toThrow('闭合')
    expect(() => parseFrhelperCsv('a,b\n1,2')).toThrow('四列')
  })
  it('keeps the original word, a possible verb and reliable POS, without guessing a meaning', () => {
    const result = parseFrhelperCsv(csv + '1,portais,★,[pɔʁtɛ],"动词变位提示：portais可能是动词porter的变位形式 v.t. 1. 搬运,携带 2. 穿着 法 语 助 手 版 权 所 有 www . fr hel per . com"', at)
    expect(result.entries[0]).toMatchObject({ lemma: 'portais', partOfSpeech: '动词', gender: '', meaningZh: '', alsoVerbFormOf: 'porter', ipa: 'pɔʁtɛ', starred: true,
      forms: [{ form: 'portais', context: '', source: 'frhelper', at }] })
    expect(result.entries[0].frhelper?.definition).toContain('2. 穿着')
    expect(result.entries[0].frhelper?.definition).not.toMatch(/版权|fr hel/u)
  })
  it('handles nouns, other POS, Chinese entries, phrases, empty fields, invalid rows and limits', () => {
    const parsed = parseFrhelperCsv(csv + '1,lampe,,[lɑ̃p],n. f. 1. 灯 une lampe 灯具\n2,晴天,★,,好天气\n3,à côté,,,loc. adv. 旁边\n4,,,,\n5,trop,,,adv. 太\n6,abri,,,n. m. 遮蔽处\n7,broken\n', at)
    expect(parsed.skipped).toBe(2)
    expect(parsed.entries.map((w) => [w.kind, w.partOfSpeech, w.gender, w.meaningZh])).toEqual([
      ['word', '阴性名词', 'f', ''], ['zh', '', '', ''], ['phrase', '副词短语', '', ''], ['word', '副词', '', ''], ['word', '阳性名词', 'm', ''],
    ])
    expect(cleanDefinition('a www .fr dic. co m 版 权 所 有')).toBe('a')
    const long = parseFrhelperCsv(csv + `1,mot,,,n. m. ${'字'.repeat(5000)}`, at).entries[0]
    expect(long.meaningZh).toBe('')
    expect(long.frhelper?.definition).toHaveLength(4000)
  })
})
