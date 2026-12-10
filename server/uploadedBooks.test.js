// @vitest-environment node
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { bookSourceHash, createUploadedBookRoutes, createUploadedBooks, MAX_BOOK_BYTES, parseBook, parseEpub, stripEpubFrontMatter, uploadedBooksDirectory } from './uploadedBooks.mjs'

// Every book here is written for this test; no real book is read.
const made = []
const folder = () => { const root = mkdtempSync(join(tmpdir(), 'parcours-books-')); made.push(root); return join(root, 'library', 'books') }
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

const PARAGRAPHS = [
  'Le matin, Claire ouvre la fenêtre et regarde la rue encore vide.',
  'Elle prépare un café, puis elle relit la lettre arrivée la veille.',
  'À midi, elle décide enfin de répondre à son frère.',
]

/** A zip written by hand: stored and deflated entries, central directory, end record. */
function zip(files) {
  const locals = [], centrals = []
  let offset = 0
  for (const [name, text, store] of files) {
    const data = Buffer.from(text), body = store ? data : deflateRawSync(data), nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(store ? 0 : 8, 8)
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(store ? 0 : 8, 10)
    central.writeUInt32LE(crc32(data), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, body); centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + body.length
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}
const chapter = (title, paragraphs) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}</body></html>`
function epub() {
  return zip([
    ['mimetype', 'application/epub+zip', true],
    ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Une journée de Claire</dc:title><dc:creator>Auteur Inventé</dc:creator></metadata>
      <manifest><item id="c2" href="text/deux.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/un.xhtml" media-type="application/xhtml+xml"/><item id="css" href="style.css" media-type="text/css"/></manifest>
      <spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`],
    // Written in the reverse of reading order: the spine, not the zip, decides.
    ['OEBPS/text/deux.xhtml', chapter('Deux', [PARAGRAPHS[2]])],
    ['OEBPS/text/un.xhtml', chapter('Un', [PARAGRAPHS[0], `${PARAGRAPHS[1]}<sup><a href="#n1">1</a></sup>`])],
    ['OEBPS/style.css', 'p { margin: 0 }'],
  ])
}

/** A one-font PDF whose pages hold the given lines (y from the top); pdf.js reads its text layer. */
function pdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  pages.forEach((lines, index) => {
    const stream = lines.map(([y, text]) => `BT /F1 11 Tf 60 ${792 - y} Td (${text}) Tj ET`).join('\n')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  })
  let out = '%PDF-1.4\n'; const offsets = []
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

describe('parsing the three formats', () => {
  it('reads a UTF-8 TXT with blank lines between paragraphs, joining hard-wrapped lines', async () => {
    const text = `﻿${PARAGRAPHS[0].replace('et regarde', 'et\nregarde')}\r\n\r\n${PARAGRAPHS[1]}\n \n${PARAGRAPHS[2]}\n`
    expect(await parseBook(Buffer.from(text), 'Une_journée.txt')).toEqual({ format: 'txt', title: 'Une journée', author: '', paragraphs: PARAGRAPHS })
  })
  it('keeps one paragraph per line when a TXT has no blank lines, and refuses other encodings', async () => {
    expect((await parseBook(Buffer.from(PARAGRAPHS.join('\n')), 'a.txt')).paragraphs).toEqual(PARAGRAPHS)
    await expect(parseBook(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x6f, 0x75, 0x20, 0x74, 0x68, 0xe9]), 'latin.txt')).rejects.toMatchObject({ message: expect.stringContaining('UTF-8') })
  })
  it('reads an EPUB in spine order with its OPF title and author, without footnote markers', async () => {
    expect(await parseBook(epub(), 'claire.epub')).toEqual({ format: 'epub', title: 'Une journée de Claire', author: 'Auteur Inventé', paragraphs: ['Un', PARAGRAPHS[0], PARAGRAPHS[1], 'Deux', PARAGRAPHS[2]] })
  })
  it('reads a text PDF, merging lines into paragraphs across a page and breaking on wider gaps', async () => {
    const book = await parseBook(pdf([
      [[80, 'Le matin, Claire ouvre la fenetre et'], [94, 'regarde la rue encore vide.'], [122, 'Elle prepare un cafe, puis elle re-'], [136, 'lit la lettre']],
      [[80, 'arrivee la veille.'], [108, 'A midi, elle decide enfin de repondre.'], [760, '2']],
    ]), 'claire.pdf')
    expect(book).toEqual({ format: 'pdf', title: 'claire', author: '', paragraphs: [
      'Le matin, Claire ouvre la fenetre et regarde la rue encore vide.',
      'Elle prepare un cafe, puis elle relit la lettre arrivee la veille.',
      'A midi, elle decide enfin de repondre.',
    ] })
  })
  it('explains a scanned PDF, an empty file, an unknown format and a file over the limit', async () => {
    await expect(parseBook(pdf([[], []]), 'scan.pdf')).rejects.toMatchObject({ message: expect.stringContaining('扫描版') })
    await expect(parseBook(Buffer.alloc(0), 'vide.txt')).rejects.toMatchObject({ message: '这个文件是空的。' })
    await expect(parseBook(Buffer.from('\n\n  \n'), 'blanc.txt')).rejects.toMatchObject({ message: '这个文件里没有读到正文。' })
    await expect(parseBook(Buffer.from('x'), 'livre.mobi')).rejects.toMatchObject({ statusCode: 415 })
    await expect(parseBook(Buffer.alloc(MAX_BOOK_BYTES + 1), 'grand.txt')).rejects.toMatchObject({ statusCode: 413, message: expect.stringContaining('50 MB') })
  })
  it('cuts a block too long to explain at sentence ends', async () => {
    const sentence = 'Claire marche longtemps dans la ville et pense à tout ce qui a changé depuis son départ. '
    const { paragraphs } = await parseBook(Buffer.from(sentence.repeat(60)), 'long.txt')
    expect(paragraphs.length).toBeGreaterThan(1)
    expect(paragraphs.every((paragraph) => paragraph.length <= 2400 && paragraph.endsWith('départ.'))).toBe(true)
  })
})

