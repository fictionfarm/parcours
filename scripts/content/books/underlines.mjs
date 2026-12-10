import { createCanvas, loadImage } from '@napi-rs/canvas'

export const UNDERLINE_VERSION = 1
const right = (b) => b.x + b.width
const bottom = (b) => b.y + b.height
const overlap = (a, b) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x))

/** Thin, locally darker horizontal runs. No OCR or answer-derived geometry. */
export function detectUnderlines({ width, height, data }, { lineHeight = 24 } = {}) {
  const grey = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) grey[i] = Math.round((data[4 * i] + data[4 * i + 1] + data[4 * i + 2]) / 3)
  const distance = Math.max(3, Math.round(lineHeight * 0.2)), minWidth = Math.max(18, lineHeight * 1.7), runs = []
  for (let y = distance; y < height - distance; y++) {
    let start = -1, last = -1
    const flush = () => { if (last - start + 1 >= minWidth) runs.push({ x: start, y, width: last - start + 1, height: 1 }); start = -1; last = -1 }
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x, value = grey[i]
      const dark = value < 195 && Math.min(grey[i - distance * width], grey[i + distance * width]) - value > 24
      if (dark) { if (start < 0) start = x; last = x }
      else if (start >= 0 && x - last > 2) flush()
    }
    if (start >= 0) flush()
  }
  const groups = []
  for (const run of runs) {
    const group = groups.findLast((b) => run.y - bottom(b) <= 2 && run.y >= b.y && overlap(b, run) >= Math.min(b.width, run.width) * 0.6)
    if (!group) groups.push({ ...run })
    else { const x = Math.min(group.x, run.x), end = Math.max(right(group), right(run)); group.height = run.y - group.y + 1; group.x = x; group.width = end - x }
  }
  const thin = groups.filter((b) => b.height <= Math.max(4, lineHeight * 0.3) && b.width / b.height >= 9).sort((a, b) => b.width - a.width)
  const accepted = []
  for (const b of thin) {
    if (accepted.some((a) => Math.abs(a.y - b.y) <= lineHeight * 0.2 && overlap(a, b) >= b.width * 0.85)) continue
    // A long rule meeting a vertical edge is a frame/table border, not a blank.
    const verticalEdge = b.width > lineHeight * 8 && [b.x, right(b) - 1].some((edge) => {
      for (let x = Math.max(0, edge - 2); x <= Math.min(width - 1, edge + 2); x++) {
        let up = 0, down = 0
        for (let d = 1; d < lineHeight; d++) {
          if (b.y - d >= 0 && grey[(b.y - d) * width + x] < 195) up++
          if (bottom(b) + d < height && grey[(bottom(b) + d) * width + x] < 195) down++
        }
        if (Math.max(up, down) > lineHeight * 0.8) return true
      }
      return false
    })
    if (!verticalEdge) accepted.push(b)
  }
  return accepted.sort((a, b) => a.y - b.y || a.x - b.x)
}

/** Insert only next to a known OCR fragment or into an already recognized blank.
 * An underline overlapping ordinary OCR text has no reliable character offset.
 * Retain it for review instead of estimating that offset from character counts. */
export function insertUnderlines(page, segments) {
  const lines = structuredClone(page.lines), records = []
  const before = new Map(), after = new Map()
  for (const [i, bbox] of segments.entries()) {
    const id = `${page.role}:${page.pdfPage}:underline-${i + 1}`
    const candidates = lines.filter((l) => bbox.y >= l.bbox.y + l.bbox.height * 0.45 && bbox.y <= bottom(l.bbox) + l.bbox.height * 0.25)
    const intersecting = candidates.filter((l) => overlap(l.bbox, bbox) > Math.min(bbox.width * 0.25, l.bbox.height * 0.6))
    const recognized = intersecting.find((l) => /[_＿﹏]{2,}/u.test(l.text))
    if (recognized) { records.push({ id, bbox, status: 'already-recognized', lineIds: [recognized.id] }); continue }
    if (intersecting.length) { records.push({ id, bbox, status: 'text-overlap', lineIds: intersecting.map((l) => l.id) }); continue }
    const near = candidates.map((l) => ({ line: l, side: right(l.bbox) <= bbox.x ? 'after' : 'before',
      gap: right(l.bbox) <= bbox.x ? bbox.x - right(l.bbox) : l.bbox.x - right(bbox),
      dy: Math.abs(bbox.y - (l.bbox.y + l.bbox.height * 0.85)) }))
      .filter((c) => c.gap >= -2 && c.gap <= c.line.bbox.height * 5)
      .sort((a, b) => a.gap + a.dy - b.gap - b.dy)
    const best = near[0]
    if (!best) { records.push({ id, bbox, status: 'no-text-anchor', lineIds: [] }); continue }
    const map = best.side === 'after' ? after : before
    map.set(best.line.id, [...(map.get(best.line.id) ?? []), { id, bbox }])
    records.push({ id, bbox, status: 'inserted', lineIds: [best.line.id], side: best.side })
  }
  for (const line of lines) {
    const recognized = records.filter((r) => r.status === 'already-recognized' && r.lineIds.includes(line.id))
    const ocrBlanks = (line.text.replace(/[_＿﹏]+(?:[ \t]*[_＿﹏]+)*/gu, '___').match(/___/gu) ?? []).length
    // A line-level OCR box cannot locate an additional missing blank merely
    // because another blank in the same box was already recognized.
    if (recognized.length > ocrBlanks) for (const record of recognized) record.status = 'text-overlap'
    const head = (before.get(line.id) ?? []).sort((a, b) => a.bbox.x - b.bbox.x), tail = (after.get(line.id) ?? []).sort((a, b) => a.bbox.x - b.bbox.x)
    if (!head.length && !tail.length) continue
    // NBSP keeps two distinct image blanks apart from an OCR-spaced underline.
    line.text = [...head.map(() => '___'), line.text, ...tail.map(() => '___')].join('\u00a0')
    line.underlineIds = [...head, ...tail].map((r) => r.id)
    // Preserve the OCR box for column and item assignment; geometry is in records.
  }
  return { version: UNDERLINE_VERSION, pngHash: page.pngHash, segments: records, lines }
}

export async function pageUnderlines(image, page) {
  const input = await loadImage(image)
  if (input.width !== page.width || input.height !== page.height) throw new Error('下划线检测页图尺寸不符')
  const canvas = createCanvas(input.width, input.height), ctx = canvas.getContext('2d')
  ctx.drawImage(input, 0, 0)
  const heights = page.lines.map((l) => l.bbox.height).sort((a, b) => a - b)
  const segments = detectUnderlines(ctx.getImageData(0, 0, input.width, input.height), { lineHeight: heights[Math.floor(heights.length / 2)] ?? 24 })
  return insertUnderlines(page, segments)
}
