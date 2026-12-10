// @vitest-environment node
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUploadedBookRoutes, createUploadedBooks, OCR_MAX_PAGES } from './uploadedBooks.mjs'
import {
  findOriginal, originalTitle, sentenceCaseTitle, listImportedLiterature, listImportedMagazineArticles, LibraryUnavailableError, processBook, processPreview, processingPlan,
  LIBRARY_CONCURRENCY, nearestTitle, titleDistance, TITLE_MAX_EDIT_SHARE, TITLE_MIN_CONTAINED_SHARE, TITLE_NEAR_LINES, UNTITLED_TITLE_MAX, untitledTitle,
  readImportedLiterature, readImportedMagazineArticle, readImportedTextbook, readImportedTextbookPages, sendsSummary,
} from './libraryProcessing.mjs'

// Every text here is written for this test; no real book, magazine or textbook is read, no model is called.
const made = []
const folder = () => { const root = mkdtempSync(join(tmpdir(), 'parcours-library-')); made.push(root); return join(root, 'library', 'books') }
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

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

/** A stand-in for the drafting connection: answers in order, records every request. */
function fakeProvider(answers) {
  const calls = []
  return {
    calls, model: 'fake-model',
    async complete(body, signal, schema) {
      calls.push({ body: structuredClone(body), schema })
      const next = answers.shift()
      if (typeof next === 'function') return next(signal)
      return { choices: [{ message: { content: typeof next === 'string' ? next : JSON.stringify(next) } }] }
    },
  }
}
const libraryStore = (directory, provider, extra = {}) => createUploadedBooks({ directory, ocr: false, now: () => new Date('2026-11-26T08:00:00Z'),
  settings: async () => ({ generationService: 'deepseek' }), generation: { provider }, ...extra })
const sentText = (provider) => provider.calls.map((call) => call.body.messages.map((message) => message.content).join('\n')).join('\n')

// ---- A made-up novel --------------------------------------------------------------------------
const body = (n) => `Phrase ${n} : Claire marche dans la ville et regarde les passants qui rentrent chez eux le soir.`
const LONG = `${'Claire ouvre la fenêtre et regarde longtemps la place, où les enfants jouent encore. '.repeat(4)}Elle sourit.`
const NOVEL = Array.from({ length: 120 }, (_, index) => body(index + 1))
NOVEL[0] = 'Le Départ de Claire'; NOVEL[1] = 'SOMMAIRE'; NOVEL[2] = 'Auteur Inventé'; NOVEL[3] = 'Chapitre premier'
NOVEL[59] = 'Chapitre II'; NOVEL[60] = 'p. 17'; NOVEL[59 + 1 + 30] = LONG
NOVEL[69] = 'MARQUEUR-PRIVÉ : cette phrase du milieu du livre ne doit jamais être envoyée au modèle distant.'
const goodLiterature = { title: 'Le Départ de Claire', author: 'Auteur Inventé', level: 'B1', levelReasonZh: '句子短，时态以现在时为主。',
  remove: [1, 2, 3, 4, 60, 61], chapters: [{ start: 4, title: 'Chapitre premier' }, { start: 60, title: 'Chapitre II' }] }

/**
 * A TXT import stored as is, title line included (the TXT reader would take a first line that reads as a
 * title out of the text: see uploadedBooks.test.js). These tests are about organising, not reading files.
 */
async function importParagraphs(store, paragraphs, title = 'livre') {
  const record = { id: `book-${createHash('sha256').update(paragraphs.join('\n')).digest('hex').slice(0, 16)}`, kind: 'literature', title, author: '', format: 'txt',
    importedAt: '2026-11-26T08:00:00.000Z', textSource: 'text', paragraphs }
  await store.writeRecord(record)
  return store.summary(record)
}
const importNovel = (store) => importParagraphs(store, NOVEL)

describe('书库 kinds and imports', () => {
  it('keeps the kind, refuses magazines and textbooks that are not PDF, and saves page texts for a PDF', async () => {
    const store = libraryStore(folder())
    await expect(store.importBook(Buffer.from(NOVEL.join('\n\n')), 'a.txt', { kind: 'magazine' })).rejects.toMatchObject({ statusCode: 422, message: '杂志和教材只接受 PDF 文件。' })
    await expect(store.importBook(Buffer.from('x'), 'a.txt', { kind: 'roman' })).rejects.toMatchObject({ statusCode: 400 })
    const file = pdf([[[80, 'Un article de test sur le cinema et les salles du quartier.'], [760, '1']], [[80, 'La suite de cet article parle du public fidele.'], [760, '2']]])
    const { book } = await store.importBook(file, 'revue.pdf', { kind: 'magazine' })
    expect(book).toMatchObject({ kind: 'magazine', format: 'pdf', textSource: 'text', pageCount: 2, processing: { status: 'unprocessed' } })
    const full = await store.readBook(book.id)
    // The folio stays in the page text (it maps printed to PDF pages), but not in the paragraphs.
    expect(full.pages).toEqual([{ page: 1, text: 'Un article de test sur le cinema et les salles du quartier.\n1' }, { page: 2, text: 'La suite de cet article parle du public fidele.\n2' }])
    expect(full.paragraphs.join(' ')).not.toMatch(/\b[12]\b/u)
  })
  it('reads a book stored before 书库 as literature from a text layer', async () => {
    const directory = folder()
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'book-0123456789abcdef.json'), JSON.stringify({ id: 'book-0123456789abcdef', title: 'Ancien', author: '', format: 'txt', importedAt: '2026-11-20T00:00:00.000Z', paragraphs: ['Un.', 'Deux.'] }))
    expect(await libraryStore(directory).list()).toEqual([{ id: 'book-0123456789abcdef', kind: 'literature', textSource: 'text', title: 'Ancien', author: '', format: 'txt',
      importedAt: '2026-11-20T00:00:00.000Z', paragraphCount: 2, pageCount: undefined, processing: { status: 'unprocessed' } }])
  })
  it('changes kind, title and author before organising, and only those', async () => {
    const store = libraryStore(folder())
    const book = await importNovel(store)
    await expect(store.update(book.id, { paragraphs: [] })).rejects.toMatchObject({ statusCode: 400 })
    await expect(store.update(book.id, { kind: 'textbook' })).rejects.toMatchObject({ statusCode: 422 })
    await expect(store.update(book.id, { title: '  ' })).rejects.toMatchObject({ statusCode: 400 })
    expect(await store.update(book.id, { title: 'Mon titre', author: 'Moi' })).toMatchObject({ title: 'Mon titre', author: 'Moi', metadataEdited: true })
  })
})

