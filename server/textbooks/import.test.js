// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { importTextbook } from '../../scripts/content/textbooks/import.mjs'
import { validateManifest, validateOutput } from '../../scripts/content/textbooks/manifest.mjs'
import { fixturePdf } from '../../scripts/content/ocr/fixture.mjs'
import { createTextbookRoutes, parseRange } from './index.mjs'

const roots = []
async function temporary() {
  await mkdir(resolve('tmp'), { recursive: true })
  const root = await mkdtemp(resolve('tmp/textbook-test-')); roots.push(root); return root
}
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }) })

async function put(root, path, data) { const full = join(root, path); await mkdir(join(full, '..'), { recursive: true }); await writeFile(full, data) }
const html = (page, body) => `<html><head><meta name="viewport" content="width=600,height=800"><link rel="stylesheet" href="css/page.css"><style>.t{position:absolute;width:4000px}.fs{font-size:20px}.h{height:20px}.x{left:20px}.y1{bottom:700px}.y2{bottom:670px}.yf{bottom:10px}</style><script>alert('authored fixture')</script></head><body onload="alert(1)">${body}<div class="t fs h x yf">${page}</div><img class="bi" style="width:600px;height:800px" src="images/background.png"><img class="bi" style="left:30px;top:200px;width:120px;height:90px" src="images/one.png"></body></html>`

async function epubFixture() {
  const root = await temporary(), source = join(root, 'source'), to = join(root, 'content')
  await put(source, 'OEBPS/package.opf', '<package><metadata><title>Un livre inventé</title></metadata><manifest><item id="p1" href="page1.xhtml"/><item id="p2" href="page2.xhtml"/><item id="extra" href="assets/ud-conso/page3.xhtml"/></manifest><spine><itemref idref="p1"/><itemref idref="p2"/><itemref idref="extra"/></spine></package>')
  await put(source, 'OEBPS/nav.xhtml', '<nav><a href="page1.xhtml">Unité 1 - Le jardin</a><a href="page1.xhtml">Situation 1</a><a href="page2.xhtml">Transcriptions des audios</a></nav>')
  await put(source, 'META-INF/ressources.xml', '<ressources><ressource id="audio1" type="audio" href="assets/sound/fixture_piste_001.mp3" lien-page="Page_1"><titre>Piste 1</titre></ressource></ressources>')
  await put(source, 'OEBPS/page1.xhtml', html(1, '<div class="t fs h x y1">Bonjour au jardin.</div><section id="audio1" class="appelmedia" style="left:25px;top:100px;width:30px;height:30px"><audio src="assets/sound/fixture_piste_001.mp3"></audio></section>'))
  await put(source, 'OEBPS/page2.xhtml', html(2, '<div class="t fs h x y1">Piste 1 Activité 1 .... p. 1</div><div class="t fs h x y2">Le jardin est ouvert.</div>'))
  await put(source, 'OEBPS/css/page.css', 'body { background-image:url(../images/one.png) }')
  await put(source, 'OEBPS/images/one.png', Buffer.from('authored-image-placeholder'))
  await put(source, 'OEBPS/images/background.png', Buffer.from('authored-background-placeholder'))
  await put(source, 'OEBPS/assets/sound/fixture_piste_001.mp3', '0123456789')
  return { root, source, to, options: { book: 'latelier-b2', from: source, to, noAsr: true } }
}

async function request(handler, path, { method = 'GET', range } = {}) {
  const chunks = [], response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers; response.headersSent = true }
  const handled = await handler({ url: path, method, headers: range ? { range } : {} }, new URL(path, 'http://localhost'), response)
  return { handled, status: response.status, headers: response.headers, text: Buffer.concat(chunks).toString() }
}

