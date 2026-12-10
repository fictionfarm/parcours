// @vitest-environment node
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { alignGlyphs, voteGlyphs, lineObservations, learnGlyphs } from '../../scripts/content/textbooks/glyph-learn.mjs'
import { mergeGlyphMaps } from '../../scripts/content/textbooks/glyph-maps.mjs'
import { buildGlyphDecoder, normalizedOutlineHash } from '../../scripts/content/textbooks/fonts.mjs'
import { extractPage } from '../../scripts/content/textbooks/layout.mjs'
import { bindRenderedLines, renderDocument, renderPages } from '../../scripts/content/textbooks/render-pages.mjs'
import { recognizePages } from '../../scripts/content/textbooks/recognize-pages.mjs'
import { glyphInventory } from '../../scripts/content/textbooks/glyph-report.mjs'
import { jsonFile, writeJson, digest } from '../../scripts/content/textbooks/files.mjs'

const hash = 'a'.repeat(64), iconHash = 'b'.repeat(64), key = `${hash}:e000`
const font = { cmap: new Map([[0xe000, 1], [0xe001, 2]]), outlines: [null, hash, iconHash], width: () => 0.5 }
const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function temporary() { await mkdir(resolve('tmp'), { recursive: true }); const path = await mkdtemp(resolve('tmp/glyph-test-')); roots.push(path); return path }

it.each([
  ['une \ue000n', 'une fin', 'fi'],
  ['a\ue000che', 'affiche', 'ffi'],
  ['sou\ue000rir', 'souffrir', 'ff'],
  ['un \ue000an', 'un flan', 'fl'],
  ['une \ue000n', 'x une fin', 'fi'], // insertion
  ['x une \ue000n', 'une fin', 'fi'], // deletion
  ['une \ue000n', 'une fim', 'fi'], // substitution after glyph
  ['scienti\ue000 ques', 'scientifiques', 'fi'],
  ['coi\ue000 ée', 'coiffée', 'ff'],
  ['sou\ue000 e', 'souffle', 'ffl'],
])('aligns edits and ligatures: %s', (source, ocr, expected) => {
  expect(alignGlyphs(source, ocr).mappings[0].text).toBe(expected)
})
it('rejects ambiguous one-to-many alignment rather than inventing a glyph', () => {
  expect(alignGlyphs('\ue000\ue001', 'ffi').mappings.some((m) => m.text === null)).toBe(true)
})

const observation = (index, candidate = 'fi', extra = {}) => ({ key, index, page: '1', lineId: `line-${index}`, book: 'latelier-b1', candidate, inWord: true, sawLetter: true, ...extra })
it('requires three matching occurrences and at least 90% of ALL distinct occurrences', () => {
  expect(voteGlyphs([observation(0), observation(1)]).pending[0].reason).toBe('insufficient-occurrences')
  expect(voteGlyphs(Array.from({ length: 3 }, (_, i) => observation(i))).glyphs[hash]).toBe('fi')
  const votes = Array.from({ length: 10 }, (_, i) => observation(i, i === 9 ? 'fl' : 'fi'))
  expect(voteGlyphs(votes).glyphs[hash]).toBe('fi')
  expect(voteGlyphs([...votes, observation(10, null)]).pending[0].reason).toBe('conflict')
  expect(voteGlyphs([observation(0), observation(0), observation(0)]).glyphs).toEqual({})
})
it('does not turn missing OCR or a textual/numeric glyph into an icon', () => {
  const icons = Array.from({ length: 3 }, (_, i) => observation(i, '→', { inWord: false, sawLetter: false, iconEvidence: true }))
  expect(voteGlyphs(icons).glyphs[hash]).toBe('')
  expect(voteGlyphs(icons).details[hash].type).toBe('icon')
  expect(voteGlyphs(icons.map((o) => ({ ...o, candidate: null, iconEvidence: false }))).glyphs).toEqual({})
  expect(voteGlyphs([...icons, observation(3, 'a', { inWord: false })]).glyphs[hash]).toBeUndefined()
  expect(voteGlyphs(icons.map((o) => ({ ...o, candidate: '1', iconEvidence: false, sawLetter: true }))).glyphs[hash]).toBe('1')
})
it('merges old/new maps with human priority in either CLI order, including explicit icon deletion', () => {
  const human = { schemaVersion: 1, glyphs: { [hash]: 'ffi' } }, learned = { schemaVersion: 1, source: 'learned', glyphs: { [key]: 'fi', [`${iconHash}:e001`]: '' }, details: { [`${iconHash}:e001`]: { type: 'icon' } } }
  for (const maps of [[human, learned], [learned, human]]) {
    const merged = mergeGlyphMaps(maps), decode = buildGlyphDecoder(new Map(), merged.glyphs)
    expect(decode('\ue000', font)).toBe('ffi'); expect(decode('\ue001', font)).toBe('')
    expect(decode('\ue000', { ...font, outlines: [null, iconHash] })).toBe('\ue000')
  }
  expect(() => mergeGlyphMaps([{ schemaVersion: 1, glyphs: { [hash]: '' } }])).toThrow('icon')
})