describe('storing imported books', () => {
  it('writes library/books/<id>.json under the given folder and finds the same text again instead of a second copy', async () => {
    const directory = folder()
    const books = createUploadedBooks({ directory, now: () => new Date('2026-11-25T10:00:00Z') })
    const first = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    expect(first).toMatchObject({ duplicate: false, book: { title: 'claire', author: '', format: 'txt', importedAt: '2026-11-25T10:00:00.000Z', paragraphCount: 3 } })
    expect(first.book.id).toMatch(/^book-[a-f0-9]{16}$/u)
    expect(first.book).not.toHaveProperty('paragraphs')
    const again = await books.importBook(Buffer.from(`${PARAGRAPHS.join('\n\n')}\n\n`), 'copie.txt')
    expect(again).toEqual({ duplicate: true, book: first.book })
    expect(readdirSync(directory)).toEqual([`${first.book.id}.json`])
    expect(JSON.parse(readFileSync(join(directory, `${first.book.id}.json`), 'utf8'))).toEqual({ id: first.book.id, kind: 'literature', title: 'claire', author: '', format: 'txt', importedAt: '2026-11-25T10:00:00.000Z', textSource: 'text', paragraphs: PARAGRAPHS,
      // Kept for AI 整理's Édito check (editoGuard.checkBook); never in the shelf's summaries.
      source: { fileName: 'claire.txt', bytes: Buffer.byteLength(PARAGRAPHS.join('\n\n')), sha256: expect.stringMatching(/^[a-f0-9]{64}$/u) } })
    expect(first.book).not.toHaveProperty('source')
    expect(await books.list()).toEqual([first.book])
    await expect(books.readBook('book-0000000000000000')).rejects.toMatchObject({ statusCode: 404 })
    await expect(books.readBook('../learn')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('lists nothing before the folder exists, and keeps the real folder only for the Mac app', async () => {
    expect(await createUploadedBooks({ directory: folder() }).list()).toEqual([])
    expect(uploadedBooksDirectory({ PARCOURS_BOOKS_DIR: '/x/books' })).toBe('/x/books')
    expect(uploadedBooksDirectory({ PARCOURS_MAC_APP: '1' })).toMatch(/Library\/Application Support\/Parcours\/library\/books$/u)
    expect(uploadedBooksDirectory({})).toBe(join(tmpdir(), 'parcours-books-dev'))
  })
})

describe('the book routes', () => {
  async function serve(directory) {
    // No OCR helper: a scanned PDF is refused as before 书库 (the OCR path has its own tests).
    const routes = createUploadedBookRoutes(createUploadedBooks({ directory, ocr: false }))
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://local')
      if (!await routes(request, url, response)) { response.writeHead(404); response.end() }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    return { base, close: () => new Promise((resolve) => server.close(resolve)) }
  }
  const upload = (base, body, name) => fetch(`${base}/api/library/books`, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'X-Parcours-File-Name': encodeURIComponent(name) } })

  it('imports, lists without text and returns one book with its paragraphs', async () => {
    const directory = folder()
    const { base, close } = await serve(directory)
    try {
      const created = await upload(base, epub(), 'Une journée.epub')
      expect(created.status).toBe(201)
      const { book } = await created.json()
      expect(book).toMatchObject({ title: 'Une journée de Claire', author: 'Auteur Inventé', format: 'epub', paragraphCount: 5 })
      expect((await upload(base, epub(), 'encore.epub')).status).toBe(200)
      expect(await (await fetch(`${base}/api/library/books`)).json()).toEqual({ books: [book] })
      const full = await (await fetch(`${base}/api/library/books/${book.id}`)).json()
      expect(full.paragraphs).toHaveLength(5)
      expect((await fetch(`${base}/api/library/books/book-ffffffffffffffff`)).status).toBe(404)
      expect((await fetch(`${base}/api/library/books/${book.id}`, { method: 'PUT' })).status).toBe(405)
    } finally { await close() }
  })
  it('answers a failed import with a sentence and no folder path', async () => {
    const directory = folder()
    const { base, close } = await serve(directory)
    try {
      const scanned = await upload(base, pdf([[]]), 'scan.pdf')
      expect(scanned.status).toBe(422)
      const { error } = await scanned.json()
      expect(error).toContain('扫描版')
      expect(error).not.toContain(directory)
      const broken = await upload(base, Buffer.from('PK\u0003\u0004 pas un zip'), 'abîmé.epub')
      expect(await broken.json()).toEqual({ error: '这个 EPUB 文件已损坏或不是 EPUB。' })
    } finally { await close() }
  })
})

describe('guarding the routes that act for the learner', () => {
  async function serve(directory) {
    const routes = createUploadedBookRoutes(createUploadedBooks({ directory, ocr: false }))
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://local')
      if (!await routes(request, url, response)) { response.writeHead(404); response.end() }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }) }
  }

  it('refuses an import without the file-name header, as a form on another page would send it', async () => {
    const directory = folder()
    const { base, close } = await serve(directory)
    try {
      const form = await fetch(`${base}/api/library/books`, { method: 'POST', body: PARAGRAPHS.join('\n\n'), headers: { 'Content-Type': 'text/plain' } })
      expect(form.status).toBe(400)
      expect((await form.json()).error).toContain('缺少文件名')
      expect(await (await fetch(`${base}/api/library/books`)).json()).toEqual({ books: [] })
    } finally { await close() }
  })
  it('starts AI 整理 and re-reading only for a JSON request, and does nothing otherwise', async () => {
    const directory = folder()
    const store = createUploadedBooks({ directory, ocr: false })
    const { book } = await store.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    const { base, close } = await serve(directory)
    try {
      for (const action of ['process', 'ocr']) for (const headers of [{}, { 'Content-Type': 'text/plain' }, { 'Content-Type': 'application/x-www-form-urlencoded' }, { 'Content-Type': 'multipart/form-data; boundary=x' }]) {
        const refused = await fetch(`${base}/api/library/books/${book.id}/${action}`, { method: 'POST', body: 'x=1', headers })
        expect(refused.status, `${action} ${JSON.stringify(headers)}`).toBe(415)
        expect((await refused.json()).error).toContain('只能在书库里点按钮发起')
      }
      expect((await store.readBook(book.id)).processing).toEqual({ status: 'unprocessed' })
      expect(readdirSync(directory).filter((name) => name.includes('.processed.') || name.includes('.status.'))).toEqual([])
      // With the header the request reaches the store (here: nothing to re-read, so 409).
      expect((await fetch(`${base}/api/library/books/${book.id}/ocr`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' } })).status).toBe(409)
    } finally { await close() }
  })
})

describe('reading organised books', () => {
  async function serve(directory) {
    const routes = createUploadedBookRoutes(createUploadedBooks({ directory, ocr: false }))
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://local')
      if (!await routes(request, url, response)) { response.writeHead(404); response.end() }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }) }
  }
  /** A stored record and, if `result` is given, an organisation of it (as processBook would have written). */
  function store(directory, record, result) {
    mkdirSync(directory, { recursive: true })
    const full = { author: '', importedAt: '2026-11-26T00:00:00.000Z', textSource: 'text', ...record }
    writeFileSync(join(directory, `${record.id}.json`), JSON.stringify(full))
    if (result) writeFileSync(join(directory, `${record.id}.processed.json`), JSON.stringify({ bookId: record.id, kind: record.kind, service: 'deepseek', model: 'fake',
      promptVersion: 'library-v1-test', processedAt: '2026-11-26T09:00:00.000Z', sourceHash: bookSourceHash(full), sends: {}, attempts: 1, result }))
  }
  const LIT = 'book-1111111111111111', RAW = 'book-2222222222222222', MAG = 'book-3333333333333333', TEXT = 'book-4444444444444444'
  const novel = ['Titre inventé', 'Chapitre un', 'Claire part le matin.', 'Elle arrive le soir.', 'Chapitre deux', 'Elle repart.']
  const pageText = (page) => `Page ${page} : un texte inventé pour ce test.\n${page}`
  function library(directory) {
    store(directory, { id: LIT, kind: 'literature', title: 'Le Départ', format: 'txt', paragraphs: novel },
      { title: 'Le Départ', author: '', level: 'A2', levelReasonZh: '短句。', removed: [1], chapters: [{ title: 'Chapitre un', from: 1, to: 3 }, { title: 'Chapitre deux', from: 4, to: 5 }], paragraphCount: 5 })
    store(directory, { id: RAW, kind: 'literature', title: 'Pas encore', format: 'txt', paragraphs: ['Une phrase.'] })
    store(directory, { id: MAG, kind: 'magazine', title: 'Revue inventée', format: 'pdf', paragraphs: ['x'], pageCount: 3, pages: [1, 2, 3].map((page) => ({ page, text: pageText(page) })) },
      { articles: [{ id: `${MAG}-a1`, title: 'Un article', section: 'CINÉMA', level: 'B1', pages: { from: 2, to: 3 }, start: { page: 2, line: 1 }, paragraphs: ['Un paragraphe inventé.'],
        spreads: [{ page: 2, text: 'Un paragraphe inventé.' }, { page: 3, text: 'La suite inventée.' }] }], skipPages: [1], dropLines: [] })
    store(directory, { id: TEXT, kind: 'textbook', title: 'Méthode inventée', format: 'pdf', textSource: 'ocr', paragraphs: ['x'], pageCount: 4, pages: [1, 2, 3, 4].map((page) => ({ page, text: pageText(page) })) },
      { level: 'A1', levelReasonZh: '入门。', sections: [{ title: 'Unité 1', pages: { from: 2, to: 4 } }], exercisePages: [3], listeningPages: [4] })
  }

  it('reads organised literature with the paragraph numbers questions check, and says why another cannot be read', async () => {
    const directory = folder(); library(directory)
    const { base, close } = await serve(directory)
    try {
      const book = await (await fetch(`${base}/api/library/books/${LIT}/literature`)).json()
      expect(book).toMatchObject({ id: LIT, kind: 'literature', uploaded: true, level: 'A2', paragraphs: novel.slice(1), chapters: [{ title: 'Chapitre un', from: 1, to: 3 }, { title: 'Chapitre deux', from: 4, to: 5 }] })
      const raw = await fetch(`${base}/api/library/books/${RAW}/literature`)
      expect(raw.status).toBe(404)
      expect(await raw.json()).toMatchObject({ code: 'not-processed' })
      expect(await (await fetch(`${base}/api/library/books/${MAG}/literature`)).json()).toMatchObject({ code: 'not-found' })
      expect((await fetch(`${base}/api/library/books/book-ffffffffffffffff/literature`)).status).toBe(404)
      expect((await fetch(`${base}/api/library/books/${LIT}/literature`, { method: 'POST' })).status).toBe(405)
    } finally { await close() }
  })
  it('reads a magazine contents, a textbook outline and its pages', async () => {
    const directory = folder(); library(directory)
    const { base, close } = await serve(directory)
    try {
      const contents = await (await fetch(`${base}/api/library/books/${MAG}/articles`)).json()
      expect(contents.book).toMatchObject({ id: MAG, kind: 'magazine', processing: { status: 'processed' }, articleCount: 1 })
      expect(contents.articles).toEqual([expect.objectContaining({ id: `${MAG}-a1`, title: 'Un article', section: 'CINÉMA', level: 'B1', pages: [2, 3], issueTitle: 'Revue inventée', textSource: 'text' })])
      expect(contents.articles[0].spreads).toBeUndefined()
      expect((await fetch(`${base}/api/library/books/${LIT}/articles`)).status).toBe(404)
      const outline = await (await fetch(`${base}/api/library/books/${TEXT}/textbook`)).json()
      expect(outline).toMatchObject({ id: TEXT, level: 'A1', textSource: 'ocr', pageCount: 4, sections: [{ title: 'Unité 1', pages: { from: 2, to: 4 } }], exercisePages: [3], listeningPages: [4] })
      expect(outline.pages).toBeUndefined()
      const pages = await (await fetch(`${base}/api/library/books/${TEXT}/pages?pages=2,3`)).json()
      expect(pages).toMatchObject({ title: 'Méthode inventée', accuracy: 'ocr', section: 'Unité 1', pages: [{ page: 2, text: pageText(2) }, { page: 3 }] })
      expect((await fetch(`${base}/api/library/books/${TEXT}/pages?pages=2,4`)).status).toBe(400)
      expect((await fetch(`${base}/api/library/books/${MAG}/textbook`)).status).toBe(404)
      // The imported-literature list and magazine articles belong to importedReading.mjs: not answered here.
      for (const path of ['/api/library/imported/literature', `/api/library/imported/magazines/article?id=${MAG}-a1`]) expect(await (await fetch(`${base}${path}`)).text(), path).toBe('')
    } finally { await close() }
  })
  it('opens a textbook not organised yet page by page, with no sections, and nothing else that is not organised', async () => {
    const directory = folder()
    const RAWBOOK = 'book-5555555555555555', SCANNING = 'book-6666666666666666'
    store(directory, { id: RAWBOOK, kind: 'textbook', title: 'Méthode brute', format: 'pdf', paragraphs: ['x'], pageCount: 3, pages: [1, 2, 3].map((page) => ({ page, text: pageText(page) })) })
    store(directory, { id: SCANNING, kind: 'textbook', title: 'Encore en lecture', format: 'pdf', textSource: 'ocr', paragraphs: [], pageCount: 2, pages: [], ocr: { status: 'running', done: 0, total: 2 } })
    store(directory, { id: RAW, kind: 'literature', title: 'Pas encore', format: 'txt', paragraphs: ['Une phrase.'] })
    const { base, close } = await serve(directory)
    try {
      const outline = await (await fetch(`${base}/api/library/books/${RAWBOOK}/textbook`)).json()
      expect(outline).toMatchObject({ id: RAWBOOK, title: 'Méthode brute', organised: false, level: '', pageCount: 3, sections: [], exercisePages: [] })
      expect(outline.pages).toBeUndefined()
      const pages = await (await fetch(`${base}/api/library/books/${RAWBOOK}/pages?pages=2,3`)).json()
      expect(pages).toMatchObject({ title: 'Méthode brute', accuracy: 'original', section: '', organised: false, pages: [{ page: 2, text: pageText(2) }, { page: 3, text: pageText(3) }] })
      for (const query of ['2,4', '0', '4', '1,2,3,4,5'.slice(0, 0)]) expect((await fetch(`${base}/api/library/books/${RAWBOOK}/pages?pages=${query}`)).status, query).toBe(400)
      expect((await fetch(`${base}/api/library/books/${SCANNING}/textbook`)).status).toBe(404)
      expect((await fetch(`${base}/api/library/books/${RAW}/textbook`)).status).toBe(404)
      expect((await fetch(`${base}/api/library/books/${RAW}/literature`)).status).toBe(404)
    } finally { await close() }
  })
})

