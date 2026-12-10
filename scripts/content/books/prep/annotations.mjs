// This is a review queue, never an automatic handwriting exclusion rule.
const quantile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)]

export function handwritingCandidates(page, annotations = {}) {
  const body = page.lines.filter((line) => line.bbox.y > page.height * 0.06 && line.bbox.y < page.height * 0.9 && line.bbox.width > page.width * 0.18)
  const medianHeight = quantile(body.map((line) => line.bbox.height), 0.5)
  const printLeft = quantile(body.map((line) => line.bbox.x), 0.05)
  const printRight = quantile(body.map((line) => line.bbox.x + line.bbox.width), 0.95)
  const gutter = page.readingOrder?.gutter
  const left = body.filter((line) => line.bbox.x + line.bbox.width < gutter)
  const right = body.filter((line) => line.bbox.x > gutter)
  const gutterLeft = left.length ? quantile(left.map((line) => line.bbox.x + line.bbox.width), 0.9) : null
  const gutterRight = right.length ? quantile(right.map((line) => line.bbox.x), 0.1) : null
  const excluded = new Set((annotations.excludedLines ?? []).map((line) => line.id))
  const uncertain = new Set(annotations.uncertainLines ?? [])
  const candidates = []
  for (const line of page.lines) {
    const reasons = [], { x, y, width, height } = line.bbox
    const inBody = y > page.height * 0.04 && y < page.height * 0.92
    const heightRatio = medianHeight ? height / medianHeight : null
    if (line.confidence < 0.65) reasons.push('low-confidence')
    if (inBody && (x + width < printLeft - medianHeight || x > printRight + medianHeight || x + width < page.width * 0.06 || x > page.width * 0.94)) reasons.push('page-margin')
    if (inBody && gutterLeft !== null && gutterRight !== null && x >= gutterLeft && x + width <= gutterRight) reasons.push('column-gap')
    if (inBody && width < page.width * 0.22 && (heightRatio > 1.65 || heightRatio < 0.6)) reasons.push('unusual-line-height')
    if (Number.isFinite(line.angle) && Math.abs(line.angle) > 7) reasons.push('unusual-angle')
    if (line.handwritten) reasons.push('ocr-handwritten-flag')
    if (excluded.has(line.id)) reasons.push('existing-exclusion')
    if (uncertain.has(line.id)) reasons.push('existing-review-candidate')
    if (reasons.length) candidates.push({ role: page.role, pdfPage: page.pdfPage, lineId: line.id, bbox: line.bbox, confidence: line.confidence, heightRatio, angle: line.angle ?? null, reasons })
  }
  return { pdfPage: page.pdfPage, image: page.image, medianHeight: medianHeight ?? null, angleAvailable: page.lines.some((line) => Number.isFinite(line.angle)), candidates }
}