async function fixture() {
  const html = await readFile(new URL('./fixtures/review-page.xhtml', import.meta.url), 'utf8')
  const extracted = extractPage(html, { fonts: new Map([['fonts/authored.otf', font]]) })
  const measured = { lines: extracted.rawLines.map((l) => ({ ...l, visible: true })) }
  const lines = bindRenderedLines(extracted, { ...extracted, key: '1' }, measured)
  const ocr = await jsonFile(new URL('./fixtures/review-ocr.json', import.meta.url))
  return { html, extracted, measured, rendered: { book: 'latelier-b1', key: '1', lines }, ocr }
}
it('uses authored XHTML, pixel bboxes and fake OCR to learn a ligature and an icon', async () => {
  const { rendered, ocr, extracted, measured } = await fixture()
  const votes = voteGlyphs(lineObservations(rendered, ocr))
  expect(votes.glyphs[hash]).toBe('fi')
  expect(votes.glyphs[iconHash]).toBe('')
  expect(votes.books['latelier-b1']).toEqual({ learned: 1, icons: 1, pending: 0 })
  expect(rendered.lines[0].bbox.y).toBe(120)
  expect(() => bindRenderedLines(extracted, { lines: [] }, measured)).toThrow('不一致')
})
it('aligns an OCR line spanning adjacent divs once and honors raw OCR before corrections', async () => {
  const { rendered } = await fixture()
  const lines = [{ ...rendered.lines[0], text: 'Une', glyphs: [], bbox: { x: 0, y: 0, width: 30, height: 20 } }, { ...rendered.lines[1], text: '\ue000n', glyphs: [{ ...rendered.lines[1].glyphs[0], index: 0 }], bbox: { x: 40, y: 0, width: 30, height: 20 } }]
  const observations = lineObservations({ ...rendered, lines }, { lines: [{ text: 'Une flan', rawText: 'Une fin', confidence: 0.99, bbox: { x: 0, y: 0, width: 70, height: 20 } }] })
  expect(observations).toHaveLength(1); expect(observations[0].candidate).toBe('fi')
})
it('writes a reloadable learned map, unresolved crop and per-book report without Vision', async () => {
  const root = await temporary(), renders = join(root, 'renders'), ocrDir = join(root, 'ocr'), output = join(root, 'learned-glyphs.json')
  const { rendered, ocr } = await fixture()
  const canvas = createCanvas(1200, 1600), image = canvas.toBuffer('image/png'), pngHash = digest(image)
  await mkdir(renders); await writeFile(join(renders, '1.png'), image)
  await writeJson(join(renders, '1.json'), { ...rendered, pngHash })
  await writeJson(join(renders, 'manifest.json'), { book: 'latelier-b1', pages: [{ key: '1', png: '1.png', metadata: '1.json', pngHash }] })
  let calls = 0
  const recognize = async () => { calls++; return { ...ocr, lines: ocr.lines.filter((_, i) => i !== 2) } }
  await recognizePages({ input: renders, output: ocrDir, ocr: recognize, progress: () => {} })
  await recognizePages({ input: renders, output: ocrDir, ocr: recognize, progress: () => {} })
  expect(calls).toBe(1)
  const result = await learnGlyphs({ inputs: [ocrDir], output })
  expect(result.books['latelier-b1']).toEqual({ learned: 0, icons: 1, pending: 1 })
  const pending = await jsonFile(join(root, 'glyph-review/pending.json'))
  expect((await readFile(pending[0].occurrences[0].crop)).subarray(1, 4).toString()).toBe('PNG')
  expect(mergeGlyphMaps([await jsonFile(output)]).glyphs[iconHash]).toBe('')
  await writeFile(join(renders, '1.png'), Buffer.from('changed'))
  await expect(learnGlyphs({ inputs: [ocrDir], output })).rejects.toThrow('同一张图')
})
it('preserves visual CSS but removes active publisher behavior', () => {
  const result = renderDocument('<html><head><style>.t{color:red}</style><script>no()</script></head><body onload="no()"><iframe></iframe><div class="t">Texte</div></body></html>')
  expect(result).toContain('.t{color:red}'); expect(result).not.toMatch(/<script|<iframe|onload/u)
})
it('runs the render orchestration with an injected browser and writes per-div library bindings', async () => {
  const root = await temporary(), from = join(root, 'source'), library = join(root, 'library'), output = join(root, 'renders')
  const { html, extracted, measured } = await fixture()
  // No native browser is started. Layout measurements are explicitly a fixture.
  await mkdir(join(from, 'OEBPS/fonts'), { recursive: true }); await writeFile(join(from, 'OEBPS/page1.xhtml'), html)
  await writeJson(join(library, 'text/1.json'), { ...extracted, key: '1' })
  await writeJson(join(library, 'manifest.json'), { id: 'latelier-b1', totalPages: 1, pages: [{ key: '1', order: 1, page: 1, originalFile: 'page1.xhtml' }] })
  let scale, handler, served, closed = false
  const page = { setViewportSize: async () => {}, goto: async (url) => handler({ request: () => ({ url: () => url, resourceType: () => 'document' }), fulfill: async (value) => { served = value }, abort: async () => { throw new Error('fixture request aborted') } }), evaluate: async () => ({ ...measured, fonts: [], brokenImages: [] }), screenshot: async ({ path }) => writeFile(path, createCanvas(1200, 1600).toBuffer('image/png')) }
  const launch = async () => ({ newContext: async (options) => { scale = options.deviceScaleFactor; return { route: async (_pattern, callback) => { handler = callback }, newPage: async () => page } }, close: async () => { closed = true } })
  const result = await renderPages({ from, library, output, launch, progress: () => {} })
  expect(served.contentType).toContain('charset=utf-8'); expect(served.body).toContain('Une');
  expect(scale).toBe(2); expect(closed).toBe(true); expect(result.pages).toHaveLength(1)
  expect((await jsonFile(join(output, '1.json'))).lines[0].libraryLineId).toBe('line-1')
})
it('reports remaining in-word/standalone glyphs and erased icon occurrences', async () => {
  const { extracted } = await fixture()
  const inventory = glyphInventory([{ ...extracted, key: '1', page: 1 }])
  expect(inventory.inWords).toBe(0); expect(inventory.standalone).toBe(6); expect(inventory.wordAdjacent).toBe(3)
  const { html } = await fixture()
  const mapped = extractPage(html, { fonts: new Map([['fonts/authored.otf', font]]), decodeGlyph: buildGlyphDecoder(new Map(), { [key]: 'fi', [`${iconHash}:e001`]: '' }) })
  const updated = glyphInventory([{ ...mapped, key: '1', page: 1 }], { [key]: { source: 'learned', type: 'text' }, [`${iconHash}:e001`]: { source: 'learned', type: 'icon' } })
  expect(updated).toMatchObject({ learned: 1, icons: 1, pending: 0, inWords: 0, standalone: 0 })
})