describe('scanned PDFs read on this Mac', () => {
  const scanned = (count) => pdf(Array.from({ length: count }, () => []))
  const fakeOcr = (lines) => {
    const seen = []
    return { seen, render: async (_page, file) => writeFileSync(file, 'png'), run: async (files) => { seen.push(files.length); return files.map((file) => ({ file, lines: lines(file) })) } }
  }
  const line = (text, y) => ({ text, x: 0.1, y, w: 0.7, h: 0.02, confidence: 0.95 })

  it('imports at once, reads in the background with the local helper and marks the text as OCR', async () => {
    const directory = folder()
    const ocr = fakeOcr((file) => [line(`Le texte reconnu de la page ${/page-0*(\d+)/u.exec(file)[1]} parle de Claire.`, 0.2), line('Elle rentre chez elle.', 0.3)])
    const store = libraryStore(directory, undefined, { ocr })
    const { book, duplicate } = await store.importBook(scanned(3), 'scan.pdf', { kind: 'textbook' })
    expect(duplicate).toBe(false)
    expect(book).toMatchObject({ kind: 'textbook', textSource: 'ocr', pageCount: 3, paragraphCount: 0 })
    expect(['pending', 'running']).toContain(book.ocr.status)
    await store.ocrSettled(book.id)
    const done = await store.readBook(book.id)
    expect(done.ocr).toEqual({ status: 'done', done: 3, total: 3 })
    expect(done.pages[1]).toEqual({ page: 2, text: 'Le texte reconnu de la page 2 parle de Claire.\nElle rentre chez elle.' })
    expect(done.paragraphs).toHaveLength(6)
    expect(existsSync(join(directory, 'ocr', book.id))).toBe(false)
    expect((await store.importBook(scanned(3), 'encore.pdf')).duplicate).toBe(true)
  })
  it('keeps a failed reading retryable, refuses organising before it is done, and refuses too many pages', async () => {
    const directory = folder()
    let fail = true
    const ocr = { render: async (_page, file) => writeFileSync(file, 'png'), run: async (files) => { if (fail) throw new Error('helper'); return files.map((file) => ({ file, lines: [line('Une page lue enfin par le module local.', 0.2)] })) } }
    const store = libraryStore(directory, undefined, { ocr })
    const { book } = await store.importBook(scanned(2), 'scan.pdf')
    await store.ocrSettled(book.id)
    expect((await store.readBook(book.id)).ocr).toMatchObject({ status: 'failed', error: '本机文字识别有 2 页没有读出来，可以在书库里重试。' })
    await expect(processPreview(store, book.id)).rejects.toMatchObject({ statusCode: 409 })
    fail = false
    await store.retryOcr(book.id)
    await store.ocrSettled(book.id)
    expect((await store.readBook(book.id)).ocr.status).toBe('done')
    await expect(store.importBook(scanned(OCR_MAX_PAGES + 1), 'gros.pdf')).rejects.toMatchObject({ statusCode: 413, message: expect.stringContaining(`上限 ${OCR_MAX_PAGES} 页`) })
  })
  it('does not start the reading again when the shelf is read while the book is being deleted', async () => {
    const directory = folder()
    let runs = 0
    // The helper reads until it is stopped (a delete stops it).
    const ocr = { render: async (_page, file) => writeFileSync(file, 'png'), run: (_files, { signal }) => { runs++; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) } }
    const store = libraryStore(directory, undefined, { ocr })
    const { book } = await store.importBook(scanned(2), 'scan.pdf')
    for (let tries = 0; tries < 200 && runs === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(runs).toBe(1)
    let removed = false
    const removing = store.remove(book.id).finally(() => { removed = true })
    while (!removed) await Promise.all(Array.from({ length: 4 }, () => store.list()))
    await removing
    await store.ocrSettled(book.id)
    expect(runs).toBe(1)
    expect(await store.list()).toEqual([])
    expect(readdirSync(join(directory, '.trash', book.id)).sort()).toEqual(['book.json', 'deleted.json', 'ocr'])
    expect(existsSync(join(directory, 'ocr', book.id))).toBe(false)
  })
  it('keeps a title edited while a failed reading is retried', async () => {
    const directory = folder()
    let fail = true
    const ocr = { render: async (_page, file) => writeFileSync(file, 'png'), run: async (files) => { if (fail) throw new Error('helper'); return files.map((file) => ({ file, lines: [line('Une page lue enfin par le module local.', 0.2)] })) } }
    const store = libraryStore(directory, undefined, { ocr })
    const { book } = await store.importBook(scanned(2), 'scan.pdf')
    await store.ocrSettled(book.id)
    fail = false
    const [retried, edited] = await Promise.all([store.retryOcr(book.id), store.update(book.id, { title: 'Titre changé pendant la reprise' })])
    expect(['pending', 'running', 'done']).toContain(retried.ocr.status)
    expect(edited.title).toBe('Titre changé pendant la reprise')
    await store.ocrSettled(book.id)
    expect(await store.readBook(book.id)).toMatchObject({ title: 'Titre changé pendant la reprise', metadataEdited: true, ocr: { status: 'done' } })
  })
})