describe('a TXT title from its first line', () => {
  it('takes a first line that reads as a title out of the text, else keeps the file name', async () => {
    const titled = `La lettre oubliée\n\n${PARAGRAPHS.join('\n\n')}`
    expect(await parseBook(Buffer.from(titled), 'scan_1.txt')).toMatchObject({ title: 'La lettre oubliée', paragraphs: PARAGRAPHS })
    // No blank lines: one paragraph per line, the first line still a title.
    expect(await parseBook(Buffer.from(`« Un hiver à Lyon »\n${PARAGRAPHS.join('\n')}`), 'a.txt')).toMatchObject({ title: '« Un hiver à Lyon »', paragraphs: PARAGRAPHS })
    // A sentence, a chapter heading, a lower-case start or a lone line stay in the text.
    for (const first of ['Il pleuvait depuis le matin.', 'Chapitre 1', 'et puis la nuit tombe', `${'mot '.repeat(20)}Fin`]) {
      expect(await parseBook(Buffer.from(`${first}\n\n${PARAGRAPHS.join('\n\n')}`), 'Mon_livre.txt')).toMatchObject({ title: 'Mon livre', paragraphs: [first.replace(/\s+/gu, ' ').trim(), ...PARAGRAPHS] })
    }
    expect(await parseBook(Buffer.from('Un titre seul'), 'seul.txt')).toMatchObject({ title: 'seul', paragraphs: ['Un titre seul'] })
  })
  it('leaves the title alone once the learner has renamed the book', async () => {
    const books = createUploadedBooks({ directory: folder(), ocr: false })
    const { book } = await books.importBook(Buffer.from(`La lettre oubliée\n\n${PARAGRAPHS.join('\n\n')}`), 'x.txt')
    expect(book).toMatchObject({ title: 'La lettre oubliée', paragraphCount: 3 })
    await books.update(book.id, { title: 'Ma lettre' })
    // Importing the same file again finds the copy already there, with the learner's title.
    expect(await books.importBook(Buffer.from(`La lettre oubliée\n\n${PARAGRAPHS.join('\n\n')}`), 'x.txt')).toMatchObject({ duplicate: true, book: { title: 'Ma lettre', metadataEdited: true } })
  })
})

