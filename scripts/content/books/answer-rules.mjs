// Shared by import, sampling and offline rescoring. No IO or model calls.
export const ANSWER_RULES_VERSION = 2
export const ANSWER_STATUSES = ['agree', 'close-accent', 'disagree', 'unclear']
const ellipsis = /(?:\.{3,}|…+)/u

export function normalizeAnswer(text, { accents = true } = {}) {
  let s = String(text).normalize('NFC').toLocaleLowerCase('fr').replace(/[’‘ʼ`´]/gu, "'")
    .replace(/\s*'\s*/gu, "'").replace(/\s+/gu, ' ').trim()
    .replace(/^[-–—]\s*/u, '').replace(/\s*([,;:!?])/gu, '$1').replace(/[.!?]+$/u, '').trim()
  if (!accents) s = s.normalize('NFD').replace(/\p{M}/gu, '')
  return s
}

export function acceptableAnswers(text) {
  // Expand explicit parenthetical alternatives before splitting slash variants,
  // including OCR line breaks on either side of a slash or inside parentheses.
  const m = /\(\s*ou\s*:\s*([^()]+)\)/iu.exec(text)
  if (!m) return [...new Set(text.split(/\s+\/\s+/u).map((s) => s.trim()).filter(Boolean))]
  const prefix = text.slice(0, m.index).trim(), suffix = text.slice(m.index + m[0].length).trim()
  const original = `${prefix} ${suffix}`.trim()
  const others = acceptableAnswers(m[1]).map((alternative) => {
    const inline = !/[.!?]\s*$/u.test(prefix) && !/[.!?\s]/u.test(alternative)
    return inline ? `${prefix.replace(/\S+$/u, alternative)} ${suffix}`.trim() : `${alternative} ${suffix}`.trim()
  })
  return [...new Set([original, ...others].flatMap(acceptableAnswers))]
}

const words = (text) => normalizeAnswer(text).match(/\p{L}+(?:['-]\p{L}+)*/gu) ?? []
export function classifyAnswerType(exercise, answers = [], { version = ANSWER_RULES_VERSION } = {}) {
  const a = exercise.itemAlignment ?? exercise.question ?? exercise
  const instruction = a.instruction ?? exercise.instruction ?? ''
  const found = answers.filter((k) => k.page === exercise.page && k.number === exercise.number)
  const units = a.units?.length ? a.units : exercise.expected ?? []
  const keys = units.length ? [...new Set(units.map((u) => u.item))].map((item) => units.filter((u) => u.item === item).map((u) => u.answer).join(' '))
    : found.flatMap((k) => k.items?.map((i) => i.text) ?? [])
  const texts = keys.filter((s) => typeof s === 'string'), reasons = []
  const directive = normalizeAnswer(instruction, { accents: false })
  const alternatives = texts.some((s) => acceptableAnswers(s).length > 1)
  // Unsplit raw keys can establish an example marker, but their combined length
  // cannot establish the word count of an individual subquestion.
  const exampleKey = [...texts, ...found.map((k) => k.raw ?? '')].some((s) => /\b(?:exemples?|reponses? possibles?|suggestions?)\s*:/iu.test(normalizeAnswer(s, { accents: false })))
  if (exercise.kind === 'free' || /\b(?:librement|creez|imaginez)\b/u.test(directive)) reasons.push('free-instruction')
  if (exampleKey) reasons.push('example-answer-key')
  if (/\bselon le modele\b/u.test(directive) && alternatives) reasons.push('model-with-alternatives')
  if (/\b(?:que pouvez-vous repondre|plusieurs (?:solutions|reponses).*possibles)\b/u.test(directive) && alternatives) reasons.push('open-response-with-alternatives')
  if (version >= 2) for (const [reason, pattern] of [
    ['personal-opinion', /\bd'apres vous\b/u],
    ['hypothetical-possibilities', /\bpourrai(?:t|ent|\(en\)t)\b/u],
    ['interview', /\binterrogez\b/u],
    ['opposite-response', /\brepondez par le contraire\b/u],
    ['characteristics-response', /\bquelles caracteristiques\b/u],
    ['possible-equipment', /\bde quels?(?:\(s\))?\b.*\bauront-elles besoin\b/u],
  ]) if (pattern.test(directive)) reasons.push(reason)
  // Count the longest accepted answer, not the sum of several short alternatives.
  const longestAnswerWords = Math.max(0, ...texts.flatMap(acceptableAnswers).map((s) => words(s).length))
  if (longestAnswerWords > 12) reasons.push('answer-over-12-words')
  return { answerType: reasons.length ? 'open' : 'closed', answerTypeReasons: reasons, longestAnswerWords,
    ...(version >= 2 ? classifyImageNeed(exercise) : {}) }
}

export function classifyImageNeed(exercise) {
  const a = exercise.itemAlignment ?? exercise.question ?? exercise
  const directive = normalizeAnswer(a.instruction ?? exercise.instruction ?? '', { accents: false })
  const needsImageReasons = []
  // Conservative text-only batch: observation directives need page review, even
  // when OCR happens to have captured some labels or a table's contents.
  if (/\b(?:photos?|dessins?|images?|illustrations?|observez|regardez)\b/u.test(directive)) needsImageReasons.push('image-instruction')
  const needsImageItems = (a.items ?? []).filter((i) => !/\p{L}/u.test(String(i.text ?? '').replace(/^\s*\d+\s*[.)]?/u, ''))).map((i) => i.n)
  if (needsImageItems.length || !a.items?.length) needsImageReasons.push('item-without-text')
  return { needsImage: needsImageReasons.length > 0, needsImageReasons, needsImageItems }
}

export function isMultipleChoice(instruction = '') {
  const s = normalizeAnswer(instruction, { accents: false }).replace(/\(s\)/gu, 's')
  return /\bla ou les\b|\bune,? deux ou trois\b|\b(?:choisissez|cochez|selectionnez)\b.*\b(?:les (?:bonnes? reponses?|termes possibles)|(?:deux|trois|plusieurs) reponses)\b/u.test(s)
}

// Derive request formats from question text only; never inspect an answer key.
export function answerFormat(exercise, item = {}, unit = {}) {
  const a = exercise.itemAlignment ?? exercise.question ?? exercise
  const instruction = a.instruction ?? exercise.instruction ?? ''
  if (/vrai\s*(?:ou|\/)\s*faux/iu.test(instruction)) return 'true-false'
  if (exercise.kind === 'match' || (a.choices ?? []).some((c) => /^[a-z][.)]\s/iu.test(c.text ?? c))) return 'letters'
  if (isMultipleChoice(instruction)) return 'multiple-choice'
  if (exercise.kind === 'choose' || /\b(?:choisissez|cochez|soulignez)\b/iu.test(instruction)) return 'single-choice'
  if (unit.mode === 'blank' || exercise.kind === 'fill-blank' || /\b(?:completez|remplissez)\b/u.test(normalizeAnswer(instruction, { accents: false })) || /___/u.test(item.text ?? '')) return 'fill-blank'
  return 'sentence'
}

function letterSet(text) {
  const s = normalizeAnswer(text).replace(/\s*\bet\b\s*/gu, ',')
  return /^[a-z](?:\s*[,;/]\s*[a-z])*$/u.test(s) ? [...new Set(s.match(/[a-z]/gu))].sort().join(',') : null
}
function modelLetters(text) {
  const bare = letterSet(text)
  if (bare) return bare
  const listPrefix = /^([a-z](?:\s*[,;/]\s*[a-z])+)[.):]\s+/u.exec(normalizeAnswer(text))
  // Only labelled choices, never letters occurring inside prose (French a/y).
  const labels = [...text.split('\n').map((line) => normalizeAnswer(line)).join('\n').matchAll(/(?:^|[;\n/]|\.\s+|,\s*)\s*([a-z])\s*[.):]\s+/gu)].map((m) => m[1])
  if (listPrefix) labels.push(...letterSet(listPrefix[1]).split(','))
  return labels.length ? [...new Set(labels)].sort().join(',') : null
}
function anchoredMatch(expected, actual, accents) {
  if (!ellipsis.test(expected)) return false
  const parts = expected.split(ellipsis).map((s) => normalizeAnswer(s, { accents })).filter(Boolean)
  if (!parts.length) return false
  const value = normalizeAnswer(actual, { accents })
  let offset = 0
  for (const part of parts) {
    let at = value.indexOf(part, offset)
    while (at >= 0 && (/[\p{L}\p{N}]/u.test(value[at - 1] ?? '') || /[\p{L}\p{N}]/u.test(value[at + part.length] ?? ''))) at = value.indexOf(part, at + 1)
    if (at < 0) return false
    offset = at + part.length
  }
  return true
}

export function cleanAnswerKey(text) {
  return String(text).normalize('NFC').replace(/(\p{Ll})-\s+(?=\p{Ll})/gu, '$1')
    .replace(/^[\s.…]+|[\s.…]+$/gu, '').trim()
}
function optionalForms(text) {
  const m = /\((e|s|es|ne)\)/u.exec(text)
  if (!m) return [text]
  const rest = optionalForms(text.slice(m.index + m[0].length))
  return rest.flatMap((suffix) => [text.slice(0, m.index) + suffix, text.slice(0, m.index) + m[1] + suffix])
}
const tokens = (text, accents = true) => normalizeAnswer(text, { accents }).match(/\p{L}+(?:['-]\p{L}+)*|\p{N}+/gu) ?? []
const splitBlanks = (text) => text.split(/\s+[-–—]\s+|\s*(?:\.{3,}|…+)\s*|[,;]\s+/u).map((s) => s.trim()).filter(Boolean)
const stripArticle = (text) => text.replace(/^(?:de la |de l'|l'|(?:le|la|les|un|une|des|du) )/u, '')
function testsArticles(instruction) {
  const s = normalizeAnswer(instruction, { accents: false })
  return /\b(?:articles?|determinants?)\b/u.test(s)
    || /[«“"']\s*(?:le|la|les|un|une|des|du|l')(?=[\s»”"',/])/u.test(s)
    || /\b(?:le|la|les|un|une|des|du)\s*[,/]\s*(?:le|la|les|un|une|des|du)\b/u.test(s)
}
function contextMatch(expected, actual, itemText, accents) {
  if (!itemText) return false
  const a = tokens(expected, accents), b = tokens(actual, accents), context = new Set(tokens(itemText, accents))
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  if (!short.length || short.length === long.length) return false
  // Ordered whole-word subsequence; only THIS item's words may be skipped.
  const memo = new Map()
  const match = (i, j) => {
    if (j === long.length) return i === short.length
    const key = `${i}:${j}`
    if (!memo.has(key)) memo.set(key, (i < short.length && short[i] === long[j] && match(i + 1, j + 1)) || (context.has(long[j]) && match(i, j + 1)))
    return memo.get(key)
  }
  return match(0, 0)
}
function copiedAllOptions(expected, actual, { instruction, kind, itemText }) {
  if (!(kind === 'choose' || isMultipleChoice(instruction)) || !itemText) return false
  const prompt = tokens(itemText), answer = tokens(actual), key = tokens(expected)
  if (!prompt.length || prompt.length <= key.length) return false
  const counts = new Map()
  for (const word of answer) counts.set(word, (counts.get(word) ?? 0) + 1)
  return prompt.every((word) => { const n = counts.get(word) ?? 0; counts.set(word, n - 1); return n > 0 })
}
// Inline single choice: the other options sit right next to the chosen one. A prose
// answer may keep the context on one side, but keeping BOTH neighbours of the key
// means unselected options were copied back (e.g. « Pour Pâques mon mariage mon voyage »).
function echoesNeighbours(acceptable, actual, itemText) {
  const prompt = tokens(itemText), answer = tokens(actual)
  const find = (list, words) => list.findIndex((_, start) => words.every((word, j) => list[start + j] === word))
  return acceptable.some((option) => {
    const words = tokens(option), s = words.length ? find(prompt, words) : -1, k = words.length ? find(answer, words) : -1
    if (s < 0 || k < 0 || answer.length <= words.length) return false
    const before = prompt[s - 1], after = prompt[s + words.length]
    return Boolean(before && after) && answer.slice(0, k).includes(before) && answer.slice(k + words.length).includes(after)
  })
}
function singleMatch(expected, actual, options, accents) {
  const a = normalizeAnswer(expected, { accents }), b = normalizeAnswer(actual, { accents })
  if (a === b) return true
  const strippedA = stripArticle(a), strippedB = stripArticle(b)
  if (strippedA && strippedA === strippedB) return !testsArticles(options.instruction)
  return contextMatch(expected, actual, options.itemText, accents)
    || (!testsArticles(options.instruction) && (strippedA !== a || strippedB !== b)
      && contextMatch(strippedA, strippedB, options.itemText, accents))
}
function orderedMatch(expected, actual, options, accents) {
  const a = splitBlanks(expected), b = splitBlanks(actual)
  if (a.length > 1 && b.length > 1) return a.length === b.length && a.every((part, i) => singleMatch(part, b[i], options, accents))
  return singleMatch(expected, actual, options, accents)
}
function allChoicesMatch(expected, actual, options, accents) {
  const required = expected.split(/\s*\/\s*/u).flatMap(splitBlanks).map(cleanAnswerKey).filter(Boolean)
  const chosen = actual.split(/\s*\/\s*/u).flatMap(splitBlanks).map((s) => s.trim()).filter(Boolean)
  if (required.length === 1 && !actual.includes('/')) return optionalForms(required[0]).some((form) => singleMatch(form, actual, options, accents))
  if (chosen.length > 1) {
    if (chosen.length !== required.length) return false
    const match = (i, remaining) => i === required.length || remaining.some((value, j) =>
      optionalForms(required[i]).some((form) => singleMatch(form, value, options, accents)) && match(i + 1, remaining.filter((_, k) => k !== j)))
    return match(0, chosen)
  }
  if (required.length === 1) return optionalForms(required[0]).some((form) => singleMatch(form, actual, options, accents))
  // Legacy prose can contain several selected options. Consume each option once;
  // missing options cannot be supplied by the prompt or by another alternative.
  const consume = (i, remaining) => {
    if (i === required.length) return remaining.every((word) => tokens(options.itemText, accents).includes(word))
    return optionalForms(required[i]).some((form) => {
      const wanted = tokens(form, accents)
      return wanted.length && remaining.some((_, start) => wanted.every((word, j) => remaining[start + j] === word)
        && consume(i + 1, [...remaining.slice(0, start), ...remaining.slice(start + wanted.length)]))
    })
  }
  return consume(0, tokens(actual, accents))
}

export function compareAnswer(expected, actual, { instruction = '', kind = '', itemText = '' } = {}) {
  const options = { instruction, kind, itemText }, multiple = isMultipleChoice(instruction)
  const cleaned = cleanAnswerKey(expected)
  const acceptable = multiple ? [cleaned] : acceptableAnswers(cleaned).flatMap(optionalForms)
  if (typeof actual !== 'string' || !actual.trim() || !acceptable.length || acceptable.every((s) => !/[\p{L}\p{N}]/u.test(s))) return { status: 'unclear', acceptable }
  if (copiedAllOptions(cleaned, actual, options)) return { status: 'unclear', acceptable, reason: 'copied-all-options' }
  // A multiple-choice key with one option behaves like a single choice here.
  const singleKey = !multiple || cleaned.split(/\s*\/\s*/u).flatMap(splitBlanks).filter(Boolean).length === 1
  if (singleKey && (kind === 'choose' || multiple || /\b(?:choisissez|cochez|soulignez)\b/iu.test(instruction)) && echoesNeighbours(acceptable, actual, itemText)) {
    return { status: 'unclear', acceptable, reason: 'choice-echoes-options' }
  }
  // A matching/multiple-choice letter list must retain every letter; spaced
  // slash alternatives in a single-choice task still mean either answer.
  if (['choose', 'match'].includes(kind) || !kind) {
    const letters = (multiple || kind === 'match' ? [cleaned] : acceptable).map(letterSet).filter(Boolean), model = modelLetters(actual)
    if (letters.length && model) return { status: letters.includes(model) ? 'agree' : 'disagree', acceptable, method: 'choice-letters' }
  }
  if (/vrai\s*(?:ou|\/)\s*faux/iu.test(instruction)) {
    const truth = (s) => ({ f: 'faux', v: 'vrai' })[normalizeAnswer(s)] ?? normalizeAnswer(s)
    if (acceptable.some((a) => truth(a) === truth(actual))) return { status: 'agree', acceptable, method: 'true-false-label' }
  }
  const matches = (accents) => multiple ? allChoicesMatch(cleaned, actual, options, accents)
    : acceptable.some((a) => orderedMatch(a, actual, options, accents))
      // Retain the v1 fragment-only helper for callers without an item snapshot.
      // Real batch/rescore always supplies the item's own text for anchoring.
      || (!itemText && !(splitBlanks(cleaned).length > 1 && splitBlanks(actual).length > 1 && splitBlanks(cleaned).length !== splitBlanks(actual).length)
        && acceptableAnswers(expected).some((a) => anchoredMatch(a, actual, accents)))
  if (matches(true)) return { status: 'agree', acceptable }
  if (matches(false)) return { status: 'close-accent', acceptable }
  return { status: 'disagree', acceptable }
}

// A multi-blank item is a single candidate; a wrong blank only excludes that item.
export function aggregateStatus(entries) {
  return ['disagree', 'unclear', 'close-accent'].find((s) => entries.some((e) => e.status === s)) ?? (entries.length ? 'agree' : 'unclear')
}
export function groupItems(comparisons, question, answerType, needsImage = false) {
  return [...new Set(comparisons.map((c) => c.item))].map((item) => {
    const units = comparisons.filter((c) => c.item === item), status = aggregateStatus(units)
    return { id: String(item), item, text: question.items?.find((i) => i.n === item)?.text ?? '', status,
      needsImage, candidate: answerType === 'closed' && !needsImage && status === 'agree', comparisons: units }
  })
}
export function resultSummary(results) {
  const count = (items) => ({ total: items.length, ...Object.fromEntries(ANSWER_STATUSES.map((s) => [s, items.filter((i) => i.status === s).length])) })
  const items = results.flatMap((r) => (r.items ?? []).map((i) => ({ ...i, answerType: r.answerType, needsImage: r.needsImage === true })))
  const closedItems = count(items.filter((i) => i.answerType === 'closed' && !i.needsImage))
  return { exercises: { ...count(results), closed: results.filter((r) => r.answerType === 'closed').length, open: results.filter((r) => r.answerType === 'open').length, needsImage: results.filter((r) => r.needsImage).length },
    items: count(items), needsImageItems: count(items.filter((i) => i.needsImage)), closedItems: { ...closedItems, agreeRate: closedItems.total ? closedItems.agree / closedItems.total : null },
    candidates: items.filter((i) => i.candidate).length }
}
