// Shared word shapes and local CSV parsing. No dictionary content is bundled here.
import { sourceKey, sourceRef } from './sourceRef.mjs'
export class WordError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
export const normalizeLemma = (value) => String(value ?? '').normalize('NFC').toLocaleLowerCase('fr').replace(/['ʼ`´]/gu, '’').replace(/\s+/gu, ' ').trim()
export const wordKind = (lemma) => /\p{Script=Han}/u.test(lemma) ? 'zh' : /\s/u.test(lemma) ? 'phrase' : 'word'
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const string = (value, key, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new WordError(`${key}无效。`)
  return value.trim()
}
const date = (value, key) => {
  const result = string(value, key, 40, true)
  if (!Number.isFinite(Date.parse(result))) throw new WordError(`${key}无效。`)
  return result
}
export const IMPORT_FIELDS = ['lemma', 'kind', 'partOfSpeech', 'gender', 'meaningZh', 'alsoVerbFormOf']
export const EDITABLE_FIELDS = [...IMPORT_FIELDS, 'ipa', 'starred']
const FIELDS = { lemma: 200, partOfSpeech: 40, gender: 20, meaningZh: 500, ipa: 200 }
export function validateWordInput(payload, { partial = false } = {}) {
  if (!object(payload)) throw new WordError('词条无效。')
  const result = {}
  for (const [key, max] of Object.entries(FIELDS)) {
    if (partial && payload[key] === undefined) continue
    result[key] = string(payload[key] === undefined ? '' : payload[key], key, max, key === 'lemma')
  }
  if (result.lemma !== undefined) result.lemma = normalizeLemma(result.lemma)
  if (payload.kind !== undefined && !['word', 'phrase', 'zh'].includes(payload.kind)) throw new WordError('词条类型无效。')
  if (payload.kind !== undefined) result.kind = payload.kind
  else if (result.lemma !== undefined) result.kind = wordKind(result.lemma)
  if (payload.alsoVerbFormOf !== undefined) result.alsoVerbFormOf = payload.alsoVerbFormOf === null ? null : normalizeLemma(string(payload.alsoVerbFormOf, '可能的动词原形', 200, true))
  if (!partial || payload.starred !== undefined) {
    if (payload.starred !== undefined && typeof payload.starred !== 'boolean') throw new WordError('星标无效。')
    result.starred = payload.starred ?? false
  }
  if (!partial || payload.forms !== undefined) {
    const forms = payload.forms === undefined ? [] : payload.forms
    if (!Array.isArray(forms) || forms.length > 1000) throw new WordError('遇到过的形式无效。')
    result.forms = mergeForms([], forms.map((entry) => {
      if (!object(entry)) throw new WordError('遇到过的形式无效。')
      let ref
      try { if (entry.sourceRef !== undefined) ref = sourceRef(entry.sourceRef) } catch (error) { throw new WordError(error.message) }
      return { form: string(entry.form, '形式', 800, true), context: string(entry.context === undefined ? '' : entry.context, '出处句子', 1800),
        source: string(entry.source === undefined ? '' : entry.source, '来源', 300), at: date(entry.at, '遇到时间'), ...(ref ? { sourceRef: ref } : {}) }
    }))
  }
  if (payload.frhelper !== undefined) {
    if (!object(payload.frhelper)) throw new WordError('原释义无效。')
    result.frhelper = { definition: string(payload.frhelper.definition, '原释义', 4000) }
  }
  return result
}
export function validateWordRecord(payload) {
  const result = validateWordInput(payload)
  if (payload.editedFields !== undefined) {
    if (!Array.isArray(payload.editedFields) || payload.editedFields.some((field) => !EDITABLE_FIELDS.includes(field))) throw new WordError('手动修改记录无效。')
    result.editedFields = [...new Set(payload.editedFields)]
  }
  if (payload.frhelper?.imports !== undefined) {
    const imports = payload.frhelper.imports
    if (!Array.isArray(imports) || imports.length > 1000) throw new WordError('导入来源记录无效。')
    result.frhelper.imports = imports.map((entry) => {
      if (!object(entry) || !['ai', 'fallback'].includes(entry.quality) || !Array.isArray(entry.managedFields) || entry.managedFields.some((field) => !IMPORT_FIELDS.includes(field))) throw new WordError('导入来源记录无效。')
      const values = validateWordInput(entry.values)
      return { word: string(entry.word, '导入单词', 200, true), quality: entry.quality,
        ...(entry.definition === undefined ? {} : { definition: string(entry.definition, '导入原释义', 4000) }),
        ...(entry.ipa === undefined ? {} : { ipa: string(entry.ipa, '导入音标', 200) }),
        managedFields: [...new Set(entry.managedFields)], values: Object.fromEntries(IMPORT_FIELDS.map((field) => [field, values[field] ?? null])) }
    })
  }
  return { ...result, id: string(payload.id, '词条编号', 80, true), createdAt: date(payload.createdAt, '创建时间'), updatedAt: date(payload.updatedAt, '更新时间') }
}

export function mergeForms(existing, incoming) {
  // Legacy encounters retain their context. Structured encounters distinguish
  // sources; attaching a new source to an old, unrelated context would be false.
  const keyOf = (entry) => `${normalizeLemma(entry.form)}${entry.sourceRef ? `\u0000${sourceKey(entry.sourceRef)}` : ''}`
  const forms = new Map(existing.map((entry) => [keyOf(entry), entry]))
  for (const entry of incoming) {
    const key = keyOf(entry), previous = forms.get(key)
    if (!previous) forms.set(key, entry)
  }
  return [...forms.values()]
}
export function mergeWord(existing, incoming, at) {
  const merged = { ...existing, updatedAt: at, forms: mergeForms(existing.forms, incoming.forms) }
  for (const key of ['partOfSpeech', 'gender', 'meaningZh', 'ipa']) if (!existing[key] && !existing.editedFields?.includes(key)) merged[key] = incoming[key]
  if (!existing.frhelper?.definition && incoming.frhelper) merged.frhelper = incoming.frhelper
  // false can be an intentional user edit; importing must not re-star the entry.
  return validateWordRecord(merged)
}

export function cleanDefinition(value) {
  const spaced = (text) => [...text].map((c) => c.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('\\s*')
  return value.replace(new RegExp(['法语助手版权所有', '法语助手', 'www.frhelper.com', 'www.frdic.com', '版权所有'].map(spaced).join('|'), 'giu'), '').replace(/[ \t]+/gu, ' ').trim()
}

/** RFC 4180 fields, including BOM, quoted commas/newlines and doubled quotes. */
export function parseCsv(text) {
  if (typeof text !== 'string' || text.length > 20_000_000) throw new WordError('CSV 内容无效或超过 20 MB。')
  const rows = []
  let row = [], field = '', quoted = false, endedQuote = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') { quoted = false; endedQuote = true }
      else field += char
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field); field = ''; endedQuote = false
      if (char !== ',') { rows.push(row); row = []; if (char === '\r' && source[i + 1] === '\n') i++ }
    } else if (char === '"' && !field && !endedQuote) quoted = true
    else {
      if (endedQuote || char === '"') throw new WordError('CSV 引号格式无效。')
      field += char
    }
  }
  if (quoted) throw new WordError('CSV 引号没有闭合。')
  if (field || row.length || endedQuote) rows.push([...row, field])
  return rows
}