describe('本机识别 for 书库: a wider filter than 电影手册', () => {
  // Vision lines as the helper returns them for a made-up page: top-left origin, 0–1.
  const line = (text, y, extra = {}) => ({ text, x: 0.03, y, w: Math.min(0.9, text.length * 0.012), h: 0.015, confidence: 1, ...extra })
  const page = [
    line('La lettre oubliée', 0.025),
    line('En rangeant le grenier de sa grand-mère, Inès trouve une lettre jamais envoyée.', 0.06),
    line('Elle hésite longtemps, puis décide de partir.', 0.1, { confidence: 0.3 }),
    line('nom.', 0.18, { confidence: 0.5 }),
    line('~', 0.3, { confidence: 0.2 }),
    line('—', 0.4),
    line('l', 0.5, { confidence: 0.1 }),
    line('12', 0.97),
  ]
  it('keeps the title in the top margin and low-confidence lines that read as text, drops only specks', async () => {
    const { libraryOcrLines, ocrPageText } = await import('./uploadedBooks.mjs')
    expect(libraryOcrLines(page).map((entry) => entry.text)).toEqual(['La lettre oubliée', page[1].text, page[2].text, 'nom.', '12'])
    expect((await ocrPageText(page)).split('\n')).toEqual(['La lettre oubliée', page[1].text, page[2].text, 'nom.'])
  })
  it('leaves 电影手册 as it was: under 0.5 confidence and the margins still go there', async () => {
    const { ocrPlainText, readableOcrLines } = await import('./cahiersIndex.mjs')
    expect(ocrPlainText(readableOcrLines(page)).split('\n')).toEqual([page[1].text, 'nom.', '—'])
  })
})

