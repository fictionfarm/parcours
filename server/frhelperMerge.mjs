import { randomUUID } from 'node:crypto'
import { EDITABLE_FIELDS, IMPORT_FIELDS, mergeForms, normalizeLemma, validateWordRecord, wordKind, WordError } from '../src/learn/words.mjs'

const snapshot = (input) => Object.fromEntries(IMPORT_FIELDS.map((field) => [field, input[field] ?? null]))
const sameWord = (a, b) => normalizeLemma(a) === normalizeLemma(b)
const importedForm = (form, word) => form.source === 'frhelper' && sameWord(form.form, word)
const value = (entry, field) => entry[field] ?? (field === 'alsoVerbFormOf' ? null : '')

/** Historical parser, used ONLY to recognize old generated values, never to populate a new meaning. */
export function legacyFrhelperValues(word, definition) {
  const hint = /^动词变位提示\s*[：:]\s*(.+?)\s*可能是动词\s*(.+?)\s*的变位形式[。.]?\s*/u.exec(definition)
  const body = hint ? definition.slice(hint[0].length) : definition
  const mark = /^(?:n\.\s*(?:m\.\s*(?:f\.)?|f\.)?|v\.\s*(?:t\.|i\.|pr\.)?|adj\.|a\.|adv\.|prép\.|prep\.|conj\.|loc\.(?:\s*(?:adv\.|prép\.|adj\.))?|pron\.|interj\.)(?=\s|\d|[^\x00-\x7F]|$)/iu.exec(body)?.[0] ?? ''
  const lemma = normalizeLemma(hint?.[2] ?? word)
  return { lemma, kind: wordKind(lemma), partOfSpeech: mark.replace(/\s+/gu, ' ').trim(),
    gender: /^n\./iu.test(mark) ? /m\./iu.test(mark) && /f\./iu.test(mark) ? 'm/f' : /f\./iu.test(mark) ? 'f' : /m\./iu.test(mark) ? 'm' : '' : '',
    meaningZh: body.slice(mark.length).replace(/^\s*(?:\d+\s*[.、．)）:]\s*)?/u, '')
      .split(/\r?\n|\s+\d+[.、．)）:]\s*|\s+(?=[A-Za-zÀ-ÖØ-öø-ÿŒœ])/u)[0].trim().slice(0, 60), alsoVerbFormOf: null }
}

function provenance(record, word) {
  const imported = record.frhelper?.imports?.find((entry) => sameWord(entry.word, word))
  if (imported) return imported
  const first = record.forms[0]
  // The old importer kept the first definition and first encounter. Other rows
  // merged into it cannot be assumed to own the record's lexical fields.
  if (first?.source === 'frhelper' && sameWord(first.form, word) && record.frhelper?.definition) {
    return { word, values: legacyFrhelperValues(word, record.frhelper.definition), managedFields: IMPORT_FIELDS }
  }
  return { word, values: {}, managedFields: [] }
}