describe('AI 整理: literature', () => {
  it('sends only the edges, short paragraphs and samples, retries once with the errors, and cuts the original text', async () => {
    const directory = folder()
    const provider = fakeProvider([{ ...goodLiterature, chapters: [{ start: 4, title: 'Chapter One' }] }, goodLiterature])
    const store = libraryStore(directory, provider)
    const book = await importNovel(store)
    const preview = await processPreview(store, book.id)
    expect(preview.sends).toMatchObject({ calls: 1, service: 'deepseek', serviceName: 'DeepSeek' })
    expect(preview.sends.text).toMatch(/^会发送给 DeepSeek：开头 40 段、结尾 25 段、2 段疑似标题或注释的短段落/u)
    expect(provider.calls).toHaveLength(0)
    const events = []
    const { processed, book: summary } = await processBook(store, book.id, { onEvent: (event) => events.push(event) })
    expect(events.map((event) => event.type === 'progress' ? event.progress.stage : event.type)).toEqual(['sends', 'sending', 'retrying', 'checking', 'saving'])
    expect(provider.calls).toHaveLength(2)
    expect(sentText(provider)).not.toContain('MARQUEUR-PRIVÉ')
    expect(provider.calls[1].body.messages.at(-1).content).toContain('章名「Chapter One」')
    expect(processed).toMatchObject({ kind: 'literature', service: 'deepseek', model: 'fake-model', processedAt: '2026-11-26T08:00:00.000Z', promptVersion: expect.stringMatching(/^library-v2-/u) })
    expect(processed.result.chapters).toEqual([{ title: 'Chapitre premier', from: 1, to: 55 }, { title: 'Chapitre II', from: 56, to: 114 }])
    expect(summary).toMatchObject({ title: 'Le Départ de Claire', author: 'Auteur Inventé', level: 'B1', chapterCount: 2, processing: { status: 'processed', service: 'deepseek' } })
    const literature = await readImportedLiterature(book.id, { directory })
    expect(literature).toMatchObject({ id: book.id, kind: 'literature', uploaded: true, level: 'B1', title: 'Le Départ de Claire', textSource: 'text' })
    expect(literature.paragraphs).toHaveLength(114)
    expect(literature.paragraphs[0]).toBe(NOVEL[4])
    // Kept paragraphs are the imported ones, unchanged.
    expect(literature.paragraphs.every((paragraph) => NOVEL.includes(paragraph))).toBe(true)
    expect(await listImportedLiterature({ directory })).toEqual([literature])
  })
  it('reuses checked answers from the cache on a second run', async () => {
    const directory = folder()
    const provider = fakeProvider([goodLiterature])
    const store = libraryStore(directory, provider)
    const book = await importNovel(store)
    await processBook(store, book.id)
    const events = []
    await processBook(store, book.id, { onEvent: (event) => events.push(event) })
    expect(provider.calls).toHaveLength(1)
    expect(events.some((event) => event.progress?.stage === 'cached')).toBe(true)
  })
  it('fails with the reasons after a second bad answer, and the readers say it is not organised', async () => {
    const directory = folder()
    const bad = { ...goodLiterature, remove: [70] }
    const provider = fakeProvider([bad, bad])
    const store = libraryStore(directory, provider)
    const book = await importNovel(store)
    await expect(processBook(store, book.id)).rejects.toMatchObject({ message: expect.stringContaining('remove 只能写 paragraphs 里出现过的序号') })
    expect((await store.readBook(book.id)).processing).toMatchObject({ status: 'failed', error: expect.stringContaining('两次都没通过检查') })
    await expect(readImportedLiterature(book.id, { directory })).rejects.toMatchObject({ code: 'not-processed', statusCode: 404 })
    await expect(readImportedLiterature('book-ffffffffffffffff', { directory })).rejects.toBeInstanceOf(LibraryUnavailableError)
    expect(await listImportedLiterature({ directory })).toEqual([])
  })
  it('refuses a deletion over the cap', async () => {
    const short = Array.from({ length: 30 }, (_, index) => (index < 15 ? `Titre ${index + 1}` : body(index)))
    const provider = fakeProvider([{ ...goodLiterature, title: 'livre', author: '', remove: Array.from({ length: 25 }, (_, index) => index + 1), chapters: [] }, { ...goodLiterature, title: 'livre', author: '', remove: [1], chapters: [] }])
    const store = libraryStore(folder(), provider)
    const book = await importParagraphs(store, short)
    const { processed } = await processBook(store, book.id)
    expect(provider.calls[1].body.messages.at(-1).content).toContain('删掉的文字超过全书的 30%')
    expect(processed.result.removed).toEqual([1])
  })
  it('takes a title printed in capitals in the model\'s casing, and keeps the edited one after the learner renamed it', async () => {
    const paragraphs = ['LE PONT INVENTÉ', ...Array.from({ length: 20 }, (_, index) => body(index + 1))]
    const answer = { ...goodLiterature, title: 'Le Pont inventé', author: '', remove: [1], chapters: [] }
    const store = libraryStore(folder(), fakeProvider([answer, answer]))
    const book = await importParagraphs(store, paragraphs, 'pont')
    expect((await processBook(store, book.id)).book.title).toBe('Le Pont inventé')
    await store.update(book.id, { title: 'Mon pont' })
    expect((await processBook(store, book.id)).book).toMatchObject({ title: 'Mon pont', metadataEdited: true })
  })
})

// ---- A made-up magazine and textbook, stored as page texts --------------------------------------
function storeRecord(directory, record) {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, `${record.id}.json`), JSON.stringify({ title: 'Test', author: '', format: 'pdf', importedAt: '2026-11-26T00:00:00.000Z', textSource: 'text', ...record,
    paragraphs: record.pages.map((page) => page.text.replace(/\n/gu, ' ')), pageCount: record.pages.length }))
}
const HEAD = 'MAGAZINE TEST - MARS 2026'
const bodyLine = (article, n) => `Ligne ${n} du ${article} article, ou l'on parle longuement des salles de cinema et du public.`
const MAGAZINE = { id: 'book-aaaaaaaaaaaaaaaa', kind: 'magazine', title: 'Magazine test 12', pages: [
  { page: 1, text: ['COUVERTURE DU MAGAZINE', 'Numero 12'].join('\n') },
  { page: 2, text: [HEAD, 'CINEMA', 'Le retour des salles', ...[1, 2, 3].map((n) => bodyLine('premier', n)),
    'MARQUEUR-PRIVE ligne du milieu qui ne doit jamais partir vers le modele distant.', ...[5, 6, 7, 8].map((n) => bodyLine('premier', n)), '2'].join('\n') },
  { page: 3, text: [HEAD, bodyLine('premier', 9), bodyLine('premier', 10), 'LIVRES', 'Un roman discret', ...[1, 2, 3].map((n) => bodyLine('second', n)), 'Photo : Jean Dupont', '3'].join('\n') },
  { page: 4, text: [HEAD, ...[4, 5, 6].map((n) => bodyLine('second', n)), '4'].join('\n') },
] }
const goodMagazine = { title: 'Magazine test 12', skipPages: [1], dropLines: [HEAD, 'Photo : Jean Dupont'], articles: [
  { title: 'Le retour des salles', section: 'CINEMA', level: 'B2', start: { page: 2, line: 2 } },
  { title: 'Un roman discret', section: 'LIVRES', level: 'B1', start: { page: 3, line: 4 } },
] }

describe('what the preview names, and a reply that is not JSON', () => {
  it('leaves out parts with nothing in them', () => {
    expect(sendsSummary([[40, '开头 40 段'], [0, '结尾 0 段'], [2, '2 段疑似标题']], [[0, '0 段样本正文']])).toBe('开头 40 段、2 段疑似标题')
    expect(sendsSummary([[3, '开头 3 段']], [[1, '1 段样本正文']])).toBe('开头 3 段，以及 1 段样本正文')
    expect(sendsSummary([[0, '开头 0 页']], [[2, '2 页样本正文']])).toBe('2 页样本正文')
  })
  it('a short book: no 0-count part in « 会发送给 … »', async () => {
    const store = libraryStore(folder(), fakeProvider([]))
    // Every paragraph fits in the opening 40: no ending, no short candidates, and samples only if long enough.
    const book = await importParagraphs(store, Array.from({ length: 12 }, (_, index) => body(index + 1)))
    const { sends } = await processPreview(store, book.id)
    expect(sends.text).toContain('开头 12 段')
    expect(sends.text).not.toMatch(/(?:^|[、：，以及 ])0 [段页]/u)
  })
  it('shows the second sending when the connection had to ask again', async () => {
    const provider = fakeProvider([])
    provider.complete = async (bodyArg, signal, schema, options) => {
      provider.calls.push({ body: structuredClone(bodyArg), schema })
      await options?.onRetry?.({ attempt: 2, reason: 'invalid-json' })
      return { choices: [{ message: { content: JSON.stringify(goodLiterature) } }] }
    }
    const store = libraryStore(folder(), provider)
    const book = await importNovel(store)
    const events = []
    await processBook(store, book.id, { onEvent: (event) => events.push(event) })
    expect(events.filter((event) => event.type === 'progress').map((event) => event.progress)).toEqual([
      { stage: 'sending', call: 1, calls: 1, done: 0 }, { stage: 'resending', call: 1, calls: 1, done: 0, attempt: 2 }, { stage: 'checking', call: 1, calls: 1, done: 1 }, { stage: 'saving', call: 1, calls: 1, done: 1 }])
  })
})

