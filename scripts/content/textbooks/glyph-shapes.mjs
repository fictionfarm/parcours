import { createCanvas } from '@napi-rs/canvas'
import { resolve, join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { readEpubFonts } from './render-pages.mjs'
import { buildGlyphDecoder, isPrivateCodepoint } from './fonts.mjs'
import { glyphKey, loadGlyphMaps } from './glyph-maps.mjs'
import { writeJson, jsonFile, assertSeparate } from './files.mjs'

const SIZE = 192, EM = 120
const popcount = (n) => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24 }

/** Fixed em scale and baseline; only horizontal side bearing is removed.
 * Never stretch each glyph to its own bounding box (I/l/1 and O/0 collapse). */
export function rasterizeOutline(path, { units = 100000 } = {}) {
  if (!path?.length) return null
  const xs = path.flatMap((p) => p.slice(1).filter((_, i) => i % 2 === 0))
  const left = Math.min(...xs), canvas = createCanvas(SIZE, SIZE), ctx = canvas.getContext('2d')
  const x = (n) => 4 + (n - left) / units * EM, y = (n) => 148 - n / units * EM
  if (path.some((p) => p.slice(1).some((v, i) => (i % 2 ? y(v) : x(v)) < 0 || (i % 2 ? y(v) : x(v)) >= SIZE))) return null
  ctx.beginPath()
  for (const [op, ...p] of path) {
    if (op === 'M') { ctx.closePath(); ctx.moveTo(x(p[0]), y(p[1])) }
    else if (op === 'L') ctx.lineTo(x(p[0]), y(p[1]))
    else if (op === 'C') ctx.bezierCurveTo(x(p[0]), y(p[1]), x(p[2]), y(p[3]), x(p[4]), y(p[5]))
  }
  ctx.closePath(); ctx.fill()
  const data = ctx.getImageData(0, 0, SIZE, SIZE).data, bits = new Uint32Array(SIZE * SIZE / 32)
  let area = 0
  for (let i = 0; i < SIZE * SIZE; i++) if (data[i * 4 + 3] >= 128) { bits[i >>> 5] |= 1 << (i & 31); area++ }
  const ys = path.flatMap((p) => p.slice(2).filter((_, i) => i % 2 === 0))
  return area ? { bits, area, top: Math.max(...ys) / units, bottom: Math.min(...ys) / units } : null
}

export function shapeIou(a, b) {
  if (!a || !b) return 0
  let intersection = 0
  for (let i = 0; i < a.bits.length; i++) intersection += popcount(a.bits[i] & b.bits[i])
  return intersection / (a.area + b.area - intersection)
}

export function matchShape(target, references, { minimum = 0.95, margin = 0.05, metrics } = {}) {
  const labels = new Map()
  for (const reference of references) {
    const score = shapeIou(target, reference.raster)
    if (!labels.has(reference.text) || score > labels.get(reference.text).score) labels.set(reference.text, { text: reference.text, score, reference: reference.key, referenceSource: reference.source })
  }
  const ranked = [...labels.values()].sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))
  const best = ranked[0] ?? null, runnerUp = ranked[1] ?? null
  const difference = (best?.score ?? 0) - (runnerUp?.score ?? 0)
  let metricEvidence = null
  if (best && /^[lI1|]$/u.test(best.text)) {
    const heights = { l: metrics?.ascenderHeight, I: metrics?.capHeight, '1': metrics?.digitHeight ?? metrics?.capHeight, '|': metrics?.barHeight }
    const compatible = ranked.filter((r) => /^[lI1|]$/u.test(r.text) && r.score >= 0.85).filter((r) => Number.isFinite(heights[r.text]) && Math.abs(target.top - heights[r.text]) <= 0.015)
    // I and l must both have local font evidence, even if only l cleared the
    // IoU threshold in the cross-font reference set.
    const distinct = metrics?.capHeight > 0 && metrics?.ascenderHeight > 0 && Math.abs(metrics.capHeight - metrics.ascenderHeight) > 0.025
    const confirmed = distinct && compatible.length === 1 && compatible[0].text === best.text
    metricEvidence = { confirmed, heights, targetTop: target.top, compatible: compatible.map((r) => r.text), reason: confirmed ? 'font-height-distinguishes' : 'confusable-height-needs-review' }
  }
  return { accepted: Boolean(best && best.score >= minimum && difference >= margin && (!metricEvidence || metricEvidence.confirmed)), best, runnerUp, margin: difference, ...(metricEvidence ? { metricEvidence } : {}) }
}