/** Returns a new array; a rejected row leaves every original record untouched. */
export function mergeFrhelperRow(entries, row, input, quality, at) {
  const source = entries.find((record) => record.frhelper?.imports?.some((entry) => sameWord(entry.word, row.word)))
    ?? entries.find((record) => record.forms.some((form) => importedForm(form, row.word)))
  const origin = source ? provenance(source, row.word) : null
  if (quality === 'fallback' && origin?.quality === 'ai') return { entries, added: false }
  const soleSource = source && source.forms.every((form) => importedForm(form, row.word))
    && (source.frhelper?.imports ?? []).every((entry) => sameWord(entry.word, row.word))
  const ownsLemma = Boolean(origin?.managedFields.includes('lemma') || soleSource)
  const protectedFields = new Set(source?.editedFields ?? [])
  if (origin) for (const field of origin.managedFields) {
    if (value(source, field) !== value(origin.values, field)) protectedFields.add(field)
  }
  if (soleSource && !origin.managedFields.length) {
    for (const field of ['partOfSpeech', 'gender', 'meaningZh']) if (source[field]) protectedFields.add(field)
  }
  if (source && !origin.quality && !origin.managedFields.length && source.forms[0]?.source !== 'frhelper') {
    // For old reading-first entries there is no evidence that even a blank
    // lexical field belongs to the importer: it may have been manually cleared.
    for (const field of IMPORT_FIELDS) protectedFields.add(field)
  }
  // Protect edits to the old entry when that original word owned it. An unrelated
  // form wrongly merged into a manually edited verb must still be split out.
  const desired = { ...input }
  if (ownsLemma) {
    if (source.ipa && source.ipa !== row.ipa) protectedFields.add('ipa')
    for (const field of IMPORT_FIELDS) if (protectedFields.has(field)) desired[field] = value(source, field)
    desired.starred = source.starred
    if (protectedFields.has('ipa')) desired.ipa = source.ipa
  }
  const target = entries.find((record) => record.lemma === desired.lemma)
  if (target && source && target.id !== source.id && ownsLemma) {
    for (const field of protectedFields) {
      if (EDITABLE_FIELDS.includes(field) && value(target, field) !== '' && value(target, field) !== null && value(target, field) !== value(desired, field)) {
        throw new WordError(`「${source.lemma}」与「${target.lemma}」的手动修改有冲突，已保留原记录，请先检查这两个词条。`, 409)
      }
    }
  }
  const next = [...entries]
  let reused = false
  if (source && source.id !== target?.id) {
    const remaining = structuredClone(source)
    remaining.forms = remaining.forms.filter((form) => !importedForm(form, row.word))
    if (remaining.frhelper?.imports) remaining.frhelper.imports = remaining.frhelper.imports.filter((entry) => !sameWord(entry.word, row.word))
    const index = next.findIndex((record) => record.id === source.id)
    if (!remaining.forms.length && !remaining.frhelper?.imports?.length) {
      next.splice(index, 1); reused = !target
    } else {
      if (ownsLemma) {
        const replacement = remaining.frhelper?.imports?.find((entry) => entry.values.lemma === remaining.lemma)
        for (const field of ['partOfSpeech', 'gender', 'meaningZh', 'alsoVerbFormOf']) {
          if (origin.managedFields.includes(field) && !protectedFields.has(field)) {
            remaining[field] = replacement?.values[field] ?? (field === 'alsoVerbFormOf' ? null : '')
            if (replacement) replacement.managedFields = [...new Set([...replacement.managedFields, field])]
          }
        }
        if (!protectedFields.has('kind')) remaining.kind = wordKind(remaining.lemma)
        if (!protectedFields.has('ipa') && remaining.ipa === row.ipa) remaining.ipa = replacement?.ipa ?? ''
        if (remaining.frhelper) remaining.frhelper.definition = replacement?.definition ?? ''
        const nextForm = remaining.forms.find((form) => form.source === 'frhelper')
        if (nextForm && !replacement && !remaining.frhelper?.imports?.some((entry) => sameWord(entry.word, nextForm.form))) {
          // These fields were just reset by us, not cleared by the learner.
          // Retain that provenance so the next row/batch can fill them safely.
          remaining.frhelper = { definition: remaining.frhelper?.definition ?? '', imports: [...(remaining.frhelper?.imports ?? []), {
            word: nextForm.form, quality: 'fallback', values: snapshot(remaining),
            managedFields: origin.managedFields.filter((field) => !protectedFields.has(field)),
          }] }
        }
      }
      remaining.editedFields = [...protectedFields]
      remaining.updatedAt = at
      next[index] = validateWordRecord(remaining)
    }
  }
  const record = target ? structuredClone(target) : {
    ...desired, id: reused ? source.id : randomUUID(), createdAt: reused ? source.createdAt : at, updatedAt: at,
    editedFields: ownsLemma ? [...protectedFields] : [],
  }
  const managedFields = new Set(target && source && target.id === source.id ? origin.managedFields : target ? [] : IMPORT_FIELDS)
  if (soleSource && target?.id === source.id && !protectedFields.has('lemma')) managedFields.add('lemma')
  if (target) {
    const edited = new Set(target.editedFields ?? [])
    if (target.id === source?.id) for (const field of protectedFields) edited.add(field)
    for (const field of IMPORT_FIELDS) {
      if (!edited.has(field) && (managedFields.has(field) || !value(target, field))) {
        record[field] = desired[field] ?? null
        managedFields.add(field)
      }
    }
    if (!record.ipa && !edited.has('ipa')) record.ipa = desired.ipa
    record.editedFields = [...edited]
  }
  record.forms = mergeForms(record.forms, input.forms)
  const imports = (record.frhelper?.imports ?? []).filter((entry) => !sameWord(entry.word, row.word))
  imports.push({ word: row.word, quality, values: snapshot(input), managedFields: [...managedFields], definition: row.definition, ipa: row.ipa })
  record.frhelper = { definition: !target || ownsLemma || !record.frhelper?.definition ? row.definition : record.frhelper.definition, imports }
  record.updatedAt = at
  const clean = validateWordRecord(record)
  const targetIndex = next.findIndex((entry) => entry.id === clean.id)
  if (targetIndex < 0) next.push(clean); else next[targetIndex] = clean
  return { entries: next, added: !target && !reused }
}