it('imports a source-free fixture, validates output, preserves overrides and repeats byte-identically', async () => {
  const f = await epubFixture()
  await put(f.to, 'overrides/keep.json', '{"user":"keep"}')
  const first = await importTextbook(f.options)
  expect(validateManifest(first.manifest)).toEqual([])
  expect(validateManifest({ ...first.manifest, review: { ...first.manifest.review, joined: 'claude-reviewed' } })).toEqual([])
  expect(validateManifest({ ...first.manifest, review: { ...first.manifest.review, joined: 'approved' } })).toContain('缺少拼接人工验收状态')
  expect(first.manifest.pages.map((p) => [p.page, p.order])).toEqual([[1, 1], [2, 2]])
  expect(first.manifest.statistics).toMatchObject({ audio: 1, video: 0, transcripts: 1 })
  const before = await readFile(join(first.directory, 'manifest.json'), 'utf8'), report = await readFile(join(first.directory, 'report.md'), 'utf8')
  const page = await readFile(join(first.directory, 'pages/1.html'), 'utf8')
  expect(page).not.toMatch(/<script|onload=/u)
  expect(page).toContain('/api/textbooks/latelier-b2/assets/images/one.png')
  expect(page).toContain('/api/textbooks/latelier-b2/assets/images/background.png')
  expect(await readFile(join(first.directory, 'assets/images/background.png'), 'utf8')).toBe('authored-background-placeholder')
  expect(page).toContain('/api/textbooks/latelier-b2/media/fixture_piste_001.mp3')
  expect(JSON.parse(await readFile(join(first.directory, 'text/1.json'), 'utf8')).images).toEqual([{ src: '/api/textbooks/latelier-b2/assets/images/one.png', bbox: { x: 30, y: 200, width: 120, height: 90 } }])
  expect(first.manifest.media[0].locations[0].bbox).toEqual({ x: 25, y: 100, width: 30, height: 30 })
  await importTextbook(f.options)
  expect(await readFile(join(first.directory, 'manifest.json'), 'utf8')).toBe(before)
  expect(await readFile(join(first.directory, 'report.md'), 'utf8')).toBe(report)
  expect(await readFile(join(f.to, 'overrides/keep.json'), 'utf8')).toBe('{"user":"keep"}')
})

it('keeps an existing book intact after a failed reimport or an attempted partial overwrite', async () => {
  const f = await epubFixture(), first = await importTextbook(f.options)
  const before = await readFile(join(first.directory, 'manifest.json'), 'utf8')
  await expect(importTextbook({ ...f.options, pages: '1' })).rejects.toThrow('不能覆盖完整教材')
  await put(f.source, 'OEBPS/page2.xhtml', '<div class="t">broken footer</div>')
  await rm(join(f.source, 'OEBPS/assets/sound/fixture_piste_001.mp3'))
  await expect(importTextbook(f.options)).rejects.toThrow()
  expect(await readFile(join(first.directory, 'manifest.json'), 'utf8')).toBe(before)
})

it('rejects output within input and refuses symlinked import destinations', async () => {
  const f = await epubFixture()
  await expect(importTextbook({ ...f.options, to: join(f.source, 'output') })).rejects.toThrow('相互包含')
  await mkdir(f.to, { recursive: true }); await symlink(f.to, join(f.root, 'alias'))
  await expect(importTextbook({ ...f.options, to: join(f.root, 'alias') })).rejects.toThrow('符号链接')
})

it('catches missing output files before publication', async () => {
  const f = await epubFixture(), result = await importTextbook(f.options)
  await rm(join(result.directory, 'text/1.json'))
  await expect(validateOutput(result.directory, result.manifest)).rejects.toThrow('文件缺失')
})

