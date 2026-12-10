// Ratios are in the original text's em, independent of screenshot DPR.
export const LAYOUT_POLICY = { inlineGap: 0.8, wideGap: 2.5, baselineTolerance: 0.3, verticalGap: 1.4, overlap: 0.8, horizontalAlignment: 2.2 }
const size = (l) => l.fontSize ?? l.bbox.height
const right = (l) => l.bbox.x + l.bbox.width
const bottom = (l) => l.bbox.y + l.bbox.height
const byY = (a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x
const union = (lines) => {
  const x = Math.min(...lines.map((l) => l.bbox.x)), y = Math.min(...lines.map((l) => l.bbox.y))
  return { x, y, width: Math.max(...lines.map(right)) - x, height: Math.max(...lines.map(bottom)) - y }
}

export function deduplicateLines(lines) {
  const unique = [], removed = []
  for (const line of lines) {
    const prior = unique.find((l) => {
      if (l.text.trim() !== line.text.trim()) return false
      const intersection = Math.max(0, Math.min(right(l), right(line)) - Math.max(l.bbox.x, line.bbox.x)) * Math.max(0, Math.min(bottom(l), bottom(line)) - Math.max(l.bbox.y, line.bbox.y))
      return intersection / Math.max(l.bbox.width * l.bbox.height, line.bbox.width * line.bbox.height, 0.001) > LAYOUT_POLICY.overlap
    })
    if (prior) removed.push({ id: line.id, kept: prior.id, text: line.text, bbox: line.bbox })
    else unique.push(line)
  }
  return { lines: unique, removed }
}

export function joinFragments(fragments, { table = false } = {}) {
  if (fragments.length === 1) return fragments[0]
  const sorted = [...fragments].sort((a, b) => a.bbox.x - b.bbox.x)
  let text = sorted[0].text
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i], gap = b.bbox.x - right(a)
    const space = a.trailingSpace || b.leadingSpace || gap >= Math.min(size(a), size(b)) * 0.25
    text += (table ? '\t' : space && !/\s$/u.test(text) && !/^\s/u.test(b.text) ? ' ' : '') + b.text
  }
  return { ...sorted[0], text, bbox: union(sorted), fontSize: Math.max(...sorted.map(size)), ...(table ? { table: true } : {}), fragments: sorted.flatMap((l) => l.fragments ?? [l]).map(({ id, sourceId, text, bbox, fontSize }) => ({ id, sourceId, text, bbox, fontSize })) }
}

/** Split the page into local row runs before connecting vertically overlapping
 * runs into blocks. A broad heading cannot bridge two side-by-side paragraphs. */