const POS = /^(?:n\.\s*(?:m\.\s*(?:f\.)?|f\.)?|v\.\s*(?:t\.|i\.|pr\.)?|adj\.|a\.|adv\.|prép\.|prep\.|conj\.|loc\.(?:\s*(?:adv\.|prép\.|adj\.))?|pron\.|interj\.)(?=\s|\d|[^\x00-\x7F]|$)/iu
export function frhelperHint(definition) {
  const hint = /^动词变位提示\s*[：:]\s*(.+?)\s*可能是动词\s*(.+?)\s*的变位形式[。.]?\s*/u.exec(definition)
  return { verb: hint ? normalizeLemma(hint[2]) : null, body: hint ? definition.slice(hint[0].length) : definition }
}

export function reliablePartOfSpeech(definition) {
  const { body } = frhelperHint(definition)
  const mark = POS.exec(body.trim())?.[0].replace(/\s+/gu, '') ?? ''
  const noun = /^n\./iu.test(mark)
  const gender = noun ? /m\./iu.test(mark) && /f\./iu.test(mark) ? 'm/f' : /f\./iu.test(mark) ? 'f' : /m\./iu.test(mark) ? 'm' : '' : ''
  const partOfSpeech = noun ? gender === 'm' ? '阳性名词' : gender === 'f' ? '阴性名词' : '名词'
    : /^v\./iu.test(mark) ? '动词' : /^(adj|a)\./iu.test(mark) ? '形容词' : /^adv\./iu.test(mark) ? '副词'
      : /^(prép|prep)\./iu.test(mark) ? '介词' : /^conj\./iu.test(mark) ? '连词' : /^pron\./iu.test(mark) ? '代词'
        : /^interj\./iu.test(mark) ? '感叹词' : /^loc\.adv\./iu.test(mark) ? '副词短语' : /^loc\.(prép|prep)\./iu.test(mark) ? '介词短语' : /^loc\./iu.test(mark) ? '短语' : ''
  return { partOfSpeech, gender }
}

/** Fallback never guesses a meaning or treats a possible conjugation as proof of a lemma. */
export function conservativeFrhelperEntry(row, at = new Date().toISOString()) {
  const { verb } = frhelperHint(row.definition)
  return validateWordInput({ lemma: row.word, kind: wordKind(row.word), ...reliablePartOfSpeech(row.definition), meaningZh: '',
    ipa: row.ipa, starred: row.starred, alsoVerbFormOf: verb,
    forms: [{ form: row.word, context: '', source: 'frhelper', at }], frhelper: { definition: row.definition } })
}

export function parseFrhelperCsv(csv, at = new Date().toISOString()) {
  const [header, ...lines] = parseCsv(csv)
  const columns = ['单词', '星标', '音标', '释义'].map((name) => header?.findIndex((cell) => cell.trim() === name) ?? -1)
  if (columns.includes(-1)) throw new WordError('CSV 需要包含单词、星标、音标、释义四列。')
  const rows = [], entries = []
  let skipped = 0
  for (const line of lines) {
    if (line.every((cell) => !cell.trim())) continue
    try {
      if (line.length !== header.length) throw new WordError('列数无效。')
      const [word, star, ipa, raw] = columns.map((index) => line[index].trim())
      const row = { word: string(word, '单词', 200, true), definition: cleanDefinition(raw).slice(0, 4000),
        ipa: string(ipa.replace(/^\[|\]$/gu, ''), '音标', 200), starred: star === '★' }
      entries.push(conservativeFrhelperEntry(row, at)); rows.push(row)
    } catch (error) { if (!(error instanceof WordError)) throw error; skipped++ }
  }
  return { rows, entries, skipped }
}