it('serves empty inventory, read-only endpoints, pages, text, transcripts and assets', async () => {
  const f = await epubFixture(), handler = createTextbookRoutes({ directory: f.to })
  expect(JSON.parse((await request(handler, '/api/textbooks')).text)).toEqual([])
  await importTextbook(f.options)
  expect(JSON.parse((await request(handler, '/api/textbooks')).text)[0].id).toBe('latelier-b2')
  expect((await request(handler, '/api/textbooks/latelier-b2/manifest')).status).toBe(200)
  const page = await request(handler, '/api/textbooks/latelier-b2/pages/1')
  expect(page.headers['Content-Security-Policy']).toContain("default-src 'none'")
  for (const directive of ["script-src 'none'", "connect-src 'none'", "frame-ancestors 'self'"]) expect(page.headers['Content-Security-Policy']).toContain(directive)
  expect(page.text).toContain('Bonjour au jardin.')
  expect(JSON.parse((await request(handler, '/api/textbooks/latelier-b2/text/1')).text).sourceRef.page).toBe(1)
  expect(JSON.parse((await request(handler, '/api/textbooks/latelier-b2/transcripts')).text)).toHaveLength(1)
  expect((await request(handler, '/api/textbooks/latelier-b2/assets/css/page.css')).text).toContain('/api/textbooks/latelier-b2/assets/images/one.png')
  expect((await request(handler, '/api/textbooks', { method: 'POST' })).status).toBe(405)
})

it.each([['bytes=2-5', 206, '2345'], ['bytes=8-', 206, '89'], ['bytes=-3', 206, '789'], ['bytes=0-99', 206, '0123456789'], ['bytes=10-', 416, ''], ['bytes=0-1,3-4', 416, '']])('streams byte range %s', async (range, status, body) => {
  const f = await epubFixture(); await importTextbook(f.options)
  const result = await request(createTextbookRoutes({ directory: f.to }), '/api/textbooks/latelier-b2/media/fixture_piste_001.mp3', { range })
  expect(result.status).toBe(status); expect(result.text).toBe(body)
  expect(result.headers['Accept-Ranges']).toBe('bytes')
  if (status === 206) expect(result.headers['Content-Range']).toMatch(/^bytes \d+-\d+\/10$/u)
})

it('supports HEAD without streaming a body', async () => {
  const f = await epubFixture(); await importTextbook(f.options)
  const response = await request(createTextbookRoutes({ directory: f.to }), '/api/textbooks/latelier-b2/media/fixture_piste_001.mp3', { method: 'HEAD', range: 'bytes=2-5' })
  expect(response.text).toBe(''); expect(response.headers['Content-Length']).toBe('4')
})

it.each(['/api/textbooks/../secrets', '/api/textbooks/latelier-b2/media/%2e%2e/manifest.json', '/api/textbooks/latelier-b2/assets/%252e%252e/secret.css', '/api/textbooks/latelier-b2/assets/a%5cb.css', '/api/textbooks/latelier-b2/assets/%00.css'])('rejects traversal %s before reading files', async (path) => {
  const result = await request(createTextbookRoutes({ directory: await temporary() }), path)
  expect(result.status).toBe(400)
})

it('rejects leaf and intermediate symlinks, even pointing inside a book', async () => {
  const f = await epubFixture(), imported = await importTextbook(f.options), handler = createTextbookRoutes({ directory: f.to })
  await symlink(join(imported.directory, 'media/fixture_piste_001.mp3'), join(imported.directory, 'media/alias.mp3'))
  expect((await request(handler, '/api/textbooks/latelier-b2/media/alias.mp3')).status).toBe(400)
  await symlink(join(imported.directory, 'assets/css'), join(imported.directory, 'assets/alias'))
  expect((await request(handler, '/api/textbooks/latelier-b2/assets/alias/page.css')).status).toBe(400)
})

it('parses ranges without overflow or empty suffixes', () => {
  for (const r of ['bytes=-0', 'bytes=-', 'bytes=9007199254740992-', 'items=1-2']) expect(parseRange(r, 10)).toBeNull()
  expect(parseRange(undefined, 10)).toBeUndefined()
})