export function layoutBlocks(raw, pageWidth, { tableRuling } = {}) {
  const { lines, removed } = deduplicateLines(raw), bands = []
  for (const line of [...lines].sort(byY)) {
    const band = bands.findLast((b) => Math.abs(b[0].bbox.y - line.bbox.y) < Math.max(size(b[0]), size(line)) * LAYOUT_POLICY.baselineTolerance)
    if (band) band.push(line); else bands.push([line])
  }
  const sourceGapRatios = bands.flatMap((band) => {
    const sorted = [...band].sort((a, b) => a.bbox.x - b.bbox.x)
    return sorted.slice(1).map((l, i) => (l.bbox.x - right(sorted[i])) / Math.max(size(l), size(sorted[i])))
  })
  const rows = bands.flatMap((band) => {
    const runs = []
    for (const line of band.sort((a, b) => a.bbox.x - b.bbox.x)) {
      const last = runs.at(-1), previous = last?.at(-1)
      const gap = previous ? line.bbox.x - right(previous) : Infinity
      if (previous && gap <= Math.min(size(line), size(previous)) * LAYOUT_POLICY.inlineGap && gap > -Math.min(size(line), size(previous)) * 0.25 && !line.table && !previous.table) last.push(line)
      else runs.push([line])
    }
    return runs.map((run) => joinFragments(run))
  })
  // A table needs explicit cells/ruling or at least three stable short-cell
  // columns across multiple rows. Two text columns / photo captions stay blocks.
  const tableBands = []
  for (const row of rows) {
    const band = tableBands.findLast((b) => Math.abs(b[0].bbox.y - row.bbox.y) < Math.max(size(b[0]), size(row)) * 0.3)
    if (band) band.push(row); else tableBands.push([row])
  }
  const tables = new Set()
  for (const band of tableBands) {
    if (band.length < 2) continue
    if (band.every((l) => l.table)) { tables.add(band); continue }
    if (band.some((l) => l.text.split(/\s+/u).length > 4)) continue
    const neighbor = tableBands.find((other) => other !== band && other.length === band.length && Math.abs(other[0].bbox.y - band[0].bbox.y) < size(band[0]) * 4 && other.every((l, i) => Math.abs(l.bbox.x - band[i].bbox.x) < size(l) * 0.5 && l.text.split(/\s+/u).length <= 4))
    if (neighbor && (band.length >= 3 || tableRuling?.(band, neighbor))) { tables.add(band); tables.add(neighbor) }
  }
  const tableRows = new Set([...tables].flat())
  const orderedRows = [...rows.filter((r) => !tableRows.has(r)), ...[...tables].map((b) => joinFragments(b, { table: true }))].sort(byY)
  const blocks = []
  for (const row of orderedRows) {
    const label = blocks.findLast((b) => b.lines.length === 1 && /^\d+[.]$/u.test(b.lines[0].text) && b.lines[0].sourceId && b.lines[0].sourceId === row.sourceId && Math.abs(b.lines[0].bbox.y - row.bbox.y) < 1)
    if (label) { label.lines.push(row); label.bbox = union(label.lines); continue }
    const candidates = row.table ? [] : blocks.filter((block) => {
      const last = block.lines.at(-1), gap = row.bbox.y - bottom(last), em = Math.min(size(row), size(last))
      const overlap = Math.min(right(row), right(last)) - Math.max(row.bbox.x, last.bbox.x)
      return !last.table && gap >= -em * 0.25 && gap < em * LAYOUT_POLICY.verticalGap && overlap > Math.min(row.bbox.width, last.bbox.width) * 0.25 && (Math.abs(row.bbox.x - last.bbox.x) < em * LAYOUT_POLICY.horizontalAlignment || Math.abs(right(row) - right(last)) < em * LAYOUT_POLICY.horizontalAlignment) && Math.max(row.bbox.width, last.bbox.width) < Math.min(row.bbox.width, last.bbox.width) * 6 && Math.max(size(row), size(last)) < em * 1.6
    }).sort((a, b) => Math.abs(row.bbox.x - a.lines.at(-1).bbox.x) - Math.abs(row.bbox.x - b.lines.at(-1).bbox.x) || bottom(b) - bottom(a))
    if (candidates.length) { candidates[0].lines.push(row); candidates[0].bbox = union(candidates[0].lines) }
    else blocks.push({ lines: [row], bbox: { ...row.bbox } })
  }
  // Recursive whitespace cuts: full-width headings split horizontal bands;
  // inside a band, clear gutters take precedence (column first).
  function order(items) {
    if (items.length < 2) return items
    for (const axis of ['x', 'y']) {
      const extent = axis === 'x' ? 'width' : 'height', sorted = [...items].sort((a, b) => a.bbox[axis] - b.bbox[axis])
      let edge = sorted[0].bbox[axis] + sorted[0].bbox[extent]
      const cuts = []
      for (let i = 1; i < sorted.length; i++) {
        const gap = sorted[i].bbox[axis] - edge
        if (gap > (axis === 'x' ? pageWidth * 0.008 : 0.5)) cuts.push({ index: i, gap })
        edge = Math.max(edge, sorted[i].bbox[axis] + sorted[i].bbox[extent])
      }
      const cut = cuts.sort((a, b) => b.gap - a.gap)[0]
      if (cut) return [...order(sorted.slice(0, cut.index)), ...order(sorted.slice(cut.index))]
    }
    return [...items].sort((a, b) => a.bbox.x - b.bbox.x || a.bbox.y - b.bbox.y)
  }
  const sorted = order(blocks)
  return { lines: sorted.flatMap((b, i) => b.lines.sort(byY).map((l) => ({ ...l, block: `block-${i + 1}`, column: i }))), blocks: sorted.map((b, i) => ({ id: `block-${i + 1}`, bbox: b.bbox, lineIds: b.lines.map((l) => l.id) })), duplicates: removed, sourceGapRatios }
}
