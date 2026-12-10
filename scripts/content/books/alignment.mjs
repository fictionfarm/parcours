import { normalizeBlanks } from './parsers.mjs'

export const ALIGNMENT_VERSION = 1
export const ITEM_STATUSES = ['items-aligned', 'items-partial']
const ambiguous = ['duplicate-exercise-key', 'duplicate-item-number', 'unassigned-body-lines', 'cross-column-line', 'circle-instruction-unresolved']

export function ellipsisAnswers(raw) {
  if (!/(?:\.{3,}|…)/u.test(raw) || /\(\s*ou\b/iu.test(raw)) return null
  const parts = raw.replace(/^\s*\.\s+(?=\p{L})/u, '').split(/\s*(?:\.{3,}|…+)\s*/u).map((s) => s.trim()).filter(Boolean)
  return parts.length > 1 && parts.every((s) => /\p{L}|\p{N}/u.test(s)) ? parts : null
}

function completedFirst(item, kind) {
  if (!item || item.n !== 1 || normalizeBlanks(item.text).blanks || /(?:…|\.{3,})/u.test(item.text) || !/\p{L}/u.test(item.text)) return false
  if (item.role === 'printed-example' || item.handwritten === true) return true
  // A question alone is not an answered example. Transformations contain their
  // source text too: require an explicit arrow or a sentence ending.
  return exerciseFilledText(item.text, kind) || /[?]\s*[-–—:]?\s*\p{L}[^?]+[.!]?$/u.test(item.text) || /[→=]\s*\p{L}/u.test(item.text)
    || !/[?]/u.test(item.text) && /[.!]\s*$/u.test(item.text) && ['fill-blank', 'transform', 'other'].includes(kind)
}
function exerciseFilledText(text, kind) { return kind === 'fill-blank' && !/[?:]\s*$/u.test(text) && !text.includes('?') }

/** Additive alignment: legacy items/pairing remain untouched. */
export function alignExercise(exercise, answers, { page = null } = {}) {
  const reasons = [], units = [], examples = structuredClone(exercise.examples ?? (exercise.example ? [exercise.example] : []))
  const items = structuredClone(exercise.items).map((i) => ({ ...i, ...normalizeBlanks(i.text) }))
  const found = answers.filter((a) => a.page === exercise.page && a.number === exercise.number)
  const answer = found.length === 1 ? found[0] : null
  const result = { version: ALIGNMENT_VERSION, status: 'items-partial', reasons, answerId: answer?.id ?? null, items, examples, units,
    instruction: exercise.instruction, context: exercise.context ?? [], choices: exercise.choices ?? [],
    chapter: exercise.chapter?.number ? exercise.chapter : answer?.chapter ?? exercise.chapter,
    sourceRef: exercise.sourceRef, accuracy: exercise.accuracy, gradingEligible: false }
  if (exercise.kind === 'free') reasons.push('free-expression')
  if (!found.length) reasons.push('answer-key-missing')
  if (found.length > 1) reasons.push('duplicate-answer-key')
  if (ambiguous.some((w) => exercise.warnings?.includes(w))) reasons.push('exercise-structure-ambiguous')
  // Undo the old heuristic when the key explicitly includes item 1. That first
  // line may simply have lost its graphic blank in OCR.
  for (const example of [...examples]) if (example.evidence === 'completed-first-item' && answer?.items.some((a) => a.n === example.n)) {
    examples.splice(examples.indexOf(example), 1); items.unshift({ ...example, ...normalizeBlanks(example.text) })
  }
  const numbered = answer?.split === 'numbered' || answer?.items.length && answer.items.every((i) => i.numbering !== 'sequence')
  const completedModel = items[0]?.n === 1 && /\p{L}/u.test(items[0].text) && !items[0].blanks && items.length > 1 && items.slice(1).every((i) => !/\p{L}/u.test(i.text))
  if (numbered && answer.items[0]?.n === 2 && items[0]?.n === 1 && (completedFirst(items[0], exercise.kind) || completedModel)) {
    examples.push({ ...items.shift(), role: 'example', evidence: 'answer-starts-at-2-and-completed-first', review: 'pending-image-check' })
  }
  for (const example of examples) {
    if (example.review === 'pending-image-check' && example.evidence !== 'answer-starts-at-2-and-completed-first') {
      if (!(numbered && answer.items[0]?.n === 2 && example.n === 1 && completedFirst(example, exercise.kind))) reasons.push('example-unconfirmed')
      else { example.role = 'example'; example.evidence = 'answer-starts-at-2-and-completed-first' }
    }
  }
  if (!items.length) reasons.push('exercise-items-unresolved')
  if (items.some((i) => !i.text.trim()) || !exercise.instruction.trim()) reasons.push('exercise-text-missing')
  if (new Set(items.map((i) => i.n)).size !== items.length) reasons.push('duplicate-item-number')
  const ids = new Set(items.flatMap((i) => i.layout?.lineIds ?? []))
  if (!['choose', 'match', 'free'].includes(exercise.kind) && page?.blankDetection?.segments.some((s) => s.status === 'text-overlap' && s.lineIds.some((id) => ids.has(id)))) reasons.push('underline-position-ambiguous')
  const blankCount = items.reduce((n, i) => n + i.blanks, 0)
  if (exercise.kind === 'fill-blank' && items.some((i) => !i.blanks)) reasons.push('blanks-not-recognized')
  if (answer) {
    const parts = !numbered ? ellipsisAnswers(answer.raw) : null
    if (parts && blankCount) {
      if (parts.length !== blankCount) reasons.push('different-blank-counts')
      else {
        let offset = 0
        for (const item of items) for (let blank = 1; blank <= item.blanks; blank++) units.push({ id: `${item.n}:b${blank}`, item: item.n, blank, answer: parts[offset++], mode: 'blank' })
      }
    } else if (answer.items.length && answer.items.length === items.length) {
      if (numbered && items.some((i, n) => i.n !== answer.items[n].n || i.numbering === 'unnumbered')) reasons.push('different-item-numbers')
      else for (const [i, item] of items.entries()) units.push({ id: String(item.n), item: item.n, answer: answer.items[i].text, mode: 'item' })
    } else if (!answer.items.length) reasons.push('answer-items-unsplit')
    else reasons.push('different-item-counts')
  }
  if (units.some((u) => !u.answer.trim())) reasons.push('answer-text-missing')
  result.reasons = [...new Set(reasons)]
  result.counts = { items: items.length, blanks: blankCount, answers: units.length, examples: examples.length }
  if (!result.reasons.length && units.length) result.status = 'items-aligned'
  return result
}

export function alignmentSummary(exercises) {
  return { exercises: exercises.length, answerFound: exercises.filter((e) => e.kind !== 'free' && e.pairing.answerIds.length > 0).length,
    ...Object.fromEntries(ITEM_STATUSES.map((s) => [s, exercises.filter((e) => e.itemAlignment?.status === s).length])) }
}

export function alignmentSource(original, enhanced) {
  return ['choose', 'match', 'free'].includes(original.kind) ? original : enhanced.find((e) => e.id === original.id) ?? original
}
