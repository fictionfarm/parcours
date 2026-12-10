import { createCanvas, loadImage } from '@napi-rs/canvas'

export const CIRCLE_VERSION = 3
const middle = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
export const circleOrder = (a, b) => Math.abs(a.bbox.y - b.bbox.y) < Math.min(a.bbox.height, b.bbox.height) * 0.6 ? a.bbox.x - b.bbox.x : a.bbox.y - b.bbox.y

/** Connected dark components; filled ellipses with a light centre, not text or rules. */
export function detectCircles({ data, width, height }, { lineHeight = height * 0.016, role = 'questions' } = {}) {
  const grey = new Uint8Array(width * height)
  for (let i = 0; i < grey.length; i++) grey[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) * data[i * 4 + 3] / 255 + 255 - data[i * 4 + 3]
  const queue = new Int32Array(grey.length), found = []
  // Several levels tolerate grey scans and darker photographed answer pages.
  for (const threshold of [65, 95, 125, 155, 185]) {
    const mask = Uint8Array.from(grey, (v) => v < threshold ? 1 : 0)
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start]) continue
      let head = 0, tail = 1, left = width, top = height, right = 0, bottom = 0
      queue[0] = start; mask[start] = 0
      while (head < tail) {
        const at = queue[head++], x = at % width, y = Math.floor(at / width)
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
        for (const next of [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) {
          if (next >= 0 && next < mask.length && mask[next]) { mask[next] = 0; queue[tail++] = next }
        }
      }
      const w = right - left + 1, h = bottom - top + 1, ratio = w / h, fill = tail / (w * h)
      if (h < lineHeight * 0.55 || h > lineHeight * 1.9 || ratio < 0.8 || ratio > 2.8 || fill < 0.08 || fill > 0.87 || fill > 0.4 && fill < 0.48) continue
      const style = fill >= 0.48 ? 'filled' : 'outline'
      if (top < height * 0.025 || bottom > height * 0.94 || left < width * 0.025) continue
      if (role === 'answers' ? left > width * 0.32 : left > width * 0.22 && (left < width * 0.43 || left > width * 0.63)) continue
      // The bounding-box corners must be mostly empty (reject square labels),
      // and the inner third must contain light ink (reject plain bullets).
      let corner = 0, cornerN = 0, inner = 0, innerN = 0, ring = 0, ringN = 0
      const levels = []
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        levels.push(grey[y * width + x])
        const nx = (x - left + 0.5) / w, ny = (y - top + 0.5) / h, dark = grey[y * width + x] < threshold
        if ((nx < 0.2 || nx > 0.8) && (ny < 0.2 || ny > 0.8)) { corner += dark; cornerN++ }
        if (nx > 0.32 && nx < 0.68 && ny > 0.23 && ny < 0.77) { inner += !dark; innerN++ }
        const radius = (nx * 2 - 1) ** 2 + (ny * 2 - 1) ** 2
        if (radius > 0.7 && radius < 1.05) { ring += dark; ringN++ }
      }
      levels.sort((a, b) => a - b)
      if (levels[Math.floor(levels.length * 0.9)] - levels[Math.floor(levels.length * 0.1)] < 25) continue
      if (corner / cornerN > 0.38 || inner / innerN < (style === 'filled' ? 0.08 : 0.35) || inner / innerN > 0.9 || style === 'outline' && ring / ringN < 0.4) continue
      const bbox = { x: left, y: top, width: w, height: h }
      const duplicate = found.find((c) => {
        const overlap = Math.max(0, Math.min(c.bbox.x + c.bbox.width, right + 1) - Math.max(c.bbox.x, left)) * Math.max(0, Math.min(c.bbox.y + c.bbox.height, bottom + 1) - Math.max(c.bbox.y, top))
        return overlap / Math.min(w * h, c.bbox.width * c.bbox.height) > 0.3
      })
      if (!duplicate) found.push({ bbox, threshold, fill, style })
      else if (w * h > duplicate.bbox.width * duplicate.bbox.height) Object.assign(duplicate, { bbox, threshold, fill, style })
    }
  }
  return found.sort(circleOrder)
}