describe('AI 整理: a reply cut off at the output limit', () => {
  // Twelve made-up pages: a cover, an article from page 2 and another from page 8, so the halves (1–6, 7–12) each hold one start.
  const TWELVE = { id: 'book-cccccccccccccccc', kind: 'magazine', title: 'Magazine douze', pages: Array.from({ length: 12 }, (_, index) => {
    const page = index + 1
    if (page === 1) return { page, text: 'COUVERTURE DU MAGAZINE DOUZE\nNumero 12' }
    if (page === 2) return { page, text: [HEAD, 'CINEMA', 'Le retour des salles', ...[1, 2, 3].map((n) => bodyLine('premier', n)), '2'].join('\n') }
    if (page === 8) return { page, text: [HEAD, 'LIVRES', 'Un roman discret', ...[1, 2, 3].map((n) => bodyLine('second', n)), '8'].join('\n') }
    return { page, text: [HEAD, ...[1, 2, 3].map((n) => bodyLine(page < 8 ? 'premier' : 'second', n + page * 10)), String(page)].join('\n') }
  }) }
  const cut = { choices: [{ message: { content: '{"title": "Magazine douze", "skipPages": [1], "dropLines": ["MAGAZ' }, finish_reason: 'length' }] }
  const firstHalf = { title: 'Magazine douze', skipPages: [1], dropLines: [HEAD], articles: [{ title: 'Le retour des salles', section: 'CINEMA', level: 'B1', start: { page: 2, line: 2 } }] }
  const secondHalf = { skipPages: [], dropLines: [HEAD], articles: [{ title: 'Un roman discret', section: 'LIVRES', level: 'B1', start: { page: 8, line: 2 } }] }

  it('sends a cut-off batch again as two halves, the first keeping the title, and keeps both answers', async () => {
    const directory = folder()
    storeRecord(directory, TWELVE)
    const provider = fakeProvider([() => cut, firstHalf, secondHalf])
    const events = []
    const { processed } = await processBook(libraryStore(directory, provider), TWELVE.id, { onEvent: (event) => events.push(event) })
    expect(provider.calls.map((call) => JSON.parse(call.body.messages[1].content).pages.map((page) => page.page))).toEqual([
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]])
    // Only the first half is asked for the issue's title; the cut-off reply is not asked to be "rewritten".
    expect(provider.calls.map((call) => 'title' in call.schema.properties)).toEqual([true, true, false])
    expect(provider.calls.every((call) => call.body.messages.length === 2)).toBe(true)
    expect(processed.result.articles.map((article) => [article.title, article.pages])).toEqual([['Le retour des salles', { from: 2, to: 7 }], ['Un roman discret', { from: 8, to: 12 }]])
    expect(events.filter((event) => event.type === 'progress' && event.progress.stage === 'sending').map((event) => [event.progress.call, event.progress.calls])).toEqual([[1, 1], [1, 2], [2, 2]])
  })
  it('says the reply was cut off when a batch is too small to halve (at least 5 pages each)', async () => {
    const directory = folder()
    storeRecord(directory, MAGAZINE)
    const provider = fakeProvider([() => cut])
    const store = libraryStore(directory, provider)
    const failure = processBook(store, MAGAZINE.id)
    await expect(failure).rejects.toMatchObject({ statusCode: 502 })
    await failure.catch((error) => {
      expect(error.message).toContain('DeepSeek 的回答超过输出上限被截断：第 1–4 页这一批（4 页），已经拆到不能再拆（每批至少 5 页）')
      expect(error.message).not.toContain('JSON')
    })
    expect(provider.calls).toHaveLength(1)
  })
})

describe('AI 整理: magazine', () => {
  it('splits an issue into articles cut from the page text, without the heads, folios and captions', async () => {
    const directory = folder()
    storeRecord(directory, MAGAZINE)
    const provider = fakeProvider([goodMagazine])
    const store = libraryStore(directory, provider)
    const { processed, book } = await processBook(store, MAGAZINE.id)
    expect(sentText(provider)).not.toContain('MARQUEUR-PRIVE')
    expect(book).toMatchObject({ articleCount: 2, processing: { status: 'processed' } })
    const [first, second] = processed.result.articles
    expect(first).toMatchObject({ id: `${MAGAZINE.id}-a1`, title: 'Le retour des salles', section: 'CINEMA', level: 'B2', pages: { from: 2, to: 3 } })
    expect(first.paragraphs).toEqual([...[1, 2, 3].map((n) => bodyLine('premier', n)), 'MARQUEUR-PRIVE ligne du milieu qui ne doit jamais partir vers le modele distant.', ...[5, 6, 7, 8, 9, 10].map((n) => bodyLine('premier', n))])
    expect(second.paragraphs).toEqual([1, 2, 3, 4, 5, 6].map((n) => bodyLine('second', n)))
    expect(second.id).toMatch(/^[a-z0-9-]+$/u)
    const reading = await readImportedMagazineArticle(second.id, { directory })
    expect(reading).toMatchObject({ issue: { id: MAGAZINE.id, title: 'Magazine test 12', documentId: MAGAZINE.id, textSource: 'text' },
      article: { id: second.id, issueId: MAGAZINE.id, title: 'Un roman discret', section: 'LIVRES', level: 'B1', pages: [3, 4] }, sequence: { index: 2, total: 2 } })
    expect(reading.article.spreads.map((spread) => spread.page)).toEqual([3, 4])
    expect(reading.article.spreads[0].text).not.toContain('Photo')
    expect((await listImportedMagazineArticles({ directory })).map((article) => article.id)).toEqual([first.id, second.id])
    await expect(readImportedMagazineArticle(`${MAGAZINE.id}-a9`, { directory })).rejects.toMatchObject({ code: 'not-found' })
    // Changing the kind afterwards needs a new organisation: the result is kept but no longer read.
    expect(await store.update(MAGAZINE.id, { kind: 'textbook' })).toMatchObject({ kind: 'textbook', processing: { status: 'stale' } })
    expect(await listImportedMagazineArticles({ directory })).toEqual([])
    await expect(readImportedTextbook(MAGAZINE.id, { directory })).rejects.toMatchObject({ code: 'not-processed' })
  })
  it('puts right a title copied a little off and leaves out lines to drop that are not on the page, without asking again', async () => {
    const directory = folder()
    storeRecord(directory, MAGAZINE)
    const provider = fakeProvider([{ ...goodMagazine, dropLines: ['Légende inventée', HEAD, 'Photo : Jean Dupont'], articles: [{ ...goodMagazine.articles[0], title: 'Le retour des sales' }, goodMagazine.articles[1]] }])
    const { processed } = await processBook(libraryStore(directory, provider), MAGAZINE.id)
    expect(provider.calls).toHaveLength(1)
    expect(processed.result.articles.map((article) => article.title)).toEqual(['Le retour des salles', 'Un roman discret'])
    expect(processed.result.dropLines).toEqual([HEAD, 'Photo : Jean Dupont'])
  })
  // An issue imported under its file name, with the name printed in capitals on the cover.
  const NAMED = { ...MAGAZINE, title: 'gazette-inventee', pages: [{ page: 1, text: 'LA GAZETTE INVENTÉE\nNumero 12' }, ...MAGAZINE.pages.slice(1)] }
  it('renames the issue to the title on its cover, in the model\'s casing when the cover is in capitals', async () => {
    const directory = folder()
    storeRecord(directory, NAMED)
    const provider = fakeProvider([{ ...goodMagazine, title: 'La Gazette inventée' }])
    const store = libraryStore(directory, provider)
    const { processed, book } = await processBook(store, NAMED.id)
    expect(provider.calls[0].schema.required).toContain('title')
    expect(processed.result.title).toBe('La Gazette inventée')
    expect(book).toMatchObject({ title: 'La Gazette inventée', author: '' })
    expect((await readImportedMagazineArticle(`${NAMED.id}-a1`, { directory })).issue.title).toBe('La Gazette inventée')
  })
  it('writes a title the model left in capitals back in sentence case', async () => {
    const directory = folder()
    storeRecord(directory, NAMED)
    const { book } = await processBook(libraryStore(directory, fakeProvider([{ ...goodMagazine, title: 'LA GAZETTE INVENTÉE' }])), NAMED.id)
    expect(book.title).toBe('La gazette inventée')
  })
  it('keeps the current title when the issue title is not in what was sent, and a title the learner typed', async () => {
    const directory = folder()
    storeRecord(directory, NAMED)
    const provider = fakeProvider([{ ...goodMagazine, title: 'Le Journal imaginaire' }])
    const store = libraryStore(directory, provider)
    const { processed } = await processBook(store, NAMED.id)
    expect(provider.calls).toHaveLength(1)
    expect(processed.result.title).toBe('gazette-inventee')
    await store.update(NAMED.id, { title: 'Ma gazette' })
    const again = await processBook(libraryStore(directory, fakeProvider([{ ...goodMagazine, title: 'LA GAZETTE INVENTÉE' }])), NAMED.id)
    // Still in capitals after the check: sentence case in the result; the learner's title stays in the record.
    expect(again.processed.result.title).toBe('La gazette inventée')
    expect(again.book).toMatchObject({ title: 'Ma gazette', metadataEdited: true })
  })
})