export function fontHeightEvidence(font, decode) {
  const tops = { caps: [], ascenders: [], digits: [], bars: [] }
  for (const [cp, gid] of font.cmap) {
    const text = decode(String.fromCodePoint(cp), font), path = font.paths?.[gid]
    if (!path?.length) continue
    const ys = path.flatMap((p) => p.slice(2).filter((_, i) => i % 2 === 0)), top = Math.max(...ys) / 100000
    if (/^[EFHIKLMNTXZ]$/u.test(text)) tops.caps.push(top)
    if (/^[bdfhkl]$/u.test(text)) tops.ascenders.push(top)
    if (text === '1') tops.digits.push(top)
    if (text === '|') tops.bars.push(top)
  }
  const median = (values) => values.length ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)] : undefined
  return { capHeight: font.metrics?.capHeight || median(tops.caps), ascenderHeight: median(tops.ascenders), digitHeight: median(tops.digits), barHeight: median(tops.bars) }

}

export async function learnShapes({ sources, maps = [], output, pendingFile }) {
  for (const source of sources) await assertSeparate(source, output)
  const confirmed = await loadGlyphMaps(maps)
  if (confirmed.maps.some((m) => m.source === 'shape-match')) throw new Error('形状匹配不能把自己的结果作为已确认参考')
  const fonts = new Map()
  for (const [i, source] of sources.entries()) for (const [name, font] of await readEpubFonts(join(source, 'OEBPS'))) fonts.set(`${i}/${name}`, font)
  const decode = buildGlyphDecoder(fonts, confirmed.glyphs, confirmed.details), references = new Map(), targets = new Map(), rasters = new Map()
  const metrics = new Map([...fonts].map(([name, font]) => [name, fontHeightEvidence(font, decode)]))
  for (const [name, font] of fonts) for (const [cp, gid] of font.cmap) {
    const hash = font.outlines[gid], key = glyphKey(hash, cp), path = font.paths[gid]
    if (!key || !path?.length || cp < 32) continue
    const text = decode(String.fromCodePoint(cp), font)
    if (!rasters.has(hash)) rasters.set(hash, rasterizeOutline(path))
    const raster = rasters.get(hash)
    if (!raster) continue
    if ([...text].some((c) => isPrivateCodepoint(c.codePointAt(0)))) targets.set(key, { key, hash, font: name, codepoint: cp, outlineHash: font.outlineHashes[gid], raster })
    else if (/^[\p{L}\p{N}\p{P}\p{M}\p{S}]+$/u.test(text)) references.set(`${hash}:${text}`, { key, text: text.normalize('NFKC'), raster, source: !isPrivateCodepoint(cp) ? 'unicode' : 'confirmed-map-or-exact-outline' })
  }
  const pending = pendingFile ? await jsonFile(pendingFile) : [], glyphs = {}, details = {}, unresolved = []
  const candidates = [...references.values()]
  for (const target of targets.values()) {
    const match = matchShape(target.raster, candidates, { metrics: metrics.get(target.font) })
    const occurrences = pending.flatMap((p) => p.occurrences).filter((o) => o.key === target.key)
    const detail = { type: 'text', source: 'shape-match', ...match, outlineHash: target.outlineHash, font: target.font, occurrences: occurrences.length }
    if (match.accepted) { glyphs[target.key] = match.best.text; details[target.key] = detail }
    else unresolved.push({ key: target.key, ...detail, occurrences })
  }
  const result = { schemaVersion: 1, source: 'shape-match', policy: { minimum: 0.95, margin: 0.05, raster: `${SIZE}x${SIZE}`, normalization: 'em-scale-fixed-baseline-left-bearing', references: references.size, recursiveLearning: false }, glyphs, details }
  await writeJson(output, result)
  await writeJson(join(dirname(output), 'shape-pending.json'), unresolved)
  return { learned: Object.keys(glyphs).length, pending: unresolved.length, references: references.size }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { source: { type: 'string', multiple: true }, 'glyph-map': { type: 'string', multiple: true }, pending: { type: 'string' }, output: { type: 'string' } } })
  if (!values.source?.length || !values.output) throw new Error('需要 --source EPUB根目录（可重复） --output shape-glyphs.json')
  console.log(await learnShapes({ sources: values.source, maps: values['glyph-map'], output: values.output, pendingFile: values.pending }))
}
