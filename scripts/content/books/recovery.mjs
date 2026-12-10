import { alignExercise, alignmentSource } from './alignment.mjs'
import { normalizeBlanks, splitAnswerItems, splitExercises, structuralLines } from './parsers.mjs'
import { splitColumnItems, columnAnswer, recoverOverlaps } from './layout-recovery.mjs'

export const RECOVERY_VERSION = 2
const numbered = (answer) => answer?.split === 'numbered'
const sameNumbers = (items, answers) => items.length > 0 && items.length === answers.length
  && items.every((item, i) => item.n === answers[i].n && item.numbering !== 'unnumbered')

/** Reuse detected strokes as independent layout fragments. Attaching a stroke
 * before the next OCR observation hid its leading item number in version 1.
 * No pixels, OCR, answers or guessed character offsets are used here. */
export function recoverPageLayout(page) {
  const lines = structuredClone(page.lines)
  for (const segment of page.blankDetection?.segments ?? []) {
    if (!['inserted', 'no-text-anchor'].includes(segment.status)) continue
    const nearby = page.lines.filter((l) => Math.abs(l.bbox.y + l.bbox.height * 0.8 - segment.bbox.y) < l.bbox.height * 1.8)
    if (!nearby.length) continue
    // Single '_' is also an OCR blank. The old detector only recognized runs of
    // two, occasionally duplicating a stroke at the right edge of such a line.
    if (nearby.some((l) => /[_＿﹏]\s*$/u.test(l.text)
      && Math.abs(l.bbox.y + l.bbox.height * 0.7 - segment.bbox.y) < l.bbox.height * 0.5
      && Math.abs(l.bbox.x + l.bbox.width - segment.bbox.x) < l.bbox.height)) continue
    const heights = nearby.map((l) => l.bbox.height).sort((a, b) => a - b)
    const height = heights[Math.floor(heights.length / 2)]
    lines.push({ id: segment.id, lineIds: [segment.id], text: '___',
      bbox: { ...segment.bbox, y: segment.bbox.y - height * 0.8, height } })
  }
  return { ...page, lines }
}

export function recoverAnswer(answer) {
  if (!answer) return answer
  // A colon is accepted only within a complete increasing numbered sequence.
  const raw = answer.raw.replace(/(^|[\s–—-])(\d{1,2}):(?=\s*\p{L})/gu, '$1$2.')
    .replace(/(\bn[°º]\s*\d{1,2})\./giu, '$1\u2024')
  const parsed = splitAnswerItems(raw)
  if (raw !== answer.raw && parsed.split === 'numbered' && parsed.items.length > answer.items.length
    && parsed.items.every((item, i) => !i || item.n === parsed.items[i - 1].n + 1)) {
    return { ...answer, ...parsed, items: parsed.items.map((i) => ({ ...i, text: i.text.replace(/\u2024/gu, '.') })),
      raw: answer.raw, recovery: 'answer-number-punctuation' }
  }
  return answer
}

/** Explicit complete numbering permits unnumbered preamble to remain context;
 * it need not be claimed as a verified printed example. Numbered examples still
 * require a visible completed response and absence from the numbered key. */
export function recoverExamples(exercise, answer) {
  const next = structuredClone(exercise), examples = next.examples ?? []
  if (!examples.length || !numbered(answer) || !sameNumbers(next.items, answer.items)) return next
  next.examples = examples.filter((example) => {
    if (example.evidence === 'leading-model' && example.n == null && !normalizeBlanks(example.text).blanks) {
      next.context = [{ text: example.text, lineIds: example.layout?.lineIds ?? [] }, ...(next.context ?? [])]
      return false
    }
    if (example.evidence === 'completed-first-item' && example.n === 1 && answer.items[0]?.n === 2
      && !normalizeBlanks(example.text).blanks
      && (/[?]\s*(?:\.{2,}|…)?\s*[-–—]\s*\p{L}/u.test(example.text)
        || /[?][^\n]*\n\s*[-–—]\s*\p{L}/u.test(example.text))) {
      example.evidence = 'answer-starts-at-2-and-completed-first'
      example.role = 'example'
    }
    return true
  })
  delete next.example
  return next
}

export function recoverCommaKey(exercise, answer) {
  const items = exercise.items, count = items.reduce((n, i) => n + normalizeBlanks(i.text).blanks, 0)
  if (exercise.kind !== 'fill-blank' || numbered(answer) || items.length !== 1 || count < 2
    || /tableau|colonne|crois[eé]s|arbre/iu.test(exercise.instruction)) return answer
  const parts = answer.raw.trim().replace(/[.]$/u, '').split(/\s*,\s*/u)
  if (parts.length !== count || parts.some((p) => !/\p{L}/u.test(p) || /[\d:;.!?…]/u.test(p)
    || p.trim().split(/\s+/u).length > 5)) return answer
  return { ...answer, raw: parts.join(' … '), items: [], split: 'raw', recovery: 'comma-ordered-blanks' }
}

