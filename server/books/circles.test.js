// @vitest-environment node
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterEach, expect, it } from 'vitest'
import { detectCircles, pageCircles, digitCrop } from '../../scripts/content/books/circles.mjs'
import { digitNumber, detectBookCircles, recognizeBookCircles, loadBookCircles } from '../../scripts/content/books/circle-cache.mjs'
import { renderBook, recognizeBook, cacheRoot } from '../../scripts/content/books/prepare.mjs'
import { importBook } from '../../scripts/content/books/import.mjs'
import { prepareReviewSample, selectSample } from '../../scripts/content/books/sample.mjs'
import { runReview1 } from '../../scripts/content/books/run-review1.mjs'
import { fixturePdf } from '../../scripts/content/ocr/fixture.mjs'

const roots = []
async function temp() { const path = await mkdtemp(join(tmpdir(), 'parcours-circles-test-')); roots.push(path); return path }
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }) })
const line = (text, x, y, width = 260) => ({ text, bbox: { x, y, width, height: 18 }, confidence: 1 })
// Numbers are stroked from fixed segments, not written with canvas text: text falls back to whatever
// font the machine has, and the detector's light-centre test depends on the glyph's area.
const strokes = { 1: [[[-2, -4], [1, -6], [1, 6]]], 2: [[[-4, -6], [4, -6], [4, 0], [-4, 0], [-4, 6], [4, 6]]],
  3: [[[-4, -6], [4, -6], [4, 6], [-4, 6]], [[-3, 0], [4, 0]]], 7: [[[-4, -6], [4, -6], [0, 6]]] }
function digit(ctx, number, x, y, colour) {
  ctx.strokeStyle = colour; ctx.lineWidth = 2.5; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt'
  for (const path of strokes[number]) { ctx.beginPath(); for (const [dx, dy] of path) ctx.lineTo(x + dx, y + dy); ctx.stroke() }
}
function picture({ distractors = false, rightColumn = false } = {}) {
  const canvas = createCanvas(600, 800), ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 600, 800)
  const centers = rightColumn ? [[65, 100], [65, 300], [325, 300]] : [[65, 100], [65, 300], [65, 500]]
  for (const [i, [x, y]] of centers.entries()) {
    ctx.fillStyle = i === 1 ? '#929292' : '#202020'; ctx.beginPath(); ctx.ellipse(x, y, 22, 12, 0, 0, Math.PI * 2); ctx.fill()
    digit(ctx, i + 1, x, y, 'white')
  }
  if (distractors) {
    ctx.fillStyle = '#111'; ctx.fillRect(45, 180, 42, 24); digit(ctx, 7, 66, 192, 'white')
    ctx.strokeStyle = 'black'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(65, 400, 22, 12, 0, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = 'black'; ctx.beginPath(); ctx.arc(65, 600, 4, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(45, 650, 350, 2)
  }
  return canvas
}
it('detects authored white numbers on dark/grey disks in reading order, including a second column', () => {
  const canvas = picture({ distractors: true, rightColumn: true })
  const found = detectCircles(canvas.getContext('2d').getImageData(0, 0, 600, 800), { lineHeight: 18 })
  expect(found).toHaveLength(3)
  expect(found.map((c) => [Math.round(c.bbox.x + c.bbox.width / 2), Math.round(c.bbox.y + c.bbox.height / 2)])).toEqual([[65, 100], [65, 300], [325, 300]])
})
it('binds detections to page text and creates an enlarged inverted glyph with white padding', async () => {
  const root = await temp(), path = join(root, 'page.png'); await writeFile(path, picture().toBuffer('image/png'))
  const page = { role: 'questions', pdfPage: 1, width: 600, height: 800, lines: [line('Complétez ici.', 100, 91), line('Écrivez là.', 100, 291), line('Transformez ceci.', 100, 491)] }
  const found = await pageCircles(path, page)
  expect(found).toHaveLength(3); expect(found.map((c) => c.order)).toEqual([1, 2, 3])
  const crop = await digitCrop(path, found[0]), image = await loadImage(crop)
  expect(image.height).toBeGreaterThanOrEqual(150)
  const canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0)
  expect([...ctx.getImageData(0, 0, 1, 1).data]).toEqual([255, 255, 255, 255])
  const values = ctx.getImageData(30, 30, image.width - 60, image.height - 60).data
  expect([...values].some((v, i) => i % 4 === 0 && v < 60)).toBe(true)
  await expect(pageCircles(path, { ...page, width: 601 })).rejects.toThrow('尺寸不符')
})
it('accepts only a digit OCR result, retaining unreadable/conflicting output for order fallback', () => {
  expect(digitNumber({ lines: [{ text: ' 3 ' }] })).toBe(3)
  expect(digitNumber({ lines: [{ text: '1' }, { text: '2' }] })).toBeNull()
  for (const text of ['.', '•', 'I', '2 3', '21', '0', '']) expect(digitNumber({ lines: [{ text }] })).toBeNull()
})
it('detects a numbered outline ellipse but ignores an empty ring and low-contrast paper noise', () => {
  const canvas = createCanvas(600, 800), ctx = canvas.getContext('2d')
  ctx.fillStyle = '#888'; ctx.fillRect(0, 0, 600, 800)
  for (const y of [100, 300]) {
    ctx.strokeStyle = '#111'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(65, y, 22, 12, 0, 0, Math.PI * 2); ctx.stroke()
  }
  digit(ctx, 2, 65, 100, '#111')
  ctx.fillStyle = '#818181'; ctx.beginPath(); ctx.ellipse(65, 500, 22, 12, 0, 0, Math.PI * 2); ctx.fill()
  digit(ctx, 3, 65, 500, '#888')
  const found = detectCircles(ctx.getImageData(0, 0, 600, 800), { lineHeight: 18 })
  expect(found).toHaveLength(1); expect(found[0].style).toBe('outline')
})