it.each([
  { printed: 'Le jardin est vert.', asr: 'Le jardin est ouvert.', agreement: 0.75 },
  { printed: 'Nous allons visiter un grand jardin dans notre ville avec nos amis demain matin et prendre des photos pour notre famille.', asr: 'Exercice 2, page 14.', agreement: 0 },
])('runs the scan pipeline with injected OCR/Whisper and retains short ASR for review ($asr)', async ({ printed, asr, agreement }) => {
  const root = await temporary(), pdf = join(root, 'authored.pdf'), audio = join(root, 'audio'), to = join(root, 'out'), toc = join(root, 'toc.json')
  await writeFile(pdf, fixturePdf()); await put(audio, 'fixture_piste_01.mp3', 'synthetic-audio')
  await writeFile(toc, JSON.stringify({ book: 'latelier-a2', units: [{ unit: '1', title: 'Le jardin', startPage: 6, endPage: 19 }], printedPageOffset: { rule: 'printed = pdfPage - 2', validFromPdfPage: 3 }, transcripts: { startPdfPage: 162, startPrintedPage: 160 } }))
  const rendered = new Map()
  const l = (text, y) => ({ text, bbox: { x: 20, y, width: 250, height: 20 }, confidence: 0.9, accuracy: 'ocr' })
  const ocr = {
    pdfInfo: async () => ({ pageCount: 172 }),
    renderPage: async (_pdf, page, output) => { await writeFile(output, 'synthetic-png'); rendered.set(output, page); return { width: 600, height: 800 } },
    recognize: async (path) => {
      const page = rendered.get(path)
      const lines = page === 3 ? [l('Unité 1 Jardin .... p. 6', 20)] : page === 8 ? [l('Unité 1 Jardin', 20)] : [l('Piste 1 Activité 1 .... p. 6', 20), l(printed, 55)]
      return { width: 600, height: 800, confidence: 0.9, lines: [...lines, l(String(page - 2), 760)] }
    },
  }
  const result = await importTextbook({ book: 'latelier-a2', from: pdf, audio, to, toc, pages: '3,8,162', ocr, transcribe: async () => ({ segmentation: 'chunked-v2', text: asr, truncated: false }) })
  expect(result.manifest.units.map((u) => u.unit)).toEqual(['1'])
  expect(result.manifest.review.toc).toBe('claude-reviewed')
  expect(result.manifest.pages.map((p) => p.page)).toEqual([1, 6, 160])
  const transcripts = JSON.parse(await readFile(join(result.directory, 'transcripts.json'), 'utf8'))
  expect(transcripts[0]).toMatchObject({ piste: 1, page: 6, agreement, accuracy: 'ocr' })
  expect(transcripts[0].tokens.at(-1).accuracy).toBe('ocr')
  expect(result.manifest.asrSegmentation).toBe('chunked-v2')
  expect(transcripts[0].gradingEligible).toBe(false)
  if (!agreement) expect(transcripts[0].review).toBe('asr-shorter-than-print')
  expect(JSON.parse(await readFile(join(result.directory, 'review/transcripts.json'), 'utf8'))).toEqual([])
  expect(result.manifest.media[0].sourceRef).toMatchObject({ unit: '1', page: 6 })
})

