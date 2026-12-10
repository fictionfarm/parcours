// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Writable } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { renderBook, recognizeBook, cacheRoot } from '../../scripts/content/books/prepare.mjs'
import { importBook, verifyBook } from '../../scripts/content/books/import.mjs'
import { openPdf } from '../../scripts/content/books/pdf.mjs'
import { outputRoot } from '../../scripts/content/books/storage.mjs'
import { selectPages } from '../../scripts/content/books/catalog.mjs'
import { fixturePdf } from '../../scripts/content/ocr/fixture.mjs'
import { createBookRoutes } from './index.mjs'

const roots = []
async function temporary() { const root = await mkdtemp(join(tmpdir(), 'parcours-books-test-')); roots.push(root); return root }
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const line = (text, y) => ({ text, bbox: { x: 40, y, width: 300, height: 18 }, confidence: 0.91 })

async function fixture() {
  const root = await temporary(), source = join(root, 'source'), to = join(root, 'content')
  await mkdir(source)
  const questions = join(source, 'questions.pdf'), answers = join(source, 'answers.pdf')
  await writeFile(questions, fixturePdf()); await writeFile(answers, fixturePdf())
  const options = { book: 'gp-intermediaire', from: source, questions, answers, to,
    openPdf: async (path) => ({ count: path === questions ? 2 : 1, close: async () => {}, text: async () => ({ lines: [] }) }),
    renderPage: async (input, pdfPage, output) => { await writeFile(output, `authored-png-placeholder:${input === questions ? 'questions' : 'answers'}:${pdfPage}`); return { width: 600, height: 800 } },
    recognize: async (image) => {
      const marker = await readFile(image, 'utf8')
      const lines = marker.includes(':answers:') ? [line('2. LA RIVIÈRE. Exercices p. 31.', 35), line('① 1. près du village. – 2. sous le pont.', 100), line('Exercices p. 32', 220), line('① 1. ici.', 260), line('5', 760)]
        : marker.endsWith(':1') ? [line('2 LA RIVIÈRE', 30), line('① Complétez les phrases.', 70), line('1. La rivière passe ____ .', 110), line('2. Le canot est ____ .', 140), line('② Continuez librement.', 230), line('1. Le canot ___ .', 270), line('31 • trente et un', 760)]
          : [line('LA RIVIÈRE', 30), line('① Complétez les phrases.', 70), line('1. Le banc est ____ .', 110), line('32', 760)]
      return { width: 600, height: 800, confidence: 0.91, lines }
    } }
  return { root, to, source, options }
}
async function imported() { const f = await fixture(); await renderBook(f.options); await recognizeBook(f.options); const result = await importBook(f.options); return { ...f, result } }

it('runs authored OCR fixtures through render, recognition, import, pairing and persistence readback, then repeats identically', async () => {
  const f = await imported(), dir = f.result.directory
  expect(f.result.verified).toMatchObject({ exercises: 3, answers: 2, statistics: { paired: 2, free: 1 } })
  expect(f.result.manifest.printedPageOffset.offset).toBe(30)
  const ex = JSON.parse(await readFile(join(dir, 'exercises.json'), 'utf8'))
  expect(ex.every((e) => e.accuracy === 'ocr' && e.gradingEligible === false)).toBe(true)
  expect(ex.every((e) => ['closed', 'open'].includes(e.answerType) && Array.isArray(e.answerTypeReasons))).toBe(true)
  expect(ex.find((e) => e.kind === 'free').answerType).toBe('open')
  expect(ex[0].sourceRef).toMatchObject({ kind: 'book', id: 'gp-intermediaire', page: 31 })
  const before = await readFile(join(dir, 'manifest.json'), 'utf8')
  await renderBook({ ...f.options, renderPage: () => { throw new Error('render cache should be used') } })
  await recognizeBook({ ...f.options, recognize: () => { throw new Error('OCR cache should be used') } })
  await importBook(f.options)
  expect(await readFile(join(dir, 'manifest.json'), 'utf8')).toBe(before)
  expect((await verifyBook(dir)).statistics.paired).toBe(2)
})
it('keeps the published book intact if a cache is tampered with or a different sample tries to replace it', async () => {
  const f = await imported(), before = await readFile(join(f.result.directory, 'manifest.json'), 'utf8')
  const cache = cacheRoot(f.to, f.options.book), manifest = JSON.parse(await readFile(join(cache, 'recognized.json'), 'utf8'))
  const text = join(cache, manifest.documents.questions.pages[0].text)
  await writeFile(text, '{}')
  await expect(importBook(f.options)).rejects.toThrow('缓存指纹不符')
  expect(await readFile(join(f.result.directory, 'manifest.json'), 'utf8')).toBe(before)
  await renderBook({ ...f.options, pages: '2' }); await recognizeBook(f.options)
  await expect(importBook(f.options)).rejects.toThrow('不同页范围')
  expect(await readFile(join(f.result.directory, 'manifest.json'), 'utf8')).toBe(before)
})
it('refuses stale recognition after a changed render selection', async () => {
  const f = await imported()
  await renderBook({ ...f.options, pages: '1' })
  await expect(importBook(f.options)).rejects.toThrow('当前渲染批次不符')
})
it('extracts a real authored PDF text layer and bypasses Vision for that page', async () => {
  const root = await temporary(), path = join(root, 'author.pdf'); await writeFile(path, fixturePdf())
  const pdf = await openPdf(path)
  try {
    const text = await pdf.text(1, { width: 700, height: 300 })
    expect(text.lines.map((l) => l.text).join(' ')).toContain('Bonjour le jardin.')
    expect(text.lines.every((l) => l.accuracy === 'original' && l.bbox.width > 0)).toBe(true)
  } finally { await pdf.close() }
  const options = { book: 'entrainez-delf-b2', questions: path, answers: path, to: join(root, 'out'),
    renderPage: async (_input, _page, output) => { await writeFile(output, 'authored-png'); return { width: 700, height: 300 } },
    recognize: () => { throw new Error('Vision must not run for a text layer') } }
  await renderBook(options)
  const recognized = await recognizeBook(options)
  const entry = recognized.documents.questions.pages[0]
  const result = JSON.parse(await readFile(join(cacheRoot(options.to, options.book), entry.text), 'utf8'))
  expect(result.origin).toBe('pdf-text-layer')
  expect(result.accuracy).toBe('original')
})
it('validates page ranges instead of silently skipping invalid pages', () => {
  expect(selectPages('1-3,5,3', 5)).toEqual([1, 2, 3, 5])
  for (const value of ['0', '2-1', '6', 'x', '1,']) expect(() => selectPages(value, 5)).toThrow()
})
it('protects sources, real profiles and symlinked output directories', async () => {
  const f = await fixture()
  await expect(renderBook({ ...f.options, to: join(f.source, 'output') })).rejects.toThrow('相互包含')
  for (const name of ['private-data/content', 'Parcours-Trial/content', 'Library/Application Support/Parcours/content']) await expect(outputRoot(join(f.root, name))).rejects.toThrow('只读')
  await mkdir(f.to); await symlink(f.to, join(f.root, 'alias'))
  await expect(renderBook({ ...f.options, to: join(f.root, 'alias') })).rejects.toThrow('符号链接')
})
it('catches missing published files during independent verification', async () => {
  const f = await imported()
  await rm(join(f.result.directory, 'pages/1.png'))
  await expect(verifyBook(f.result.directory)).rejects.toThrow()
})

