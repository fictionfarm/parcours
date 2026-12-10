import { normalizeBlanks, splitItems } from './parsers.mjs'

const right = (b) => b.x + b.width
const cy = (l) => l.bbox.y + l.bbox.height / 2
const overlap = (a, b) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x))
const rowOrder = (a, b) => Math.abs(cy(a) - cy(b)) < Math.min(a.bbox.height, b.bbox.height) * 0.55
  ? a.bbox.x - b.bbox.x : cy(a) - cy(b)
const numberAtStart = (text) => /^\s*(\d{1,2})[.)]\s*/u.exec(text)
const boxOf = (parts) => ({ x: Math.min(...parts.map((p) => p.bbox.x)), y: Math.min(...parts.map((p) => p.bbox.y)),
  width: Math.max(...parts.map((p) => right(p.bbox))) - Math.min(...parts.map((p) => p.bbox.x)),
  height: Math.max(...parts.map((p) => p.bbox.y + p.bbox.height)) - Math.min(...parts.map((p) => p.bbox.y)) })
function insertMeasuredBlank(line, start, end, replacement, bbox) {
  const delta = replacement.length - (end - start), blankStart = start + replacement.indexOf('___')
  line.text = line.text.slice(0, start) + replacement + line.text.slice(end)
  line.tokens = [...line.tokens.filter((t) => t.end <= start),
    { start: blankStart, end: blankStart + 3, text: '___', bbox },
    ...line.tokens.filter((t) => t.start >= end).map((t) => ({ ...t, start: t.start + delta, end: t.end + delta }))]
}

/** Split a cross-column OCR observation only at measured token boundaries.
 * Without token boxes, keep the entire observation ambiguous. */
export function splitMeasuredLines(lines) {
  return lines.flatMap((line) => {
    const marks = [...line.text.matchAll(/(?:^|\s)(\d{1,2})[.)](?=\s|\p{L})/gu)]
    if (!line.tokens?.length || !marks.length) return [line]
    const starts = [...new Set([0, ...marks.map((m) => m.index + m[0].indexOf(m[1]))])].sort((a, b) => a - b)
    if (starts.length < 2) return [line]
    const pieces = starts.map((start, i) => {
      const end = starts[i + 1] ?? line.text.length
      const tokens = line.tokens.filter((t) => t.start >= start && t.end <= end)
      if (!tokens.length || line.tokens.some((t) => t.start < start && t.end > start)) return null
      const text = line.text.slice(start, end).trim()
      if (!text) return null
      return { ...line, id: `${line.id}:part-${i + 1}`, lineIds: line.lineIds ?? [line.id], text, bbox: boxOf(tokens), tokens: undefined }
    })
    return pieces.every(Boolean) ? pieces : [line]
  })
}

/** Cluster numbered anchors by their measured left edge, then assign all
 * fragments within a column to the preceding item in that column. */