const TEXTBOOK = { id: 'book-bbbbbbbbbbbbbbbb', kind: 'textbook', title: 'methode-test', pages: [
  { page: 1, text: 'METHODE TEST A2\nEditions Inventees' },
  { page: 2, text: 'Sommaire\nUnite 1 Se presenter 2\nUnite 2 En ville 5' },
  ...[3, 4, 5].map((page) => ({ page, text: `${page === 4 ? 'Unite 1 Se presenter\n' : ''}Texte de la page ${page} avec des exercices de grammaire.\n${page - 2}` })),
  { page: 6, text: 'Bonjour, je m appelle Claire et j habite a Lyon.\n4' },
  { page: 7, text: 'Unite 2 En ville\nOu est la gare ? Demandez votre chemin.\n5' },
  { page: 8, text: 'Ecoutez la piste 12 et repondez aux questions.\n6' },
] }

describe('AI 整理: textbook', () => {
  it('levels the book and lists its sections as PDF page ranges', async () => {
    const directory = folder()
    storeRecord(directory, TEXTBOOK)
    const provider = fakeProvider([{ title: 'Methode test A2', author: 'Editions Inventees', level: 'A2', levelReasonZh: '面向初级学习者。',
      sections: [{ title: 'Unite 1 Se presenter', startPage: 4 }, { title: 'Unite 2 En ville', startPage: 7 }], exercisePages: [5], listeningPages: [8] }])
    const { book, processed } = await processBook(libraryStore(directory, provider), TEXTBOOK.id)
    expect(processed.result).toMatchObject({ title: 'Methode test A2', author: 'Editions Inventees' })
    expect(book).toMatchObject({ title: 'Methode test A2', author: 'Editions Inventees', level: 'A2', sectionCount: 2 })
    const textbook = await readImportedTextbook(TEXTBOOK.id, { directory })
    expect(textbook).toMatchObject({ kind: 'textbook', level: 'A2', pageCount: 8, exercisePages: [5], listeningPages: [8],
      sections: [{ title: 'Unite 1 Se presenter', pages: { from: 4, to: 6 } }, { title: 'Unite 2 En ville', pages: { from: 7, to: 8 } }] })
    expect(await readImportedTextbookPages(TEXTBOOK.id, [7, 8], { directory })).toMatchObject({ accuracy: 'original', section: 'Unite 2 En ville', pages: [{ page: 7 }, { page: 8 }] })
    await expect(readImportedTextbookPages(TEXTBOOK.id, [7, 9], { directory })).rejects.toMatchObject({ statusCode: 400 })
    await expect(readImportedLiterature(TEXTBOOK.id, { directory })).rejects.toMatchObject({ code: 'not-found' })
  })
  it('asks again for an author that is not printed, and leaves the author empty when none is given', async () => {
    const directory = folder()
    storeRecord(directory, TEXTBOOK)
    const answer = { title: 'METHODE TEST A2', level: 'A2', levelReasonZh: '面向初级学习者。', sections: [{ title: 'Unite 1 Se presenter', startPage: 4 }], exercisePages: [], listeningPages: [] }
    const provider = fakeProvider([{ ...answer, author: 'Editions Imaginaires' }, { ...answer, author: '' }])
    const { book } = await processBook(libraryStore(directory, provider), TEXTBOOK.id)
    expect(provider.calls[1].body.messages.at(-1).content).toContain('作者「Editions Imaginaires」在原文里找不到')
    expect(book).toMatchObject({ title: 'Methode test a2', author: '' })
  })
  it('leaves an author in capitals as printed', async () => {
    const directory = folder()
    storeRecord(directory, { ...TEXTBOOK, pages: [{ page: 1, text: 'METHODE TEST A2\nEDITIONS INVENTEES' }, ...TEXTBOOK.pages.slice(1)] })
    const provider = fakeProvider([{ title: 'METHODE TEST A2', author: 'EDITIONS INVENTEES', level: 'A2', levelReasonZh: '面向初级学习者。',
      sections: [{ title: 'Unite 1 Se presenter', startPage: 4 }], exercisePages: [], listeningPages: [] }])
    const { book } = await processBook(libraryStore(directory, provider), TEXTBOOK.id)
    expect(book).toMatchObject({ title: 'Methode test a2', author: 'EDITIONS INVENTEES' })
  })
})