function recoverBookV1(exercises, answers, pages, chapters, { book, title }) {
  const enhanced = splitExercises(pages.map((p) => ({ ...p, lines: p.blankDetection?.lines ?? p.lines })), { book, title, chapters }).exercises
  const layout = splitExercises(pages.map(recoverPageLayout), { book, title, chapters }).exercises
  const keys = answers.map(recoverAnswer)
  return exercises.map((original) => {
    // Preserve old request/expected snapshots byte for byte, including metadata.
    if (original.itemAlignment.status === 'items-aligned') return structuredClone(original)
    const page = pages.find((p) => p.pdfPage === original.pdfPage)
    const answer = keys.filter((a) => a.page === original.page && a.number === original.number)
    if (answer.length !== 1) return structuredClone(original)
    const source = alignmentSource(original, enhanced)
    const candidates = [source]
    if (!['choose', 'match', 'free'].includes(original.kind)) {
      const alternative = layout.find((e) => e.id === original.id)
      if (alternative) candidates.push(alternative)
    }
    for (const [i, candidate] of candidates.entries()) {
      const prepared = recoverExamples(candidate, answer[0])
      const key = recoverCommaKey(prepared, answer[0])
      const aligned = alignExercise(prepared, keys.map((a) => a === answer[0] ? key : a), { page })
      if (aligned.status !== 'items-aligned') continue
      const methods = []
      if (i) methods.push('cached-blank-layout')
      if (JSON.stringify([prepared.examples ?? [], prepared.context ?? []]) !== JSON.stringify([candidate.examples ?? [], candidate.context ?? []])) methods.push('numbered-example-context')
      if (key.recovery) methods.push(key.recovery)
      return { ...structuredClone(original), itemAlignment: aligned,
        alignmentRecovery: { version: 1, methods, previousReasons: original.itemAlignment.reasons } }
    }
    return structuredClone(original)
  })
}

export function recoverBook(exercises, answers, pages, chapters, { book, title, version = RECOVERY_VERSION, answerPages = [] }) {
  const previous = recoverBookV1(exercises, answers, pages, chapters, { book, title })
  if (version === 1) return previous
  if (version !== RECOVERY_VERSION) throw new Error('不支持的离线对齐版本')
  const measuredPages = pages.map((p) => recoverPageLayout(recoverOverlaps(p)))
  const layout = splitExercises(measuredPages, { book, title, chapters, itemSplitter: splitColumnItems }).exercises
  const allAnswerLines = answerPages.flatMap((p) => structuralLines(p, { answers: true }))
  return previous.map((original) => {
    // First/second/third snapshots, including version-1 recovery, are immutable.
    if (original.itemAlignment.status === 'items-aligned') return original
    const found = answers.filter((a) => a.page === original.page && a.number === original.number)
    const candidate = layout.find((e) => e.id === original.id)
    if (found.length !== 1 || !candidate) return original
    const answer = recoverAnswer(found[0]), ids = new Set(answer.layout?.lineIds ?? [])
    const answerLines = allAnswerLines.filter((l) => l.lineIds.some((id) => ids.has(id)))
      .map((l) => l.circleId ? { ...l, text: l.markerRest } : l)
    const mapped = columnAnswer(candidate, answer, answerLines)
    const prepared = recoverExamples(mapped?.exercise ?? candidate, mapped?.answer ?? answer)
    const key = recoverCommaKey(prepared, mapped?.answer ?? answer)
    const page = measuredPages.find((p) => p.pdfPage === original.pdfPage)
    const aligned = alignExercise(prepared, [key], { page })
    if (aligned.status !== 'items-aligned') return original
    const lineIds = new Set(aligned.items.flatMap((i) => i.layout?.lineIds ?? []))
    const methods = ['coordinate-column-order']
    if (mapped && candidate.items.some((i, n) => i.n !== mapped.exercise.items[n].n)) methods.push('column-qualified-numbers')
    if (page.blankDetection?.segments.some((s) => s.status === 'recovered-position' && s.lineIds.some((id) => lineIds.has(id)))) methods.push('measured-overlap-boundary')
    return { ...original, itemAlignment: aligned, alignmentRecovery: { version: RECOVERY_VERSION, methods, previousReasons: original.itemAlignment.reasons } }
  })
}