export function splitColumnItems(input) {
  const lines = splitMeasuredLines(input), anchors = lines.filter((l) => numberAtStart(l.text))
  if (!anchors.length) return splitItems(lines)
  const heights = anchors.map((l) => l.bbox.height).sort((a, b) => a - b), height = heights[Math.floor(heights.length / 2)]
  const columns = []
  for (const line of anchors.toSorted((a, b) => a.bbox.x - b.bbox.x)) {
    const column = columns.at(-1)
    if (!column || line.bbox.x - column.x > height * 2) columns.push({ x: line.bbox.x, anchors: [line] })
    else column.anchors.push(line)
  }
  // An indented paragraph is not a new column. Require shared vertical space.
  if (columns.length > 1 && columns.some((c, i) => i && (
    c.x - columns[i - 1].x < height * 4
    || Math.min(...c.anchors.map(cy)) > Math.max(...columns[i - 1].anchors.map(cy)) + height
    || Math.min(...columns[i - 1].anchors.map(cy)) > Math.max(...c.anchors.map(cy)) + height))) return splitItems(lines)
  const unassigned = [], items = []
  for (const [index, column] of columns.entries()) {
    const nextX = columns[index + 1]?.x ?? Infinity
    const groups = column.anchors.toSorted(rowOrder).map((l) => ({ anchor: l, n: Number(numberAtStart(l.text)[1]), lines: [l] }))
    for (const line of lines.filter((l) => !anchors.includes(l) && l.bbox.x >= column.x - height && l.bbox.x < nextX - height)) {
      if (right(line.bbox) > nextX + height * 0.2) { unassigned.push(line); continue }
      const group = groups.findLast((g) => cy(g.anchor) <= cy(line) + Math.max(g.anchor.bbox.height, line.bbox.height) * 0.55)
      if (!group) unassigned.push(line)
      else group.lines.push(line)
    }
    for (const g of groups) {
      if (right(g.anchor.bbox) > nextX + height * 0.2) unassigned.push(g.anchor)
      const ordered = g.lines.toSorted(rowOrder)
      // A fragment preceding its numbered anchor cannot be silently relocated.
      if (ordered[0] !== g.anchor) unassigned.push(...ordered.slice(0, ordered.indexOf(g.anchor)))
      items.push({ n: g.n, column: index + 1, printedNumber: g.n,
        ...normalizeBlanks(ordered.map((l) => l === g.anchor ? l.text.replace(numberAtStart(l.text)[0], '') : l.text).join('\n')),
        layout: { lineIds: ordered.flatMap((l) => l.lineIds ?? [l.id]), bbox: boxOf(ordered), column: index + 1 } })
    }
  }
  const assigned = new Set(items.flatMap((i) => i.layout.lineIds))
  for (const line of lines) if (!(line.lineIds ?? [line.id]).some((id) => assigned.has(id))) unassigned.push(line)
  return { items, unassigned: [...new Set(unassigned)], columns: columns.length }
}

/** Map explicit numbers, never answer order alone. Repeated numbers require
 * independently measured answer columns with the same (column, number) keys.
 * Unique internal numbers keep the existing blind/grading contracts intact. */
export function columnAnswer(exercise, answer, answerLines = []) {
  const items = exercise.items, unique = new Set(items.map((i) => i.n)).size === items.length
  if (unique) {
    if (answer.split !== 'numbered' || answer.items.length !== items.length
      || new Set(answer.items.map((i) => i.n)).size !== answer.items.length) return null
    const mapped = items.map((i) => answer.items.find((a) => a.n === i.n))
    return mapped.every(Boolean) ? { exercise, answer: { ...answer, items: mapped } } : null
  }
  if (!items.every((i) => i.column) || new Set(items.map((i) => i.column)).size < 2) return null
  const parsed = splitColumnItems(answerLines)
  const key = (i) => `${i.column}:${i.n}`
  if (parsed.unassigned.length || parsed.columns < 2 || parsed.items.length !== items.length
    || new Set(items.map(key)).size !== items.length || new Set(parsed.items.map(key)).size !== items.length) return null
  const mapped = items.map((i) => parsed.items.find((a) => key(a) === key(i)))
  if (mapped.some((i) => !i?.text.trim())) return null
  return { exercise: { ...exercise, warnings: exercise.warnings.filter((w) => w !== 'duplicate-item-number'),
    items: items.map((i, index) => ({ ...i, n: index + 1 })) },
  answer: { ...answer, split: 'numbered', items: mapped.map((i, index) => ({ ...i, n: index + 1 })) } }
}

/** Resolve only measured blank boundaries; preserve undecidable overlaps.
 * Token boxes, when supplied, come from a hash-bound local Vision pass. */
