// @vitest-environment node
import { expect, it } from 'vitest'
import { rasterizeOutline, matchShape, shapeIou } from '../../scripts/content/textbooks/glyph-shapes.mjs'
import { mergeGlyphMaps } from '../../scripts/content/textbooks/glyph-maps.mjs'
import { buildGlyphDecoder } from '../../scripts/content/textbooks/fonts.mjs'
const rect = (x, y, w, h) => [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h]]
const bar = rect(0, 0, 80, 700)
const raster = (path) => rasterizeOutline(path, { units: 1000 })
const reference = (text, path) => ({ text, key: text, raster: raster(path) })
it('matches the same letter in different subsets despite sidebearing, outline subdivision and units', () => {
  const shifted = [['M', 40, 0], ['L', 120, 0], ['L', 120, 350], ['L', 120, 700], ['L', 40, 700]]
  expect(shapeIou(raster(bar), raster(shifted))).toBe(1)
  const target = rasterizeOutline(shifted.map(([op, ...p]) => [op, ...p.map((n) => n * 100)]))
  expect(matchShape(target, [reference('l', bar), reference('O', rect(0, 0, 500, 700))]).best.text).toBe('l')
  expect(matchShape(target, [reference('l', bar)]).accepted).toBe(false)
  expect(matchShape(target, [reference('l', bar)], { metrics: { capHeight: 0.65, ascenderHeight: 0.7 } }).accepted).toBe(true)
})
it('rejects ambiguous l/I/1 and O/0, and preserves baseline and size', () => {
  expect(matchShape(raster(bar), ['l', 'I', '1'].map((s) => reference(s, bar))).accepted).toBe(false)
  expect(matchShape(raster(rect(0, 0, 500, 700)), ['O', '0'].map((s) => reference(s, rect(0, 0, 500, 700)))).accepted).toBe(false)
  expect(matchShape(raster(rect(0, 300, 80, 700)), [reference('l', bar)]).accepted).toBe(false)
  expect(matchShape(raster(rect(0, 0, 80, 500)), [reference('l', bar)]).accepted).toBe(false)
})
it('compares fi/fl/ff/ffi/ffl as complete glyphs and groups runner-up by distinct text', () => {
  const lig = [...bar, ...rect(200, 0, 90, 700), ...rect(400, 0, 80, 600)]
  const refs = [reference('ffl', lig), reference('ffl', lig), ...['fi', 'fl', 'ff', 'ffi'].map((text, i) => reference(text, rect(0, 0, 100 + 30 * i, 600)))]
  const result = matchShape(raster(lig), refs)
  expect(result.accepted).toBe(true); expect(result.best.text).toBe('ffl'); expect(result.runnerUp.text).not.toBe('ffl')
})
it('keeps manual > voting > shape priority across legacy, normalized and codepoint keys', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64), key = `${a}:e000`
  const shapes = { schemaVersion: 1, source: 'shape-match', glyphs: { [key]: 'l' } }
  const votes = { schemaVersion: 1, source: 'learned', glyphs: { [b]: 'I' } }
  const manual = { schemaVersion: 1, source: 'reviewed', glyphs: { [a]: '1' } }
  const fonts = { cmap: new Map([[0xe000, 0]]), outlines: [a], outlineHashes: [b] }
  for (const maps of [[shapes, votes], [votes, shapes]]) {
    const merged = mergeGlyphMaps(maps)
    expect(buildGlyphDecoder(new Map(), merged.glyphs, merged.details)('\ue000', fonts)).toBe('I')
  }
  const merged = mergeGlyphMaps([manual, shapes, votes])
  expect(buildGlyphDecoder(new Map(), merged.glyphs, merged.details)('\ue000', fonts)).toBe('1')
})

it('requires local cap/ascender heights to separate I/l even when shape margin passes', () => {
  const target = raster(bar), refs = [reference('I', bar), reference('l', rect(0, 0, 80, 760))]
  expect(matchShape(target, refs, { metrics: { capHeight: 0.7, ascenderHeight: 0.76 } })).toMatchObject({ accepted: true, best: { text: 'I' } })
  expect(matchShape(target, refs, { metrics: { capHeight: 0.7, ascenderHeight: 0.7 } })).toMatchObject({ accepted: false, metricEvidence: { reason: 'confusable-height-needs-review' } })
})
