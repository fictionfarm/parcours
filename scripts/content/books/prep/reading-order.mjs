// Coordinates are pixels from the top left. OCR IDs and source arrays stay intact.
export function orderPageLines(page) {
  const { width, height } = page
  const body = page.lines.filter((l) => l.bbox.y > height * 0.04 && l.bbox.y < height * 0.95 && l.bbox.width >= width * 0.14)
  let best = null
  for (let step = 35; step <= 65; step++) {
    const gutter = width * step / 100, tolerance = width * 0.008
    const left = body.filter((l) => l.bbox.x + l.bbox.width <= gutter + tolerance)
    const right = body.filter((l) => l.bbox.x >= gutter - tolerance)
    if (left.length < 3 || right.length < 3 || (left.length + right.length) / body.length < 0.65) continue
    const overlap = Math.min(...[left, right].map((ls) => Math.max(...ls.map((l) => l.bbox.y + l.bbox.height)))) - Math.max(...[left, right].map((ls) => Math.min(...ls.map((l) => l.bbox.y))))
    if (overlap < height * 0.12) continue
    const score = left.length + right.length - Math.abs(step - 50) * 0.02
    if (!best || score > best.score) best = { gutter, score }
  }
  if (!best) return { ...page, readingOrder: { columns: 1 }, lines: page.lines.map((l) => ({ ...l, column: 'single', segment: 0 })) }
  const column = (l) => l.bbox.x + l.bbox.width <= best.gutter + width * 0.008 ? 'left' : l.bbox.x >= best.gutter - width * 0.008 ? 'right' : 'span'
  const vertical = (a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x
  // Vision may emit a spanning table row as several separate cells. Keep their
  // IDs, but use the aligned row as one boundary; never synthesize source text.
  const rows = []
  for (const l of [...page.lines].sort(vertical)) {
    const center = l.bbox.y + l.bbox.height / 2
    const row = rows.findLast((r) => Math.abs(r.center - center) <= Math.min(r.height, l.bbox.height) * 0.6 && r.lines.every((other) => other.bbox.x + other.bbox.width <= l.bbox.x || l.bbox.x + l.bbox.width <= other.bbox.x))
    if (row) { row.lines.push(l); row.center = row.lines.reduce((n, v) => n + v.bbox.y + v.bbox.height / 2, 0) / row.lines.length; row.height = Math.min(row.height, l.bbox.height) }
    else rows.push({ lines: [l], center, height: l.bbox.height })
  }
  const tableRow = (r) => {
    const left = r.lines.filter((l) => l.bbox.x + l.bbox.width <= best.gutter), right = r.lines.filter((l) => l.bbox.x >= best.gutter)
    const gap = left.length && right.length ? Math.min(...right.map((l) => l.bbox.x)) - Math.max(...left.map((l) => l.bbox.x + l.bbox.width)) : Infinity
    // Multiple narrow cells and a small central gap distinguish a table header
    // from two unrelated prose columns with marginal notes on the same baseline.
    return r.lines.length >= 5 && right.length >= 2 && left.length >= 2 && gap < width * 0.08
      && r.lines.every((l) => l.bbox.width < width * 0.22)
      && Math.min(...r.lines.map((l) => l.bbox.x)) < width * 0.3
      && Math.max(...r.lines.map((l) => l.bbox.x + l.bbox.width)) > width * 0.75
  }
  const spans = rows.filter((r) => r.lines.some((l) => column(l) === 'span') || tableRow(r)).sort((a, b) => a.center - b.center)
  const spanIds = new Set(spans.flatMap((r) => r.lines.map((l) => l.id)))
  const remaining = page.lines.filter((l) => !spanIds.has(l.id)), ordered = [], used = new Set()
  let segment = 0
  for (const span of [...spans, null]) {
    const limit = span?.center ?? Infinity
    const batch = remaining.filter((l) => !used.has(l.id) && l.bbox.y + l.bbox.height / 2 < limit)
    for (const side of ['left', 'right']) for (const l of batch.filter((l) => column(l) === side).sort(vertical)) {
      ordered.push({ ...l, column: side, segment }); used.add(l.id)
    }
    if (span) ordered.push(...[...span.lines].sort((a, b) => a.bbox.x - b.bbox.x).map((l) => ({ ...l, column: 'span', segment })))
    segment++
  }
  return { ...page, lines: ordered, readingOrder: { columns: 2, gutter: best.gutter, spans: spans.flatMap((r) => r.lines.map((l) => l.id)), spanRows: spans.map((r) => r.lines.map((l) => l.id)) } }
}
