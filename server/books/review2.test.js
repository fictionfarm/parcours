// @vitest-environment node
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { seedCaches, runReview2 } from '../../scripts/content/books/run-review2.mjs'
import { cacheRoot, renderBook, recognizeBook } from '../../scripts/content/books/prepare.mjs'
import { importBook, verifyBook } from '../../scripts/content/books/import.mjs'
import { readJson, fileHash } from '../../scripts/content/books/storage.mjs'
import { fixturePdf } from '../../scripts/content/ocr/fixture.mjs'
import { runBlindCheck } from '../../scripts/content/books/blind-check.mjs'

const roots = []
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'books-review2-')); roots.push(root)
  const input = join(root, 'input'); await mkdir(input)
  const q = join(input, 'q.pdf'), a = join(input, 'a.pdf'); await writeFile(q, fixturePdf()); await writeFile(a, fixturePdf())
  const to = join(root, 'source'), output = join(root, 'target'), c = createCanvas(600, 800), ctx = c.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 600, 800); ctx.fillStyle = '#555'; ctx.fillRect(190, 126, 90, 2)
  const options = { book: 'gp-intermediaire', questions: q, answers: a, to, pages: '1,3', answerPages: '1',
    openPdf: async (p) => ({ count: p === q ? 3 : 2, close: async () => {}, text: async () => ({ lines: [] }) }),
    renderPage: async (_p, _n, dest) => { await writeFile(dest, c.toBuffer('image/png')); return { width: 600, height: 800 } },
    recognize: async (path) => {
      const page = Number(/\/(\d+)\.png$/u.exec(path)[1]), isAnswer = path.includes('/answers/')
      const line = (text, y, width = 300) => ({ text, bbox: { x: 40, y, width, height: 20 }, confidence: 1 })
      return { width: 600, height: 800, lines: isAnswer ? [line(`Chapitre 1 LES VILLES. Exercices p. ${page + 40}`, 35), line('① 1. Lille.', 100), line(String(page), 760)]
        : [line('EXERCICES', 30), line('① Complétez.', 60), line('1. Je vais à', 110, 140), line(String(page + 40), 760)] }
    } }
  await renderBook(options); await recognizeBook(options)
  return { root, to, output, options }
}
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }) })

it('reuses sparse old page caches during full rendering/recognition without writing sources', async () => {
  const f = await fixture(), sourceCache = cacheRoot(f.to, f.options.book), original = await readFile(join(sourceCache, 'recognized.json'), 'utf8')
  const copy = await seedCaches({ book: f.options.book, to: f.output, fromContent: [f.to] }); expect(copy.filesCopied).toBe(9)
  const renderer = vi.fn(f.options.renderPage), recognizer = vi.fn(f.options.recognize)
  const next = { ...f.options, to: f.output, pages: undefined, answerPages: undefined, renderPage: renderer, recognize: recognizer, alignItems: true }
  await renderBook(next); await recognizeBook(next)
  expect(renderer).toHaveBeenCalledTimes(2); expect(recognizer).toHaveBeenCalledTimes(2)
  const result = await importBook(next)
  expect(result.verified.itemStatistics).toMatchObject({ exercises: 3, answerFound: 2, 'items-aligned': 2, 'items-partial': 1 })
  const es = await readJson(join(result.directory, 'exercises.json'))
  expect(es[0].items[0].blanks).toBe(0); expect(es[0].itemAlignment.items[0].blanks).toBe(1)
  expect(es[0].gradingEligible).toBe(false); expect((await verifyBook(result.directory)).itemStatistics).toEqual(result.verified.itemStatistics)
  const report = await readJson(join(result.directory, 'report.json'))
  expect(report.problemSummary['answer-key-missing'].examples[0].images[0]).toContain('pages/3.png')
  expect(await readFile(join(sourceCache, 'recognized.json'), 'utf8')).toBe(original)
  const again = await seedCaches({ book: f.options.book, to: f.output, fromContent: [f.to] }); expect(again.filesCopied).toBe(0)
  await expect(runReview2('verify', { to: f.output, book: f.options.book })).rejects.toThrow('整书 270 页')
})
it('validates source hashes before copying and refuses overlapping/protected destinations', async () => {
  const f = await fixture(), source = cacheRoot(f.to, f.options.book), m = await readJson(join(source, 'recognized.json'))
  const text = join(source, m.documents.questions.pages[0].text), original = await fileHash(text)
  await expect(seedCaches({ book: f.options.book, to: f.to, fromContent: [f.to] })).rejects.toThrow('相互包含')
  await expect(seedCaches({ book: f.options.book, to: join(f.root, 'private-data/out'), fromContent: [f.to] })).rejects.toThrow('只读')
  expect(await fileHash(text)).toBe(original)
  await writeFile(text, '{}')
  await expect(seedCaches({ book: f.options.book, to: f.output, fromContent: [f.to] })).rejects.toThrow('源页元数据不符')
  await expect(readFile(join(cacheRoot(f.output, f.options.book), m.documents.questions.pages[0].image))).rejects.toThrow()
})
it('requires a full review-2 import before the paid blind-check CLI runs', async () => {
  const f = await fixture(); await importBook({ ...f.options, alignItems: true })
  const complete = vi.fn()
  await expect(runBlindCheck({ to: f.to, book: f.options.book, complete })).rejects.toThrow('整书导入')
  expect(complete).not.toHaveBeenCalled()
})