export async function pageCircles(imagePath, page) {
  const image = await loadImage(imagePath)
  if (image.width !== page.width || image.height !== page.height) throw new Error('圆底检测图片与识别尺寸不符')
  const scale = Math.min(1, 1600 / image.width), width = Math.round(image.width * scale), height = Math.round(image.height * scale)
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0, width, height)
  const heights = page.lines.filter((l) => l.bbox.width > l.bbox.height && l.bbox.height < page.height * 0.05).map((l) => l.bbox.height)
  const lineHeight = Math.min(middle(heights) ?? page.height * 0.016, page.height * 0.018)
  return detectCircles(ctx.getImageData(0, 0, width, height), { lineHeight: lineHeight * scale, role: page.role }).map((c) => ({ ...c,
    bbox: Object.fromEntries(Object.entries(c.bbox).map(([key, value]) => [key, value / scale])) }))
    .filter((c) => !page.lines.some((l) => /\p{L}/u.test(l.text) && Math.max(0, Math.min(c.bbox.x + c.bbox.width, l.bbox.x + l.bbox.width) - Math.max(c.bbox.x, l.bbox.x)) * Math.max(0, Math.min(c.bbox.y + c.bbox.height, l.bbox.y + l.bbox.height) - Math.max(c.bbox.y, l.bbox.y)) > c.bbox.width * c.bbox.height * 0.2))
    .filter((c) => page.role === 'answers' || page.lines.some((l) => l.bbox.x >= c.bbox.x + c.bbox.width * 0.75 && l.bbox.x - c.bbox.x - c.bbox.width < page.width * 0.15 && Math.abs(l.bbox.y + l.bbox.height / 2 - c.bbox.y - c.bbox.height / 2) < Math.max(l.bbox.height, c.bbox.height) * 0.95 && /\p{L}/u.test(l.text)))
    .map((c, i) => ({ ...c, id: `${page.role}:${page.pdfPage}:circle-${i + 1}`, order: i + 1 }))
}

/** Invert/normalize the central glyph, mask the ellipse edge, upscale on white. */
export async function digitCrop(imagePath, circle) {
  const image = await loadImage(imagePath), b = circle.bbox
  const w = Math.max(1, Math.round(b.width)), h = Math.max(1, Math.round(b.height))
  const small = createCanvas(w, h), ctx = small.getContext('2d')
  ctx.drawImage(image, b.x, b.y, b.width, b.height, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h)
  const luminance = (i) => pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114
  const central = []
  for (let y = Math.floor(h * 0.15); y < h * 0.85; y++) for (let x = Math.floor(w * 0.3); x < w * 0.7; x++) central.push(luminance((y * w + x) * 4))
  central.sort((a, b) => a - b)
  const low = central[Math.floor(central.length * 0.15)] ?? 0, high = central[Math.floor(central.length * 0.95)] ?? 255
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, nx = (x + 0.5 - w / 2) / (w / 2), ny = (y + 0.5 - h / 2) / (h / 2)
    const contrast = Math.max(0, Math.min(255, (luminance(i) - low) * 255 / Math.max(1, high - low)))
    const value = nx * nx + ny * ny > 0.72 ? 255 : circle.style === 'outline' ? contrast : 255 - contrast
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value; pixels.data[i + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  const factor = Math.max(3, 100 / h), pad = 30
  const out = createCanvas(Math.ceil(w * factor + pad * 2), Math.ceil(h * factor + pad * 2)), outCtx = out.getContext('2d')
  outCtx.fillStyle = 'white'; outCtx.fillRect(0, 0, out.width, out.height); outCtx.drawImage(small, pad, pad, w * factor, h * factor)
  return out.toBuffer('image/png')
}