async function fixture() {
  const root = await temp(), to = join(root, 'source-content'), pdf = join(root, 'authored.pdf')
  await writeFile(pdf, fixturePdf())
  const options = { book: 'gp-intermediaire', to, questions: pdf, answers: pdf,
    openPdf: async () => ({ count: 1, close: async () => {}, text: async () => ({ lines: [] }) }),
    renderPage: async (_input, _n, output) => { await writeFile(output, picture().toBuffer('image/png')); return { width: 600, height: 800 } },
    recognize: async (input) => ({ width: 600, height: 800, lines: input.includes('/questions/')
      ? [line('EXERCICES', 300, 55), line('Complétez ici.', 100, 91), line('1. Le lac ___ .', 100, 130), line('Complétez là.', 100, 291), line('1. La forêt ___ .', 100, 330), line('Complétez ceci.', 100, 491), line('1. Le port ___ .', 100, 530), line('31', 500, 760, 25)]
      : [line('2. LE PAYSAGE. Exercices p. 31.', 50, 55), line('1. bleu.', 100, 91), line('1. verte.', 100, 291), line('1. calme.', 100, 491), line('5', 500, 760, 25)] }) }
  await renderBook(options); await recognizeBook(options)
  return { root, to, options, cache: cacheRoot(to, options.book) }
}
it('copies only verified caches to a distinct sample, detects and reads crops, then imports with persistent readback', async () => {
  const f = await fixture(), to = join(f.root, 'review'), options = { book: f.options.book, fromContent: f.to, to, count: 1 }
  const before = await readFile(join(f.cache, 'recognized.json'))
  expect((await prepareReviewSample(options)).exercisePages).toEqual([1])
  const cache = cacheRoot(to, options.book)
  await expect(importBook({ ...options, requireCircles: true })).rejects.toThrow('Vision 缓存')
  const detected = await detectBookCircles(options)
  expect(detected.pages.map((p) => p.markers.length)).toEqual([3, 3])
  let calls = 0
  const recognized = await recognizeBookCircles({ ...options, recognize: async (path) => { calls++; const n = path.match(/\/(\d+)\.png$/u)[1]; return { lines: n === '2' ? [] : [{ text: n }] } } })
  expect(calls).toBe(6)
  expect(recognized.pages[0].markers[1]).toMatchObject({ recognizedNumber: null, numberSource: 'order' })
  await recognizeBookCircles({ ...options, recognize: () => { throw new Error('completed crop cache must be reused') } })
  const result = await importBook({ ...options, requireCircles: true })
  expect(result.verified).toMatchObject({ exercises: 3, answers: 3, statistics: { paired: 3 } })
  const exercises = JSON.parse(await readFile(join(result.directory, 'exercises.json')))
  expect(exercises.map((e) => e.numberSource)).toEqual(['vision', 'order', 'vision'])
  expect(exercises.every((e) => !e.gradingEligible && e.accuracy === 'ocr')).toBe(true)
  const report = JSON.parse(await readFile(join(result.directory, 'report.json')))
  expect(report.circleRecognition[0]).toMatchObject({ detected: 3, recognized: 2, recognizedRatio: 2 / 3 })
  expect(report.exerciseCounts[0]).toMatchObject({ questionCircles: 3, answerCircles: 3, matched: true })
  expect(await readFile(join(f.cache, 'recognized.json'))).toEqual(before)
  await expect(prepareReviewSample({ ...options, to: f.to })).rejects.toThrow('相互包含')
  const manifestBefore = await readFile(join(result.directory, 'manifest.json'))
  await writeFile(join(cache, recognized.pages[0].markers[0].crop), 'changed')
  await expect(importBook({ ...options, requireCircles: true })).rejects.toThrow('裁图指纹不符')
  expect(await readFile(join(result.directory, 'manifest.json'))).toEqual(manifestBefore)
})
it('does not swallow a Vision failure or publish an incomplete recognition manifest', async () => {
  const f = await fixture(); await detectBookCircles(f.options)
  await expect(recognizeBookCircles({ ...f.options, recognize: () => { throw new Error('Vision unavailable') } })).rejects.toThrow('Vision unavailable')
  await expect(loadBookCircles(f.cache, JSON.parse(await readFile(join(f.cache, 'recognized.json'))), { required: true })).rejects.toThrow('Vision 缓存')
})
it('rejects a review CLI write aimed at the original sample before creating circle files', async () => {
  const f = await fixture()
  await expect(runReview1('detect', f.options)).rejects.toThrow('原小样只读')
  await expect(readFile(join(f.cache, 'circles/detected.json'))).rejects.toThrow()
})
it('selects by EXERCICES banner rather than parity and includes answer continuation pages', () => {
  const p = (pdfPage, texts) => ({ pdfPage, width: 600, height: 800, lines: texts.map((s, i) => ({ ...line(s, 50, 60 + i * 100), id: `${pdfPage}-${i}` })) })
  const qs = [p(1, ['LE JARDIN']), p(2, ['EXERCICES']), p(3, ['E X E R C I C E S']), p(4, ['EXERCICES'])]
  qs.forEach((q) => q.lines.push(line(String(q.pdfPage + 20), 500, 760, 25)))
  const as = [p(1, ['Exercices p. 22', '1. ici']), p(2, ['suite', 'Exercices p. 23', '1. là']), p(3, ['suite', 'Exercices p. 90'])]
  const selected = selectSample(qs, as, 2)
  expect(selected.exercisePages).toEqual([2, 3]); expect(selected.answerPages).toEqual([1, 2, 3])
  expect(selected.evidence[0].exerciseBanner).toBe(false)
  expect(() => selectSample(qs, as, 10)).toThrow('不足 10')
  expect(() => selectSample(qs, [p(1, ['Exercices p. 22'])], 2)).toThrow('缺少对应题目页')
})