describe('the 书库 routes', () => {
  async function serve(store) {
    const routes = createUploadedBookRoutes(store)
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://local')
      if (!await routes(request, url, response)) { response.writeHead(404); response.end() }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }) }
  }
  const lines = (text) => text.trim().split('\n').map((line) => JSON.parse(line))
  const waitFor = async (check) => { for (let tries = 0; tries < 200 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 10)); expect(check()).toBe(true) }

  it('imports with ?kind=, patches, streams the organisation as ndjson and deletes everything derived', async () => {
    const directory = folder()
    // The TXT's first line is taken as the title and out of the text, so the answer's numbers are one lower.
    const provider = fakeProvider([{ ...goodLiterature, remove: [1, 2, 3, 59, 60], chapters: [{ start: 3, title: 'Chapitre premier' }, { start: 59, title: 'Chapitre II' }] }])
    const store = libraryStore(directory, provider)
    const { base, close } = await serve(store)
    try {
      const refused = await fetch(`${base}/api/library/books?kind=textbook`, { method: 'POST', body: Buffer.from(NOVEL.join('\n\n')), headers: { 'X-Parcours-File-Name': 'livre.txt' } })
      expect(refused.status).toBe(422)
      const created = await fetch(`${base}/api/library/books`, { method: 'POST', body: Buffer.from(NOVEL.join('\n\n')), headers: { 'X-Parcours-File-Name': 'livre.txt' } })
      expect(created.status).toBe(201)
      const { book } = await created.json()
      expect(book).toMatchObject({ title: 'Le Départ de Claire', paragraphCount: NOVEL.length - 1 })
      const patched = await fetch(`${base}/api/library/books/${book.id}`, { method: 'PATCH', body: JSON.stringify({ author: 'Quelqu’un' }) })
      expect((await patched.json()).book).toMatchObject({ author: 'Quelqu’un', metadataEdited: true })
      expect((await (await fetch(`${base}/api/library/books/${book.id}/process`)).json()).sends.text).toContain('会发送给 DeepSeek')
      expect((await fetch(`${base}/api/library/books/${book.id}/processed`)).status).toBe(404)
      const stream = await fetch(`${base}/api/library/books/${book.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      expect(stream.headers.get('content-type')).toContain('application/x-ndjson')
      const events = lines(await stream.text())
      expect(events[0]).toMatchObject({ type: 'sends', sends: { calls: 1 } })
      expect(events.at(-1)).toMatchObject({ type: 'result', result: { book: { processing: { status: 'processed' }, author: 'Quelqu’un' } } })
      expect((await (await fetch(`${base}/api/library/books/${book.id}/processed`)).json()).result.chapters).toHaveLength(2)
      mkdirSync(join(directory, 'ocr', book.id), { recursive: true })
      const removed = await fetch(`${base}/api/library/books/${book.id}`, { method: 'DELETE' })
      expect(await removed.json()).toEqual({ deleted: true, id: book.id })
      expect(readdirSync(directory).filter((name) => name.startsWith('book-'))).toEqual([])
      expect(existsSync(join(directory, 'cache', book.id))).toBe(false)
      expect(existsSync(join(directory, 'ocr', book.id))).toBe(false)
      expect((await fetch(`${base}/api/library/books/${book.id}`)).status).toBe(404)
      await expect(readImportedLiterature(book.id, { directory })).rejects.toMatchObject({ code: 'not-found' })
    } finally { await close() }
  })
  it('runs one organisation per book, cancels when the connection closes, and a delete stops a running one', async () => {
    const directory = folder()
    const hang = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    const provider = fakeProvider([hang, hang])
    const store = libraryStore(directory, provider)
    const book = await importNovel(store)
    const { base, close } = await serve(store)
    try {
      const controller = new AbortController()
      const response = await fetch(`${base}/api/library/books/${book.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal })
      const reader = response.body.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('"type":"sends"')
      await waitFor(() => provider.calls.length === 1)
      const second = await fetch(`${base}/api/library/books/${book.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      expect(second.status).toBe(409)
      controller.abort()
      await waitFor(() => !store.processing.has(book.id))
      expect((await store.readBook(book.id)).processing).toEqual({ status: 'unprocessed' })
      // A delete while organising stops the job first, then removes the book.
      const running = processBook(store, book.id).catch((error) => error)
      await waitFor(() => provider.calls.length === 2)
      expect((await store.readBook(book.id)).processing.status).toBe('processing')
      await store.remove(book.id)
      expect((await running).name).toBe('AbortError')
      expect(existsSync(join(directory, `${book.id}.json`))).toBe(false)
      expect(existsSync(join(directory, `${book.id}.status.json`))).toBe(false)
    } finally { await close() }
  })
  it('starts only one organisation when two requests for the same book arrive together', async () => {
    const directory = folder()
    const hang = (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    const provider = fakeProvider([hang, hang])
    const store = libraryStore(directory, provider)
    const book = await importNovel(store)
    // Direct calls: the second is refused before the first has read the book or 设置.
    const first = processBook(store, book.id).catch((error) => error), second = processBook(store, book.id).catch((error) => error)
    expect(await second).toMatchObject({ statusCode: 409 })
    await waitFor(() => provider.calls.length === 1)
    await store.remove(book.id)
    expect((await first).name).toBe('AbortError')
    // Over HTTP, sent at the same moment: one stream, one 409, one model call.
    const again = await importNovel(libraryStore(directory, provider))
    const { base, close } = await serve(store)
    try {
      const controller = new AbortController()
      const send = () => fetch(`${base}/api/library/books/${again.id}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal })
      const responses = await Promise.all([send(), send()])
      expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
      await waitFor(() => provider.calls.length === 2)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(provider.calls).toHaveLength(2)
      controller.abort()
      await waitFor(() => !store.processing.has(again.id))
    } finally { await close() }
  })
  it('lets a restore pause stop an organisation that is still reading the book, and refuses new ones while paused', async () => {
    const directory = folder(), provider = fakeProvider([])
    let release
    const store = libraryStore(directory, provider, { settings: () => new Promise((resolve) => { release = () => resolve({ generationService: 'deepseek' }) }) })
    const book = await importNovel(store)
    const running = processBook(store, book.id).catch((error) => error)
    expect(store.processing.has(book.id)).toBe(true)
    const paused = store.pause()
    await waitFor(() => typeof release === 'function')
    release()
    const resume = await paused
    expect((await running).name).toBe('AbortError')
    expect(provider.calls).toHaveLength(0)
    expect(existsSync(join(directory, `${book.id}.status.json`))).toBe(false)
    await expect(processBook(store, book.id)).rejects.toMatchObject({ statusCode: 409 })
    resume()
  })
})