it('pools subset codepoints by normalized outline and keeps whole ligature candidates', () => {
  const path = [['M', 100, 200], ['L', 30000, 200], ['C', 31000, 1000, 32000, 2000, 35000, 4000]]
  const translated = path.map(([op, ...xy]) => [op, ...xy.map((v, i) => v + (i % 2 ? 731 : 149))])
  expect(normalizedOutlineHash(path)).toBe(normalizedOutlineHash(translated))
  expect(normalizedOutlineHash(path)).toBe(normalizedOutlineHash(path.map(([op, ...xy]) => [op, ...xy.map((v) => v * 2)]), 200000))
  expect(normalizedOutlineHash(path)).not.toBe(normalizedOutlineHash([['M', 100, 200], ['L', 31000, 200]]))
  expect(normalizedOutlineHash([])).toBeNull()
  for (const candidate of ['fi', 'ff', 'ffi', 'fl']) {
    const votes = [0, 1, 2].map((i) => observation(i, candidate, { key: `${String(i).repeat(64)}:e00${i}`, outlineHash: hash, font: `subset-${i}.otf` }))
    const learned = voteGlyphs(votes)
    expect(learned.glyphs[hash]).toBe(candidate)
    expect(learned.details[hash].originalKeys).toHaveLength(3)
    const subset = { ...font, outlines: [null, iconHash], outlineHashes: [null, hash] }
    const manualKey = `${iconHash}:e000`
    const merged = mergeGlyphMaps([learned, { schemaVersion: 1, glyphs: { [manualKey]: 'reviewed' } }])
    expect(buildGlyphDecoder(new Map(), learned.glyphs)('\ue000', subset)).toBe(candidate)
    expect(buildGlyphDecoder(new Map(), merged.glyphs)('\ue000', subset)).toBe('reviewed')
  }
})