describe('最近删除', () => {
  const store = (directory) => createUploadedBooks({ directory, ocr: false, now: () => new Date('2026-11-26T09:00:00Z') })
  it('moves a deleted book into .trash inside the books folder, out of the list and the readers, and puts it back as it was', async () => {
    const directory = folder()
    const books = store(directory)
    const { book } = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    writeFileSync(join(directory, `${book.id}.processed.json`), '{"kind":"literature"}')
    mkdirSync(join(directory, 'cache', book.id), { recursive: true })
    expect(await books.remove(book.id)).toEqual({ deleted: true, id: book.id })
    expect(await books.list()).toEqual([])
    await expect(books.readBook(book.id)).rejects.toMatchObject({ statusCode: 404 })
    const { listImportedLiterature } = await import('./libraryProcessing.mjs')
    expect(await listImportedLiterature({ directory })).toEqual([])
    expect(readdirSync(join(directory, '.trash', book.id)).sort()).toEqual(['book.json', 'deleted.json', 'processed.json'])
    expect(readdirSync(join(directory, 'cache'))).toEqual([])
    expect(await books.listDeleted()).toEqual([{ id: book.id, title: 'claire', author: '', kind: 'literature', format: 'txt', deletedAt: '2026-11-26T09:00:00.000Z' }])
    expect(await books.restoreDeleted(book.id)).toMatchObject({ id: book.id, title: 'claire' })
    expect((await books.list()).map((entry) => entry.id)).toEqual([book.id])
    expect(readFileSync(join(directory, `${book.id}.processed.json`), 'utf8')).toBe('{"kind":"literature"}')
    expect(await books.listDeleted()).toEqual([])
    expect(readdirSync(join(directory, '.trash'))).toEqual([])
  })
  it('refuses to put back a book imported again since, and removes it for good only on 彻底删除', async () => {
    const directory = folder()
    const books = store(directory)
    const { book } = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    await books.remove(book.id)
    await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    await expect(books.restoreDeleted(book.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(await books.purgeDeleted(book.id)).toEqual({ purged: true, id: book.id })
    expect(readdirSync(join(directory, '.trash'))).toEqual([])
    expect((await books.list()).map((entry) => entry.id)).toEqual([book.id])
    await expect(books.purgeDeleted(book.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(books.purgeDeleted('../x')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('puts nothing back when part of a restore fails, and restores fully once it can', async () => {
    const directory = folder()
    const books = store(directory)
    const { book } = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    writeFileSync(join(directory, `${book.id}.processed.json`), '{"kind":"literature"}')
    mkdirSync(join(directory, 'ocr', book.id), { recursive: true }); writeFileSync(join(directory, 'ocr', book.id, 'page.txt'), 'scan inventé')
    await books.remove(book.id)
    // Something now sits where the scan folder would go back: that move fails after the record and the AI result.
    mkdirSync(join(directory, 'ocr', book.id), { recursive: true }); writeFileSync(join(directory, 'ocr', book.id, 'autre.txt'), 'bloque')
    await expect(books.restoreDeleted(book.id)).rejects.toMatchObject({ statusCode: 500 })
    expect(readdirSync(directory).filter((name) => name.startsWith('book-'))).toEqual([])
    expect(readdirSync(join(directory, '.trash', book.id)).sort()).toEqual(['book.json', 'deleted.json', 'ocr', 'processed.json'])
    expect((await books.listDeleted()).map((entry) => entry.id)).toEqual([book.id])
    rmSync(join(directory, 'ocr', book.id), { recursive: true })
    expect(await books.restoreDeleted(book.id)).toMatchObject({ id: book.id })
    expect(readFileSync(join(directory, `${book.id}.processed.json`), 'utf8')).toBe('{"kind":"literature"}')
    expect(readFileSync(join(directory, 'ocr', book.id, 'page.txt'), 'utf8')).toBe('scan inventé')
    expect(readdirSync(join(directory, '.trash'))).toEqual([])
  })
  it('never follows a linked .trash out of the books folder', async () => {
    const directory = folder()
    const books = store(directory)
    const { book } = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    const outside = mkdtempSync(join(tmpdir(), 'parcours-outside-')); made.push(outside)
    mkdirSync(join(outside, book.id)); writeFileSync(join(outside, book.id, 'keep.txt'), 'à garder')
    const { symlinkSync } = await import('node:fs')
    symlinkSync(outside, join(directory, '.trash'))
    await expect(books.remove(book.id)).rejects.toMatchObject({ statusCode: 500 })
    await expect(books.purgeDeleted(book.id)).rejects.toMatchObject({ statusCode: 500 })
    expect(readFileSync(join(outside, book.id, 'keep.txt'), 'utf8')).toBe('à garder')
    expect((await books.list()).map((entry) => entry.id)).toEqual([book.id])
  })
  it('serves 最近删除 and the folder fingerprint over HTTP; restoring needs a JSON request', async () => {
    const directory = folder()
    const books = store(directory)
    const routes = createUploadedBookRoutes(books)
    const server = createServer(async (request, response) => { if (!await routes(request, new URL(request.url, 'http://local'), response)) { response.writeHead(404); response.end() } })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      const signature = async () => (await (await fetch(`${base}/api/library/books/state`)).json()).signature
      const empty = await signature()
      const { book } = await books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
      const one = await signature()
      expect(one).not.toBe(empty)
      // A book file removed in Finder: the fingerprint and the list both follow the folder.
      const record = readFileSync(join(directory, `${book.id}.json`))
      rmSync(join(directory, `${book.id}.json`))
      expect(await signature()).toBe(empty)
      expect((await (await fetch(`${base}/api/library/books`)).json()).books).toEqual([])
      writeFileSync(join(directory, `${book.id}.json`), record)
      expect((await fetch(`${base}/api/library/books/${book.id}`, { method: 'DELETE' })).status).toBe(200)
      expect(await signature()).not.toBe(one)
      expect((await (await fetch(`${base}/api/library/books/trash`)).json()).books.map((entry) => entry.id)).toEqual([book.id])
      expect((await fetch(`${base}/api/library/books/trash/${book.id}/restore`, { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } })).status).toBe(415)
      const restored = await fetch(`${base}/api/library/books/trash/${book.id}/restore`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })
      expect((await restored.json()).book).toMatchObject({ id: book.id })
      await books.remove(book.id)
      expect(await (await fetch(`${base}/api/library/books/trash/${book.id}`, { method: 'DELETE' })).json()).toEqual({ purged: true, id: book.id })
      expect((await fetch(`${base}/api/library/books/trash/${book.id}`, { method: 'DELETE' })).status).toBe(404)
    } finally { await new Promise((resolve) => server.close(resolve)) }
  })
})

describe('an EPUB\'s production notes at the front', () => {
  // Made-up front matter in the shapes EPUB makers use, then made-up prose.
  const prose = 'Le matin où tout commence, Claire ouvre la fenêtre de la cuisine et regarde longtemps la rue encore vide, puis elle se décide enfin à descendre.'
  it('drops edition stamps, credits, ISBN and rights before the first prose, and keeps title, author and dedication', () => {
    const front = ['Une journée de Claire', 'Auteur Inventé', 'ePub r1.0', 'Editor digital: Lecteur Fictif', 'Fictif 01.02.03', 'Titre original : A Day of Claire',
      'Auteur Inventé, 1999', 'Traduction : Personne Inventée', 'ISBN 000-0-00-000000-0', '© Éditions Inventées', 'Tous droits réservés', 'Pour Lucie']
    expect(stripEpubFrontMatter([...front, prose, 'ISBN au milieu du livre, gardé tel quel.'])).toEqual(['Une journée de Claire', 'Auteur Inventé', 'Pour Lucie', prose, 'ISBN au milieu du livre, gardé tel quel.'])
  })
  it('looks past a synopsis of one or two paragraphs to the production notes after it, and keeps the synopsis', () => {
    // Made-up blurb (long enough to read as prose), then the notes in the order an Apple Books EPUB had them.
    const synopsis = 'Dans une ville inventée, une jeune fille rencontre un homme plus âgé qu’elle ; ce récit imaginé raconte leur été, les silences de la famille, le fleuve et la chaleur, et ce que la narratrice comprend bien plus tard de cette saison qui ne finit pas tout à fait. '.repeat(3).trim()
    const bio = 'L’autrice inventée de ce livre a écrit plusieurs romans imaginaires, traduits dans des langues qui n’existent pas, et vit dans une maison au bord d’un lac fictif depuis de longues années.'
    const notes = ['Le Livre Inventé', 'Autrice Fictive', 'ePub r1.1', 'Fictif 01.02.03', 'Título original: Le Livre Inventé', 'Autrice Fictive, 1984']
    expect(stripEpubFrontMatter([synopsis, ...notes, prose])).toEqual([synopsis, 'Le Livre Inventé', 'Autrice Fictive', prose])
    expect(stripEpubFrontMatter([synopsis, bio, ...notes, prose])).toEqual([synopsis, bio, 'Le Livre Inventé', 'Autrice Fictive', prose])
    // Three prose paragraphs before a « © » line: that line is in the book, past the front, and stays.
    expect(stripEpubFrontMatter([synopsis, bio, prose, '© une ligne du récit', prose])).toEqual([synopsis, bio, prose, '© une ligne du récit', prose])
    // A synopsis with no production notes after it ends the front: a later « ISBN » line in the story stays.
    expect(stripEpubFrontMatter([synopsis, prose, prose, 'ISBN dans le récit'])).toEqual([synopsis, prose, prose, 'ISBN dans le récit'])
  })
  it('leaves a date-like line alone when it is not next to a production note, and never empties a book', () => {
    expect(stripEpubFrontMatter(['Paris 12.03.13', prose])).toEqual(['Paris 12.03.13', prose])
    expect(stripEpubFrontMatter(['ePub r1.0', 'ISBN 1'])).toEqual(['ePub r1.0', 'ISBN 1'])
  })
  it('applies when an EPUB is read', () => {
    const book = zip([
      ['mimetype', 'application/epub+zip', true],
      ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
      ['content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Une journée</dc:title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>'],
      ['c.xhtml', chapter('Une journée', ['ePub r1.0', 'Editor digital: Lecteur Fictif', prose])],
    ])
    expect(parseEpub(book).paragraphs).toEqual(['Une journée', prose])
  })
})

describe('书库 writes beside a background reading and a restore', () => {
  const scanned = (count) => pdf(Array.from({ length: count }, () => []))
  const line = (text, y) => ({ text, x: 0.1, y, w: 0.7, h: 0.02, confidence: 0.95 })
  /** A fake local OCR that waits until `release()` before it answers. */
  function gatedOcr() {
    let release, started
    const gate = new Promise((resolve) => { release = resolve })
    const running = new Promise((resolve) => { started = resolve })
    const ocr = { render: async (_page, file) => writeFileSync(file, 'png'),
      // Like the real helper: a stopped job ends the process (the signal), else it answers after `release()`.
      run: async (files, { signal } = {}) => {
        started()
        await Promise.race([gate, new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }))])
        return files.map((file) => ({ file, lines: [line('Une page inventée, lue par le module local.', 0.2)] }))
      } }
    return { ocr, running, release }
  }

  it('keeps a title edited while the pages are read, and the text read meanwhile', async () => {
    const directory = folder()
    const { ocr, running, release } = gatedOcr()
    const books = createUploadedBooks({ directory, ocr })
    const { book } = await books.importBook(scanned(2), 'scan.pdf', { kind: 'textbook' })
    await running
    await books.update(book.id, { title: 'Mon titre à moi' })
    release()
    await books.ocrSettled(book.id)
    const done = await books.readBook(book.id)
    expect(done).toMatchObject({ title: 'Mon titre à moi', metadataEdited: true, ocr: { status: 'done', done: 2, total: 2 } })
    expect(done.pages).toHaveLength(2)
  })

  it('stops the reading and refuses changes while a restore is paused, then goes on', async () => {
    const directory = folder()
    const { ocr, running } = gatedOcr()
    const books = createUploadedBooks({ directory, ocr })
    const { book } = await books.importBook(scanned(2), 'scan.pdf', { kind: 'textbook' })
    await running
    const resume = await books.pause()
    const before = readFileSync(join(directory, `${book.id}.json`), 'utf8')
    await expect(books.update(book.id, { title: 'Pendant la restauration' })).rejects.toMatchObject({ statusCode: 409 })
    await expect(books.importBook(Buffer.from('Une phrase inventée.'), 'petit.txt')).rejects.toMatchObject({ statusCode: 409 })
    await expect(books.remove(book.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(() => books.assertWritable()).toThrow()
    expect(readFileSync(join(directory, `${book.id}.json`), 'utf8')).toBe(before)
    const again = await books.pause()
    resume(); resume()
    await expect(books.update(book.id, { title: 'Encore en pause' })).rejects.toMatchObject({ statusCode: 409 })
    again()
    expect((await books.update(book.id, { title: 'Après' })).title).toBe('Après')
  })

  it('does not pause (nor let an export or restore go on) while a reading job ignores being stopped', async () => {
    const directory = folder()
    let release, started
    const gate = new Promise((resolve) => { release = resolve })
    const running = new Promise((resolve) => { started = resolve })
    // A helper that does not exit when asked: it answers only after release().
    const ocr = { render: async (_page, file) => writeFileSync(file, 'png'),
      run: async (files) => { started(); await gate; return files.map((file) => ({ file, lines: [line('Une page inventée.', 0.2)] })) } }
    const books = createUploadedBooks({ directory, ocr })
    const { book } = await books.importBook(scanned(1), 'scan.pdf', { kind: 'textbook' })
    await running
    await expect(books.pause({ jobWait: 20 })).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('没有及时停下') })
    // The pause was lifted again: 书库 is writable.
    expect(() => books.assertWritable()).not.toThrow()
    release()
    await books.ocrSettled(book.id)
  })

  it('refuses to write into a books folder that is a link to another profile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'parcours-books-link-'))
    made.push(root)
    mkdirSync(join(root, 'other'))
    mkdirSync(join(root, 'library'))
    symlinkSync(join(root, 'other'), join(root, 'library', 'books'))
    const books = createUploadedBooks({ directory: join(root, 'library', 'books'), ocr: false })
    await expect(books.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')).rejects.toMatchObject({ statusCode: 500 })
    expect(readdirSync(join(root, 'other'))).toEqual([])
  })
})

describe('书库目录 at import: the EPUB’s own table of contents and the cover', () => {
  const prose = 'Claire marche longtemps dans la ville endormie, regarde les vitrines éteintes et pense à la lettre qu’elle n’a pas encore envoyée à son frère.'
  const container = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
  /** Front matter in un.xhtml (dropped at import), a heading with an id in deux.xhtml, and either a nav document or an NCX. */
  function bookWithToc({ nav = true, cover } = {}) {
    const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Le Livre inventé</dc:title><dc:creator>Auteur Inventé</dc:creator>${cover === 'meta' ? '<meta name="cover" content="img"/>' : ''}</metadata>
      <manifest>${nav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'}
      <item id="c1" href="text/un.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/deux.xhtml" media-type="application/xhtml+xml"/>
      ${cover ? `<item id="img" href="images/couv.png" media-type="image/png"${cover === 'property' ? ' properties="cover-image"' : ''}/>` : ''}</manifest>
      <spine${nav ? '' : ' toc="ncx"'}><itemref idref="c1"/><itemref idref="c2"/></spine></package>`
    const files = [
      ['mimetype', 'application/epub+zip', true], ['META-INF/container.xml', container], ['OEBPS/content.opf', opf],
      ['OEBPS/text/un.xhtml', chapter('Premier', ['ePub r1.0', 'Editor digital: Lecteur Fictif', prose, prose])],
      ['OEBPS/text/deux.xhtml', `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Deuxième</h1><p>${prose}</p><h2 id="s2">Un détour</h2><p>${prose}</p></body></html>`],
    ]
    if (nav) files.push(['OEBPS/nav.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/un.xhtml">Premier</a></li><li><a href="text/deux.xhtml">Deuxième</a><ol><li><a href="text/deux.xhtml#s2">Un détour</a></li></ol></li><li><a href="text/absent.xhtml">Absent</a></li></ol></nav></body></html>'])
    else files.push(['OEBPS/toc.ncx', '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="p1"><navLabel><text>Premier</text></navLabel><content src="text/un.xhtml"/></navPoint><navPoint id="p2"><navLabel><text>Deuxième</text></navLabel><content src="text/deux.xhtml"/><navPoint id="p3"><navLabel><text>Un détour</text></navLabel><content src="text/deux.xhtml#s2"/></navPoint></navPoint></navMap></ncx>'])
    if (cover) files.push(['OEBPS/images/couv.png', coverPng])
    return zip(files)
  }
  let coverPng
  const coverCache = () => {
    const saved = []
    return { saved, has: () => false, put: async (id, fingerprint, jpeg) => { saved.push({ id, fingerprint, jpeg }) } }
  }

  it('maps nav.xhtml entries to paragraph numbers after the dropped front matter', () => {
    const parsed = parseEpub(bookWithToc())
    // Kept: Premier, prose, prose, Deuxième, prose, Un détour, prose (« ePub r1.0 » and « Editor digital » dropped).
    expect(parsed.paragraphs[0]).toBe('Premier')
    expect(parsed.paragraphs).toHaveLength(7)
    expect(parsed.toc).toEqual([{ title: 'Premier', from: 1 }, { title: 'Deuxième', from: 4 }, { title: 'Un détour', from: 6 }])
  })
  it('reads an EPUB 2 NCX the same way, and leaves toc out when there is none', async () => {
    expect(parseEpub(bookWithToc({ nav: false })).toc).toEqual([{ title: 'Premier', from: 1 }, { title: 'Deuxième', from: 4 }, { title: 'Un détour', from: 6 }])
    expect(parseEpub(epub()).toc).toBeUndefined()
    const books = createUploadedBooks({ directory: folder(), ocr: false })
    const { book } = await books.importBook(bookWithToc(), 'livre.epub')
    expect((await books.readRecord(book.id)).toc).toHaveLength(3)
    expect(book.toc).toBeUndefined()
  })
  it('puts the EPUB’s cover image and a PDF’s first page into the cover cache after the import', async () => {
    const { createCanvas } = await import('@napi-rs/canvas')
    const canvas = createCanvas(600, 900)
    canvas.getContext('2d').fillRect(0, 0, 600, 900)
    coverPng = canvas.toBuffer('image/png')
    for (const kind of ['property', 'meta']) {
      const covers = coverCache()
      const books = createUploadedBooks({ directory: folder(), ocr: false, covers })
      const { book } = await books.importBook(bookWithToc({ cover: kind }), 'livre.epub')
      await books.coverSettled(book.id)
      expect(covers.saved).toHaveLength(1)
      expect(covers.saved[0]).toMatchObject({ id: book.id, fingerprint: (await books.readRecord(book.id)).source.sha256 })
      expect([covers.saved[0].jpeg[0], covers.saved[0].jpeg[1]]).toEqual([0xff, 0xd8])
    }
    const covers = coverCache()
    const books = createUploadedBooks({ directory: folder(), ocr: false, covers })
    const { book } = await books.importBook(pdf([[[80, 'Une revue inventee pour le test des couvertures.'], [120, 'Encore une ligne de texte pour la page.']]]), 'revue.pdf', { kind: 'magazine' })
    await books.coverSettled(book.id)
    expect(covers.saved.map((entry) => entry.id)).toEqual([book.id])
  })
  it('imports as before when the cover cannot be made or there is none', async () => {
    const covers = { has: () => false, put: async () => { throw new Error('disque plein') } }
    const books = createUploadedBooks({ directory: folder(), ocr: false, covers })
    const { book, duplicate } = await books.importBook(bookWithToc({ cover: 'property' }), 'livre.epub')
    await books.coverSettled(book.id)
    expect(duplicate).toBe(false)
    expect((await books.list()).map((entry) => entry.id)).toEqual([book.id])
    const quiet = coverCache()
    const plain = createUploadedBooks({ directory: folder(), ocr: false, covers: quiet })
    await plain.importBook(Buffer.from(PARAGRAPHS.join('\n\n')), 'claire.txt')
    await plain.importBook(epub(), 'claire.epub')
    expect(quiet.saved).toEqual([])
  })
})