describe('matching the original text', () => {
  it('returns the words as printed, ignoring case and apostrophe style only', () => {
    expect(findOriginal('CHAPITRE PREMIER — L’arrivée', "chapitre premier — l'arrivée")).toBe('CHAPITRE PREMIER — L’arrivée')
    expect(findOriginal('Chapitre premier', 'Chapitre premier.')).toBe('Chapitre premier')
    expect(findOriginal('Chapitre premier', 'Chapitre 1')).toBeUndefined()
  })
  it('turns a title left in capitals into French sentence case, and leaves the rest', () => {
    expect(sentenceCaseTitle('LA GAZETTE INVENTÉE')).toBe('La gazette inventée')
    expect(sentenceCaseTitle('CAHIER DE FRANÇAIS INVENTÉ')).toBe('Cahier de français inventé')
    expect(sentenceCaseTitle('« L’ÉCHO DU SOIR »')).toBe('« L’écho du soir »')
    expect(sentenceCaseTitle('ABC 12')).toBe('ABC 12')
    expect(sentenceCaseTitle('La Gazette INVENTÉE')).toBe('La Gazette INVENTÉE')
  })
  it('keeps the model\'s casing of a title only when the print is all capitals and nothing but case differs', () => {
    expect(originalTitle('— LA GAZETTE INVENTÉE —', 'La Gazette inventée')).toBe('La Gazette inventée')
    // Not capitals: the printed form wins.
    expect(originalTitle('La Gazette inventée', 'LA GAZETTE INVENTÉE')).toBe('La Gazette inventée')
    // Capitals, but the apostrophe differs too: the printed form wins.
    expect(originalTitle('L’ÉCHO DU QUARTIER', "L'Écho du quartier")).toBe('L’ÉCHO DU QUARTIER')
    // A dropped accent, a changed or an added word is not in the text at all.
    expect(originalTitle('LA GAZETTE INVENTÉE', 'La Gazette inventee')).toBeUndefined()
    expect(originalTitle('LA GAZETTE INVENTÉE', 'La Gazette inventée du soir')).toBeUndefined()
  })
})

// ---- Batches that do not pass, sent two at a time ------------------------------------------------
describe('AI 整理: one batch at fault, the others kept', () => {
  // Ninety made-up pages, three batches of 30: an article opens each batch; the third is a short review printed without a title.
  const REVIEW_FIRST = 'Une petite salle de quartier rouvre ses portes avec un programme de films oublies et de debats le dimanche soir.'
  const NINETY = { id: 'book-dddddddddddddddd', kind: 'magazine', title: 'Magazine quatre-vingt-dix', pages: Array.from({ length: 90 }, (_, index) => {
    const page = index + 1
    const who = page < 31 ? 'premier' : page < 61 ? 'second' : 'troisieme'
    const filler = [1, 2, 3].map((n) => bodyLine(who, n + page * 10))
    if (page === 1) return { page, text: 'COUVERTURE DU MAGAZINE\nNumero 90' }
    if (page === 2) return { page, text: [HEAD, 'CINEMA', 'Le retour des salles', ...filler, '2'].join('\n') }
    if (page === 31) return { page, text: [HEAD, 'LIVRES', 'Un roman discret', ...filler, '31'].join('\n') }
    if (page === 61) return { page, text: [HEAD, REVIEW_FIRST, ...filler, '61'].join('\n') }
    return { page, text: [HEAD, ...filler, String(page)].join('\n') }
  }) }
  const answers = {
    1: { title: 'Magazine quatre-vingt-dix', skipPages: [1], dropLines: [HEAD], articles: [{ title: 'Le retour des salles', section: 'CINEMA', level: 'B1', start: { page: 2, line: 2 } }] },
    31: { skipPages: [], dropLines: [HEAD], articles: [{ title: 'Un roman discret', section: 'LIVRES', level: 'B2', start: { page: 31, line: 2 } }] },
    // No title on the page: the model leaves it empty.
    61: { skipPages: [], dropLines: [HEAD], articles: [{ title: '', section: '', level: 'B1', start: { page: 61, line: 2 } }] },
  }
  const badSecond = { ...answers[31], articles: [{ ...answers[31].articles[0], level: 'Z9' }] }
  /** A stand-in that answers by the batch's first page; `hold` keeps every call open until released or aborted. */
  function routedProvider(answerFor, { hold = false } = {}) {
    const calls = [], waiting = []
    let open = 0, most = 0
    return {
      calls, model: 'fake-model', waiting, get most() { return most }, get open() { return open },
      async complete(body, signal) {
        const pages = JSON.parse(body.messages[1].content).pages.map((page) => page.page)
        const call = { pages, retry: body.messages.length > 2, body: structuredClone(body), signal }
        calls.push(call); open++; most = Math.max(most, open)
        try {
          if (hold) await new Promise((resolve, reject) => { waiting.push(resolve); signal?.addEventListener('abort', () => reject(signal.reason), { once: true }) })
          else await new Promise((resolve) => setTimeout(resolve, 5))
          return { choices: [{ message: { content: JSON.stringify(answerFor(pages[0], call)) }, finish_reason: 'stop' }] }
        } finally { open-- }
      },
    }
  }
  const waitFor = async (check) => { for (let tries = 0; tries < 300 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 5)); expect(check()).toBe(true) }
  const cacheFiles = (directory) => (existsSync(join(directory, 'cache', NINETY.id)) ? readdirSync(join(directory, 'cache', NINETY.id)) : [])

  it('names an article without a title after its first line, which stays in the text', async () => {
    const directory = folder()
    storeRecord(directory, NINETY)
    const provider = routedProvider((first) => answers[first])
    const { processed } = await processBook(libraryStore(directory, provider), NINETY.id)
    expect(provider.calls).toHaveLength(3)
    expect(provider.calls.some((call) => call.retry)).toBe(false)
    const review = processed.result.articles[2]
    expect(review.title).toBe(untitledTitle(REVIEW_FIRST))
    expect(review.title.length).toBeLessThanOrEqual(UNTITLED_TITLE_MAX)
    expect(REVIEW_FIRST.startsWith(review.title)).toBe(true)
    expect(review.paragraphs[0]).toContain(REVIEW_FIRST)
    expect(processed.result.articles.map((article) => article.title).slice(0, 2)).toEqual(['Le retour des salles', 'Un roman discret'])
  })
  it('finishes and caches the other batches when one fails, names the batch and the article, and sends only that one again', async () => {
    const directory = folder()
    storeRecord(directory, NINETY)
    const provider = routedProvider((first) => (first === 31 ? badSecond : answers[first]))
    const events = []
    const store = libraryStore(directory, provider)
    const failure = await processBook(store, NINETY.id, { onEvent: (event) => events.push(event) }).catch((error) => error)
    expect(failure.message).toContain('3 批里有 1 批没整理成')
    expect(failure.message).toContain('第 31–60 页没通过：两次都没通过检查：第 1 篇（第 31 页第 2 行）level 必须是 A1、A2、B1、B2、C1 之一')
    expect(failure.message).toContain('可以单独重试没通过的批次')
    // The repair round names the same article and field.
    expect(provider.calls.find((call) => call.retry).body.messages.at(-1).content).toContain('第 1 篇（第 31 页第 2 行）level 必须是')
    expect(provider.calls.map((call) => call.pages[0]).sort((a, b) => a - b)).toEqual([1, 31, 31, 61])
    expect(cacheFiles(directory)).toHaveLength(2)
    const progress = events.filter((event) => event.type === 'progress').map((event) => event.progress)
    expect(progress.filter((item) => item.stage === 'failed')).toEqual([{ stage: 'failed', call: 2, calls: 3, done: expect.any(Number) }])
    expect(Math.max(...progress.map((item) => item.done))).toBe(3)
    const { processing } = await store.readBook(NINETY.id)
    expect(processing).toMatchObject({ status: 'failed', error: failure.message, batches: { total: 3, failed: 1, pages: ['第 31–60 页'] } })
    expect((await processPreview(store, NINETY.id)).sends.text).toContain('这次只重试没通过的 1 批')

    const retry = routedProvider((first) => answers[first])
    const { processed } = await processBook(libraryStore(directory, retry), NINETY.id)
    expect(retry.calls.map((call) => call.pages[0])).toEqual([31])
    expect(processed.result.articles.map((article) => article.title.slice(0, 20))).toEqual(['Le retour des salles', 'Un roman discret', untitledTitle(REVIEW_FIRST).slice(0, 20)])
    expect((await store.readBook(NINETY.id)).processing).toMatchObject({ status: 'processed' })
  })
  it('sends two batches at a time, and Codex one', async () => {
    const directory = folder()
    storeRecord(directory, NINETY)
    const deepseek = routedProvider((first) => answers[first])
    await processBook(libraryStore(directory, deepseek), NINETY.id)
    expect(LIBRARY_CONCURRENCY).toBe(2)
    expect(deepseek.most).toBe(2)
    rmSync(join(directory, 'cache'), { recursive: true, force: true })
    const codex = routedProvider((first) => answers[first])
    await processBook(libraryStore(directory, codex, { settings: async () => ({ generationService: 'codex' }) }), NINETY.id)
    expect(codex.calls).toHaveLength(3)
    expect(codex.most).toBe(1)
  })
  it('stops every call in flight when cancelled, sends no more and writes nothing', async () => {
    const directory = folder()
    storeRecord(directory, NINETY)
    const provider = routedProvider((first) => answers[first], { hold: true })
    const store = libraryStore(directory, provider)
    const controller = new AbortController()
    const running = processBook(store, NINETY.id, { signal: controller.signal }).catch((error) => error)
    await waitFor(() => provider.open === 2)
    controller.abort()
    expect((await running).name).toBe('AbortError')
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls.every((call) => call.signal.aborted)).toBe(true)
    expect(provider.open).toBe(0)
    expect(cacheFiles(directory)).toEqual([])
    expect(existsSync(join(directory, `${NINETY.id}.status.json`))).toBe(false)
    expect(store.processing.has(NINETY.id)).toBe(false)
  })
})