it('preserves positioned Unicode evidence when comma and apostrophe have the same translated contour', () => {
  const punctuation = { cmap: new Map([[44, 1], [39, 2], [0xe000, 1], [0xe001, 2]]), outlines: [null, hash, iconHash], outlineHashes: [null, 'c'.repeat(64), 'c'.repeat(64)] }
  const decode = buildGlyphDecoder(new Map([['punctuation', punctuation]]), { ['c'.repeat(64)]: "'" })
  expect(decode('\ue000', punctuation)).toBe(',')
  expect(decode('\ue001', punctuation)).toBe("'")
})

it('preserves recognized punctuation in whole-PUA headings instead of erasing it as an icon', () => {
  for (const mark of ['?', '!', ':', ';', '.', ',', '«', '»', '–', '—', '’', '(', ')']) {
    const rows = Array.from({ length: 3 }, (_, i) => observation(i, mark, { inWord: false, sawLetter: false, iconEvidence: true }))
    expect(voteGlyphs(rows).glyphs[hash]).toBe(mark)
    expect(voteGlyphs(rows).details[hash].type).toBe('text')
  }
})
it('removes a PUA space cancelled by kerning after a ligature while preserving real and narrow spaces', () => {
  const html = `<style>@font-face{font-family:f;src:url(fonts/a.otf)}.t{font-family:f;font-size:100px}.back{margin-left:-31px}.forward{width:6px}.narrow{margin-left:-10px}</style>
  <div class="t">scienti\ue000<span class="_ back"></span>\ue001<span class="_ forward"></span>ques fi\ue001nal fi<span class="_ narrow"></span> nal</div>`
  const extracted = extractPage(html, { fonts: new Map([['fonts/a.otf', { ...font, width: (cp) => cp === 0xe001 ? 0.25 : 0.5 }]]), decodeGlyph: (c) => c === '\ue000' ? 'fi' : c === '\ue001' ? ' ' : c })
  expect(extracted.rawLines[0].text).toBe('scientifiques fi nal fi nal')
  expect(extracted.rawLines[0].glyphs.find((g) => g.character === '\ue001').decoded).toBe('')
})