async function request(handler, path, method = 'GET', range) {
  const chunks = [], response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers; response.headersSent = true }
  const handled = await handler({ url: path, method, headers: range ? { range } : {} }, new URL(path, 'http://localhost'), response)
  return { handled, status: response.status, headers: response.headers, body: Buffer.concat(chunks).toString() }
}
it('serves only the exported read-only routes, with PDF-order question and answer pages', async () => {
  const f = await imported(), handler = createBookRoutes({ directory: f.to })
  const inventory = await request(handler, '/api/books')
  expect(JSON.parse(inventory.body)[0]).toMatchObject({ id: 'gp-intermediaire', gradingEligible: false })
  for (const route of ['manifest', 'exercises', 'answers', 'pages/1', 'pages/1?document=answers']) expect((await request(handler, `/api/books/gp-intermediaire/${route}`)).status).toBe(200)
  expect((await request(handler, '/api/books/gp-intermediaire/pages/1')).headers['Content-Type']).toBe('image/png')
  expect((await request(handler, '/api/books/gp-intermediaire/pages/1?document=answers')).body).toContain(':answers:1')
  expect((await request(handler, '/api/books/gp-intermediaire/pages/31')).status).toBe(404)
  expect((await request(handler, '/api/books', 'POST')).status).toBe(405)
  expect((await request(handler, '/api/books', 'HEAD')).body).toBe('')
  expect((await request(handler, '/api/books/gp-intermediaire/manifest', 'HEAD')).body).toBe('')
  const partial = await request(handler, '/api/books/gp-intermediaire/pages/1', 'GET', 'bytes=0-7')
  expect(partial.status).toBe(206); expect(partial.body).toBe('authored')
  expect((await request(handler, '/api/books/gp-intermediaire/pages/1', 'GET', 'bytes=999999-')).status).toBe(416)
  expect((await request(handler, '/api/bookstore')).handled).toBe(false)
  expect((await request(handler, '/api/books/gp-intermediaire/text/1')).status).toBe(404)
})
it('lists a missing library as empty without creating it', async () => {
  const root = await temporary(), handler = createBookRoutes({ directory: root })
  expect((await request(handler, '/api/books')).body).toBe('[]')
  await expect(readFile(join(root, 'books/manifest.json'))).rejects.toThrow()
})
it.each(['/api/books/../secret', '/api/books/gp-intermediaire/pages/%2e%2e', '/api/books/gp-intermediaire/pages/%252e', '/api/books/gp-intermediaire/pages/a%5cb', '/api/books/gp-intermediaire/pages/%00', '/api/books/gp-intermediaire/pages/%zz'])('rejects traversal or malformed path %s', async (path) => {
  expect((await request(createBookRoutes({ directory: await temporary() }), path)).status).toBe(400)
})
it('rejects symlinks at both a leaf and an intermediate directory', async () => {
  const f = await imported(), handler = createBookRoutes({ directory: f.to }), dir = f.result.directory
  await symlink(join(dir, 'pages/1.png'), join(dir, 'pages/9.png'))
  expect((await request(handler, '/api/books/gp-intermediaire/pages/9')).status).toBe(400)
  await rm(join(dir, 'answer-pages'), { recursive: true }); await symlink(join(dir, 'pages'), join(dir, 'answer-pages'))
  expect((await request(handler, '/api/books/gp-intermediaire/pages/1?document=answers')).status).toBe(400)
})
