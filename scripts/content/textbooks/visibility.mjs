import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { digest, jsonFile, safePath } from './files.mjs'

export const VISIBILITY_POLICY = { colorDistance: 24, backgroundFraction: 0.6, interiorFraction: 0.95 }
export function parseColor(value) {
  if (!value) return null
  if (value === 'white') return [255, 255, 255]
  if (value === 'black') return [0, 0, 0]
  const rgb = value.match(/^rgba?\(([^)]+)\)$/u)
  if (rgb) return rgb[1].split(/[,\s]+/u).slice(0, 3).map(Number)
  if (/^#[0-9a-f]{6}$/iu.test(value)) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
  if (/^#[0-9a-f]{3}$/iu.test(value)) return [...value.slice(1)].map((s) => parseInt(s + s, 16))
  return null
}

const bounds = (points) => {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y)
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

/** The cached Range box already includes transform-origin and translation.
 * Recover its local axes, then transform each glyph and its outline, not just
 * the lengths of the matrix columns (which lose rotation/reflection). */
export function renderedCharacter(piece, measured, matrix, scale, advance) {
  const [a, b, c, d] = matrix.map((v) => v * scale)
  const metrics = piece.metrics ?? { ascender: 0.8, descender: -0.2 }
  const determinant = Math.abs(a * d) - Math.abs(b * c)
  const localWidth = Math.abs(determinant) > 1e-8 ? (Math.abs(d) * measured.width - Math.abs(c) * measured.height) / determinant : advance
  const localHeight = Math.abs(determinant) > 1e-8 ? (Math.abs(a) * measured.height - Math.abs(b) * measured.width) / determinant : piece.size * (metrics.ascender - metrics.descender)
  const linear = (x, y) => [a * x + c * y, b * x + d * y]
  const range = bounds([[0, 0], [localWidth, 0], [0, localHeight], [localWidth, localHeight]].map(([x, y]) => linear(x, y)))
  const point = (x, y) => { const p = linear(x, y); return [p[0] + measured.x - range.x, p[1] + measured.y - range.y] }
  const baseline = localHeight * metrics.ascender / (metrics.ascender - metrics.descender)
  const ink = piece.ink
  const left = piece.offset + (ink?.left ?? 0) * piece.size, right = ink ? piece.offset + ink.right * piece.size : piece.offset + piece.width
  const top = ink ? baseline - ink.top * piece.size : localHeight * 0.25, bottom = ink ? baseline - ink.bottom * piece.size : localHeight * 0.75
  const bbox = bounds([[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => point(x, y)))
  // invisibleCharacter accepts an upward-y outline and normalizes it to bbox.
  const outline = piece.path?.map(([op, ...values]) => [op, ...values.flatMap((v, i) => {
    if (i % 2) return []
    const [x, y] = point(piece.offset + v / 100000 * piece.size, baseline - values[i + 1] / 100000 * piece.size)
    return [x, -y]
  })])
  return { bbox, outline }
}

function pixel(image, x, y) {
  const i = (Math.max(0, Math.min(image.height - 1, Math.round(y))) * image.width + Math.max(0, Math.min(image.width - 1, Math.round(x)))) * 4
  return [...image.data.slice(i, i + 3)]
}
const colorDistance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))

export function pageBackground(image) {
  // Use the perimeter majority, so a colored side strip cannot become the
  // page background just because it touches one corner.
  const samples = []
  for (let i = 0; i < 40; i++) {
    const x = (i + 0.5) / 40 * (image.width - 1), y = (i + 0.5) / 40 * (image.height - 1)
    samples.push(pixel(image, x, 1), pixel(image, x, image.height - 2), pixel(image, 1, y), pixel(image, image.width - 2, y))
  }
  return samples.sort((a, b) => samples.filter((c) => colorDistance(c, b) <= VISIBILITY_POLICY.colorDistance).length - samples.filter((c) => colorDistance(c, a) <= VISIBILITY_POLICY.colorDistance).length)[0]
}

export function hasColoredField(image, bbox, background) {
  if (!image || !background) return false
  let different = 0
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) {
    if (colorDistance(pixel(image, bbox.x + bbox.width * (x + 0.5) / 5, bbox.y + bbox.height * (y + 0.5) / 5), background) > VISIBILITY_POLICY.colorDistance) different++
  }
  return different / 25 >= VISIBILITY_POLICY.backgroundFraction
}

/** A character disappears only when BOTH its surrounding background and its
 * box are indistinguishable from the text color. White titles over color pass. */