it('imports a missing EPUB excerpt through layout/ASR verification and quarantines it when ASR is disabled', async () => {
  const f = await epubFixture()
  const lines = ['Dans le jardin, une lumière apparaît.', 'Nous regardons les feuilles danser.', 'Le vent chante une chanson lente.']
  await put(f.source, 'OEBPS/page1.xhtml', html(1, lines.map((text, i) => `<div class="t fs h x" style="bottom:${620 - i * 30}px">${text}</div>`).join('') + '<section id="audio1" class="appelmedia" style="left:25px;top:100px;width:30px;height:30px"></section>'))
  await put(f.source, 'OEBPS/page2.xhtml', html(2, ''))
  await put(f.source, 'OEBPS/nav.xhtml', '<nav><a href="page1.xhtml">Unité 1 - Le jardin</a><a href="page1.xhtml">L’extrait</a><a href="page2.xhtml">Transcriptions des audios</a></nav>')
  const options = { ...f.options, noAsr: false, transcribe: async () => ({ segmentation: 'chunked-v2', text: lines.join(' ') }) }
  const result = await importTextbook(options)
  const transcripts = JSON.parse(await readFile(join(result.directory, 'transcripts.json'), 'utf8'))
  expect(transcripts).toHaveLength(1)
  expect(transcripts[0]).toMatchObject({ accuracy: 'joined', origin: 'page-excerpt', agreement: 1, review: 'pending-human-review' })
  expect(result.manifest.glyphs).toMatchObject({ inWords: 0, standalone: 0 })
  expect(await readFile(join(result.directory, 'report.md'), 'utf8')).toContain('页面原文与转写核对')
  await importTextbook({ ...options, noAsr: true })
  expect(JSON.parse(await readFile(join(result.directory, 'transcripts.json'), 'utf8'))).toEqual([])
  expect(JSON.parse(await readFile(join(result.directory, 'review/transcripts.json'), 'utf8'))[0].reason).toBe('asr-not-run')
})

it('pairs workbook audio by content, parses only its answers section and withholds page links without ASR', async () => {
  const root = await temporary(), pdf = join(root, 'authored.pdf'), audio = join(root, 'audio'), to = join(root, 'out'), toc = join(root, 'toc.json')
  await writeFile(pdf, fixturePdf()); await put(audio, 'fixture_piste_003.mp3', 'synthetic-audio')
  await writeFile(toc, JSON.stringify({ book: 'latelier-a1-cahier', units: [{ unit: '1', title: 'Le jardin', startPage: 2, endPage: 5 }], printedPageOffset: { rule: 'printed = order + 1', validFromOrder: 1 }, answers: { startPrintedPage: 6, endPrintedPage: 9 }, transcripts: { startPrintedPage: 10, endPrintedPage: 13 } }))
  const rendered = new Map(), l = (text, y) => ({ text, bbox: { x: 30, y, width: 230, height: 20 }, confidence: 1, accuracy: 'ocr' })
  const ocr = {
    pdfInfo: async () => ({ pageCount: 6 }),
    renderPage: async (_pdf, page, output, { half }) => { await writeFile(output, 'synthetic-png'); rendered.set(output, page * 2 - (half === 'left' ? 1 : 0)); return {} },
    recognize: async (path) => {
      const order = rendered.get(path), body = order === 2 ? [l('Corrigés p. 6', 120), l('Transcriptions p. 10', 150)] : order === 5 ? [l('CORRIGÉS', 40), l('Unité 1', 80), l('Activité 1 .... p. 4', 110), l('Une réponse inventée.', 140)] : order === 9 ? [l('Transcriptions', 40), l('Unité 1', 80), l('Piste 2 Activité 1 p. 4', 110), l('Les oiseaux reviennent au jardin.', 140)] : []
      return { width: 600, height: 800, confidence: 1, lines: [...body, l(`${order + 1}`, 720)] }
    },
  }
  const options = { book: 'latelier-a1-cahier', from: pdf, audio, to, toc, ocr, transcribe: async () => ({ segmentation: 'chunked-v2', text: 'Les oiseaux reviennent au jardin.' }) }
  const result = await importTextbook(options)
  expect(result.manifest.pairing.offsets).toEqual({ 1: 1 })
  expect(result.manifest.transcripts[0]).toMatchObject({ piste: 2, mediaPiste: 3, page: 4, accuracy: 'ocr-verified' })
  expect(result.manifest.statistics.answers).toBe(1)
  const issues = JSON.parse(await readFile(join(result.directory, 'review/issues.json')))
  expect(issues.some((i) => i.type === 'answer-unresolved')).toBe(false)
  await importTextbook({ ...options, noAsr: true })
  const manifest = JSON.parse(await readFile(join(result.directory, 'manifest.json')))
  expect(manifest.transcripts).toEqual([]); expect(manifest.media[0].page).toBeNull()
})