export function recoverOverlaps(input) {
  const page = structuredClone(input), segments = page.blankDetection?.segments ?? []
  // The old insertion chose the nearest text, which can be the fragment to the
  // left even when OCR already saw '_' at the start of the right fragment.
  const edgeMatch = (line, segment) => {
    const b = line.bbox, s = segment.bbox
    return Math.abs(s.y - (b.y + b.height * 0.8)) < b.height * 0.5
      && (/^[_＿﹏]+/u.test(line.text.trim()) && s.x < b.x - b.height && Math.abs(right(s) - b.x) < b.height * 0.6
        || /[_＿﹏]+[.!?]?$/u.test(line.text.trim()) && right(s) > right(b) + b.height && Math.abs(s.x - right(b)) < b.height * 0.6)
  }
  const additions = segments.filter((s) => ['inserted', 'no-text-anchor'].includes(s.status))
  for (const segment of additions) {
    const matches = page.lines.filter((l) => edgeMatch(l, segment))
    if (matches.length === 1 && additions.filter((s) => edgeMatch(matches[0], s)).length === 1) {
      segment.status = 'recovered-position'; segment.recovery = 'existing-edge-blank'
      segment.lineIds = [...new Set([...segment.lineIds, matches[0].id])]
    }
  }
  for (const segment of segments.filter((s) => s.status === 'text-overlap')) {
    const lines = page.lines.filter((l) => segment.lineIds.includes(l.id))
    if (!lines.length) continue
    let resolved = false
    // A single OCR underscore at the measured outside edge already denotes this
    // line. Do not add a second blank, or accept a second stroke in the same box.
    if (lines.length === 1) {
      const line = lines[0], b = line.bbox, s = segment.bbox, text = line.text.trim()
      const associated = segments.filter((other) => ['text-overlap', 'already-recognized'].includes(other.status) && other.lineIds.includes(line.id))
      if (normalizeBlanks(text).blanks === 1 && associated.length === 1
        && (/^[_＿﹏]+/u.test(text) && s.x < b.x + b.height * 0.5
          || /[_＿﹏]+[.!?]?$/u.test(text) && right(s) > right(b) - b.height * 0.5)) resolved = true
    }
    if (!resolved && lines.length === 1) {
      const line = lines[0], s = segment.bbox, tokens = line.tokens
      if (tokens?.length) {
        const intersecting = tokens.filter((t) => overlap(t.bbox, s) > Math.min(s.width * 0.2, t.bbox.height * 0.5))
        if (intersecting.length && intersecting.every((t) => /^[_＿﹏.·…]+$/u.test(t.text))) {
          const start = Math.min(...intersecting.map((t) => t.start)), end = Math.max(...intersecting.map((t) => t.end))
          insertMeasuredBlank(line, start, end, '___', s)
          resolved = true
        } else if (!intersecting.length) {
          const before = tokens.filter((t) => right(t.bbox) <= s.x + t.bbox.height * 0.2).at(-1)
          const after = tokens.find((t) => t.bbox.x >= right(s) - t.bbox.height * 0.2)
          if (before && after && before.end <= after.start && !line.text.slice(before.end, after.start).trim()) {
            insertMeasuredBlank(line, before.end, after.start, ' ___ ', s)
            resolved = true
          }
        }
      }
    }
    if (!resolved) {
      // Small bounding-box overhang at an otherwise empty edge: keep all text,
      // add a standalone stroke in the real location, never inside a word.
      const s = segment.bbox
      const edgeOnly = lines.every((l) => {
        const b = l.bbox
        return overlap(b, s) < b.height * 0.6
          && (s.x < b.x && b.x - s.x > b.height * 2 || right(s) > right(b) && right(s) - right(b) > b.height * 2)
          && !/[_＿﹏]/u.test(l.text)
      })
      if (edgeOnly) {
        const height = Math.min(...lines.map((l) => l.bbox.height))
        page.lines.push({ id: segment.id, lineIds: [segment.id], text: '___', bbox: { ...s, y: s.y - height * 0.8, height } })
        resolved = true
      }
    }
    if (resolved) { segment.status = 'recovered-position'; segment.recovery = 'measured-blank-boundary' }
  }
  return page
}