export function invisibleCharacter(image, bbox, color, outline) {
  if (!image || !color || bbox.width <= 0 || bbox.height <= 0) return null
  const { width, height, data } = image
  if (bbox.x < 1 || bbox.y < 1 || bbox.x + bbox.width >= width - 1 || bbox.y + bbox.height >= height - 1) return null
  const distance = (x, y) => {
    const offset = (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))) * 4
    return Math.hypot(...color.map((c, i) => c - data[offset + i]))
  }
  const surrounding = [], interior = [], pad = 1
  for (let i = 0; i < 12; i++) {
    const fraction = (i + 0.5) / 12, x = bbox.x + bbox.width * fraction, y = bbox.y + bbox.height * fraction
    surrounding.push(distance(x, bbox.y - pad), distance(x, bbox.y + bbox.height + pad), distance(bbox.x - pad, y), distance(bbox.x + bbox.width + pad, y))
  }
  const near = (samples) => samples.length ? samples.filter((d) => d <= VISIBILITY_POLICY.colorDistance).length / samples.length : 0
  for (let x = 0; x < 5; x++) for (let y = 0; y < 9; y++) interior.push(distance(bbox.x + bbox.width * (x + 0.5) / 5, bbox.y + bbox.height * (y + 0.5) / 9))
  if (outline?.length && near(surrounding) >= 0.3 && near(interior) >= 0.5) {
    // CFF control-point boxes include areas the curved glyph never occupies.
    // Sample the actual outline and its immediate exterior, so a nearby photo
    // edge or adjacent letter cannot masquerade as visible ink of this glyph.
    const xs = outline.flatMap((p) => p.slice(1).filter((_, i) => i % 2 === 0)), ys = outline.flatMap((p) => p.slice(2).filter((_, i) => i % 2 === 0))
    const left = Math.min(...xs), top = Math.max(...ys), w = Math.max(...xs) - left, h = top - Math.min(...ys)
    const mw = Math.ceil(bbox.width) + 6, mh = Math.ceil(bbox.height) + 6, canvas = createCanvas(mw, mh), ctx = canvas.getContext('2d')
    const mx = (x) => 3 + (x - left) / w * bbox.width, my = (y) => 3 + (top - y) / h * bbox.height
    ctx.beginPath()
    for (const [op, ...p] of outline) {
      if (op === 'M') { ctx.closePath(); ctx.moveTo(mx(p[0]), my(p[1])) }
      else if (op === 'L') ctx.lineTo(mx(p[0]), my(p[1]))
      else if (op === 'C') ctx.bezierCurveTo(mx(p[0]), my(p[1]), mx(p[2]), my(p[3]), mx(p[4]), my(p[5]))
    }
    ctx.closePath(); ctx.fill()
    const mask = ctx.getImageData(0, 0, mw, mh).data, ink = [], ring = new Set()
    for (let y = 2; y < mh - 2; y++) for (let x = 2; x < mw - 2; x++) if (mask[(y * mw + x) * 4 + 3] >= 200) {
      ink.push(distance(bbox.x + x - 3 + 0.5, bbox.y + y - 3 + 0.5))
      for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) if (mask[((y + dy) * mw + x + dx) * 4 + 3] < 20) ring.add((y + dy) * mw + x + dx)
    }
    const background = [...ring].map((i) => distance(bbox.x + i % mw - 3 + 0.5, bbox.y + Math.floor(i / mw) - 3 + 0.5))
    if (near(ink) >= VISIBILITY_POLICY.interiorFraction && near(background) >= VISIBILITY_POLICY.backgroundFraction) return { backgroundMatch: near(background), interiorMatch: near(ink), colorDistance: background.sort((a, b) => a - b)[Math.floor(background.length / 2)], method: 'glyph-outline' }
    return null
  }
  return near(surrounding) >= VISIBILITY_POLICY.backgroundFraction && near(interior) >= VISIBILITY_POLICY.interiorFraction ? { backgroundMatch: near(surrounding), interiorMatch: near(interior), colorDistance: surrounding.sort((a, b) => a - b)[24], method: 'box' } : null
}

export async function renderedPage(directory, entry, html) {
  const metadata = await jsonFile(await safePath(directory, entry.metadata))
  if (metadata.sourceHash !== digest(html)) throw new Error(`渲染图源文件不匹配：${entry.key}`)
  const bytes = await readFile(await safePath(directory, metadata.png))
  if (metadata.pngHash !== digest(bytes)) throw new Error(`渲染图哈希不匹配：${entry.key}`)
  const image = await loadImage(bytes), canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  return { ...metadata, pixels: ctx.getImageData(0, 0, image.width, image.height), path: join(directory, metadata.png) }
}

/** Thin, continuous vertical ruling in the gutter is positive table evidence.
 * A broad colored background or a photo edge alone is insufficient. */
export function hasTableRuling(image, first, second, scale = 1) {
  if (!image || first.length !== second.length || first.length < 2) return false
  const a = [...first].sort((x, y) => x.bbox.x - y.bbox.x), b = [...second].sort((x, y) => x.bbox.x - y.bbox.x)
  const top = Math.min(a[0].bbox.y, b[0].bbox.y) * scale, bottom = Math.max(a[0].bbox.y + a[0].bbox.height, b[0].bbox.y + b[0].bbox.height) * scale
  const color = (x, y) => { const i = (Math.round(y) * image.width + Math.round(x)) * 4; return [image.data[i], image.data[i + 1], image.data[i + 2]] }
  const difference = (c, d) => Math.hypot(...c.map((v, i) => v - d[i]))
  for (let i = 1; i < a.length; i++) {
    const left = Math.max(a[i - 1].bbox.x + a[i - 1].bbox.width, b[i - 1].bbox.x + b[i - 1].bbox.width) * scale + 5 * scale
    const right = Math.min(a[i].bbox.x, b[i].bbox.x) * scale - 5 * scale
    for (let x = Math.max(6 * scale, left); x <= Math.min(right, image.width - 6 * scale); x += scale) {
      const samples = Array.from({ length: 15 }, (_, k) => color(x, top + (bottom - top) * (k + 0.5) / 15)), center = samples[7]
      if (samples.some((c) => difference(c, center) > 20)) continue
      let contrast = 0
      for (let k = 0; k < samples.length; k++) {
        const y = top + (bottom - top) * (k + 0.5) / 15
        if (difference(samples[k], color(x - 4 * scale, y)) > 30 && difference(samples[k], color(x + 4 * scale, y)) > 30) contrast++
      }
      if (contrast >= 13) return true
    }
  }
  return false
}