describe('what the checks put right, and what they do not', () => {
  const chunkOf = (record) => processingPlan(record).chunks[0]
  it('names the article and the field in each error', () => {
    const chunk = chunkOf(MAGAZINE)
    const answer = chunk.normalize({ ...goodMagazine, articles: [goodMagazine.articles[1], { ...goodMagazine.articles[0], level: 'Z' }, { title: 'X', section: '', level: 'B1', start: { page: 9, line: 1 } }, { title: 'X', level: 'B1', start: { page: 3, line: 7 } }] })
    expect(chunk.validate(answer)).toEqual([
      '第 2 篇（第 2 页第 2 行）level 必须是 A1、A2、B1、B2、C1 之一',
      '第 2 篇（第 2 页第 2 行）排在第 1 篇（第 3 页第 4 行）之前或同一行；articles 必须按页码和行号升序',
      '第 3 篇（第 9 页第 1 行）开始页不在本批（第 1–4 页）',
      '第 4 篇（第 3 页第 7 行）缺少字段 section',
      // Line 7 of page 3 is a body line the outline did not send.
      '第 4 篇（第 3 页第 7 行）这一行不在 lines 里；start 只能写 lines 里出现过的行',
    ])
    expect(chunk.validate(chunk.normalize({ ...goodMagazine, articles: [{ title: 'Le retour des salles', section: '', level: 'B1', start: { page: 2 } }] }))).toEqual(['第 1 篇的 start 必须是 { page, line }，两个都是整数'])
  })
  it('fills an empty title from the start line, cut to 80 characters at a word', () => {
    const long = `${'Un tres long debut de critique sans titre qui continue encore et encore '.repeat(2)}fin.`
    expect(untitledTitle(long).length).toBeLessThanOrEqual(UNTITLED_TITLE_MAX)
    expect(long.startsWith(untitledTitle(long))).toBe(true)
    expect(untitledTitle('Court debut.')).toBe('Court debut')
    const chunk = chunkOf(MAGAZINE)
    const answer = chunk.normalize({ ...goodMagazine, articles: [{ ...goodMagazine.articles[0], title: '  ' }, goodMagazine.articles[1]] })
    expect(answer.articles[0]).toMatchObject({ title: 'CINEMA', untitled: true })
    expect(chunk.validate(answer)).toEqual([])
  })
  it('takes the closest line within two lines of the start, and nothing beyond the thresholds', () => {
    const page = ['MAGAZINE TEST', 'CINEMA', 'Le retour des salles obscures', 'Une ligne de texte courant.', 'Encore du texte.', 'Une autre rubrique lointaine']
    expect(titleDistance('Le retour des salles obscures', 'Le retour des salle obscures')).toBeLessThanOrEqual(TITLE_MAX_EDIT_SHARE)
    expect(nearestTitle(page, 2, 'Le retour des salle obscures')).toBe('Le retour des salles obscures')
    // Contained, and long enough a share of the line.
    expect(nearestTitle(page, 2, 'Le retour des salles')).toBe('Le retour des salles obscures')
    // Too short a share of the line, too different, or more than two lines away.
    expect(nearestTitle(page, 2, 'Le retour')).toBeUndefined()
    expect(nearestTitle(page, 2, 'Le grand depart des salles')).toBeUndefined()
    expect(nearestTitle(page, 2, 'Une autre rubrique lointaine')).toBeUndefined()
    expect(nearestTitle(page, 4, 'Une autre rubrique lointain')).toBe('Une autre rubrique lointaine')
    expect(TITLE_NEAR_LINES).toBe(2)
    expect(TITLE_MIN_CONTAINED_SHARE).toBe(0.6)
    // A title too far from anything printed: the article is named after its start line instead.
    const chunk = chunkOf(MAGAZINE)
    const answer = chunk.normalize({ ...goodMagazine, articles: [{ ...goodMagazine.articles[0], title: 'Un titre tout a fait invente' }, goodMagazine.articles[1]] })
    expect(answer.articles[0]).toMatchObject({ title: 'CINEMA', untitled: true })
  })
  it('leaves out lines to drop that are not on the pages, and pages to skip outside the batch or with an article', () => {
    const chunk = chunkOf(MAGAZINE)
    const answer = chunk.normalize({ ...goodMagazine, skipPages: [1, 2, 9], dropLines: ['Légende inventée', HEAD, 'photo : jean dupont'] })
    expect(answer.dropLines).toEqual([HEAD, 'photo : jean dupont'])
    expect(answer.skipPages).toEqual([1])
    expect(chunk.validate(answer)).toEqual([])
  })
})
