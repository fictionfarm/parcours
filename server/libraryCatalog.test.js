// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bookSourceHash, createUploadedBooks } from './uploadedBooks.mjs'
import { createLibraryCovers } from './libraryCovers.mjs'
import { cahiersIssueInfo, cleanLiteratureTitle, createLibraryCatalog, createLibraryCatalogRoutes, defaultSources, EDITOR_CHECK, findIssueEditor, indexPageTexts } from './libraryCatalog.mjs'
import { TEXTBOOK_CREDITS } from './textbookCredits.mjs'

// Every issue, text, textbook and book here is made up for this test. No real index, PDF or model is read or called;
// the learn folder, the books folder and the cover cache are temporary folders.
const made = []
const temp = () => { const root = mkdtempSync(join(tmpdir(), 'parcours-catalog-')); made.push(root); return root }
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

const BUNDLED_NOV = 'cahiers-aaaaaaaaaaaa', BUNDLED_OCT = 'cahiers-bbbbbbbbbbbb'
const article = (id, fields) => ({ id, title: `Titre ${id}`, pages: [5, 6], readMinutes: 4, level: 'B1', author: '', texts: ['Un texte sans signature.\nIl continue ici.'], ...fields })

function setup({ provider, settings = { generationService: 'deepseek' }, generation, issues } = {}) {
  const root = temp()
  const learn = join(root, 'learn'), booksDir = join(root, 'books'), assets = join(root, 'assets')
  mkdirSync(learn, { recursive: true }); mkdirSync(assets, { recursive: true })
  const issuePdf = join(assets, 'revue.pdf'); writeFileSync(issuePdf, 'pdf inventé')
  const editoPdf = join(assets, 'edito.pdf'); writeFileSync(editoPdf, 'pdf inventé')
  const textbookDir = join(assets, 'latelier-b1'); mkdirSync(join(textbookDir, 'pages'), { recursive: true }); writeFileSync(join(textbookDir, 'pages', '0001.png'), 'png inventé')
  // A book kept as HTML pages: its first page shows one picture from the book's assets, which is the cover.
  const htmlDir = join(assets, 'none-1'); mkdirSync(join(htmlDir, 'pages'), { recursive: true }); mkdirSync(join(htmlDir, 'assets', 'images'), { recursive: true })
  writeFileSync(join(htmlDir, 'pages', 'front-1.html'), '<div><img class="p" src="/api/textbooks/latelier-a1-cahier/assets/images/img-1-1.jpg"></div>')
  writeFileSync(join(htmlDir, 'assets', 'images', 'img-1-1.jpg'), 'jpg inventé')
  const sources = {
    cahiers: async () => issues ?? [
      { id: BUNDLED_NOV, title: 'Cahiers du cinéma · Novembre 2026', number: '836', pageCount: 100, month: 202611, path: issuePdf, articles: [
        // The local rules read Jean Dupont here; the index names him in October, so he is someone it knows (认人).
        article('article-00000000000001', { section: 'Éditorial', texts: ['Par Jean Dupont\nLe cinéma revient.'] }),
        article('article-00000000000002', { section: 'Éditorial', author: 'Anne Index', level: 'B2' }),
        // No byline the local rules read, but one « par » candidate for 补全作者.
        article('article-00000000000003', { section: 'Cahier critique', texts: ['Une critique inventée.\nElle se lit bien, vue par Léa Songe pour la revue.'] }),
        article('article-00000000000004', {}),
      ] },
      { id: BUNDLED_OCT, title: 'Cahiers du cinéma · Octobre 2026', number: '835', pageCount: 90, month: 202610, articles: [article('article-00000000000010', { author: 'Jean Dupont' })] },
    ],
    literature: async () => [
      { id: 'conte-zola', title: 'Le_Conte inventé', author: 'Paul Zola', level: 'A2', paragraphs: ['a', 'b', 'c', 'd'] },
      { id: 'conte-abel', title: 'Un matin', author: 'Anne Àbel', level: 'B1', paragraphs: ['a', 'b'] },
    ],
    textbooks: async () => [
      { id: 'latelier-b1', dir: textbookDir, manifest: { id: 'latelier-b1', title: "L'atelier B1", pageCount: 10, pages: [{ key: '0001', page: 1 }],
        units: [{ unit: '1', title: 'Jardin', startPage: 2, endPage: 4 }, { unit: '2', title: 'Mer', startPage: 5, endPage: 9 }] } },
      { id: 'latelier-a1-cahier', dir: join(assets, 'none-1'), manifest: { id: 'latelier-a1-cahier', title: "L'atelier A1 · Cahier", pageCount: 4, pages: [{ key: 'front-1' }], sections: [{ title: 'Partie', startPage: 1, endPage: 4 }] } },
      { id: 'latelier-a1', dir: join(assets, 'none-2'), manifest: { id: 'latelier-a1', title: "L'atelier A1", pageCount: 20, authors: ['Auteure Inventée'] } },
    ],
    edito: async () => [{ kind: 'student', title: 'Édito B2 · 学生用书', pdf: editoPdf, tracks: [{ number: 1, title: 'Une piste', page: 13 }, { number: 2 }] }],
    credits: async () => ({ textbooks: { 'latelier-b1': { publisher: 'Didier' }, 'latelier-a1-cahier': { publisher: 'Didier' }, 'edito-student': { publisher: 'Didier' } } }),
  }
  const books = createUploadedBooks({ directory: booksDir, ocr: false })
  const covers = createLibraryCovers({ directory: join(root, 'cache', 'library-covers') })
  const calls = { firstPage: 0, edge: 0 }
  const render = {
    firstPage: async () => { calls.firstPage++; return Buffer.from('png') },
    edgeTexts: async () => { calls.edge++; return ['Revue\nRédacteur en chef : Marc Lenoir'] },
    jpeg: async (bytes) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from(bytes)]),
  }
  const catalog = createLibraryCatalog({ learnDirectory: () => learn, books, covers, sources, render, settings: async () => settings,
    generation: generation ?? { provider }, now: () => new Date('2026-12-04T08:00:00Z') })
  return { root, learn, books, covers, catalog, calls, issuePdf }
}

/** An imported record written as the import would, with an AI result when `articles` are given. */
async function importMagazine(books, { id, fileName, pages, articles, importedAt = '2026-12-01T08:00:00.000Z', ...rest }) {
  const record = { id, kind: 'magazine', title: fileName.replace(/\.pdf$/u, ''), author: '', format: 'pdf', importedAt, textSource: 'text',
    source: { fileName, sha256: id.padEnd(64, '0'), bytes: 10 }, paragraphs: pages.map((page) => page.text), pages, pageCount: pages.length, ...rest }
  await books.writeRecord(record)
  if (articles) writeFileSync(books.paths(id).processed, JSON.stringify({ bookId: id, kind: 'magazine', sourceHash: bookSourceHash(record), processedAt: '2026-12-02T08:00:00.000Z',
    result: { title: record.title, articles, skipPages: [], dropLines: [] } }))
  return record
}
const importedArticle = (bookId, n, text, fields = {}) => ({ id: `${bookId}-a${n}`, title: `Article ${n}`, section: '', level: 'B2', pages: { from: n, to: n }, start: { page: n, line: 1 },
  paragraphs: [text], spreads: [{ page: n, text }], ...fields })

const ids = (items, segment) => items.filter((item) => item.segment === segment).sort((a, b) => (a.sort < b.sort ? -1 : 1)).map((item) => item.id)

describe('imported issue titles', () => {
  it('reads the number and month from the text, double months included', () => {
    expect(cahiersIssueInfo({ pages: [{ text: 'CAHIERS DU CINÉMA\nN° 822 Juillet-Août 2025' }] })).toMatchObject({ cahiers: true, number: '822', year: 2025, month: 7, endMonth: 8, title: 'Cahiers du cinéma · Juillet–Août 2025' })
    expect(cahiersIssueInfo({ pages: [{ text: 'cahiers du cinema n°830 mars 2026' }] })).toMatchObject({ number: '830', title: 'Cahiers du cinéma · Mars 2026' })
  })
  it('skips registration numbers and keeps a plausible number (12-04)', () => {
    expect(cahiersIssueInfo({ pages: [{ text: 'Cahiers du cinéma\nRédaction\nCommission paritaire nº 1027 · ISSN 0008-011X\nN° 831 · Mai 2026' }] }))
      .toMatchObject({ number: '831', year: 2026, month: 5, title: 'Cahiers du cinéma · Mai 2026' })
    expect(cahiersIssueInfo({ pages: [{ text: 'Cahiers du cinéma · CPPAP n° 1027 · Dépôt légal n° 1105 à parution' }] })).toEqual({ cahiers: true })
    // The month next to the number, not an earlier date in the text.
    expect(cahiersIssueInfo({ pages: [{ text: 'Cahiers du cinéma. Sortie le 3 avril 2026. N° 831 Mai 2026' }] })).toMatchObject({ number: '831', month: 5 })
    expect(cahiersIssueInfo({ pages: [], fileName: 'Cahiers du cinéma n°831 - Mai 2026.pdf' })).toMatchObject({ cahiers: true, number: '831', year: 2026, month: 5 })
    expect(cahiersIssueInfo({ pages: [], fileName: 'Cahiers_n0042_2026.pdf' }).number).toBeUndefined()
  })
  it('reads an old record without page texts from its title and first paragraphs', () => {
    expect(cahiersIssueInfo({ title: 'Cahiers du cinéma', paragraphs: ['Sommaire inventé', 'N° 822 Juillet-Août 2025'] }))
      .toMatchObject({ cahiers: true, number: '822', year: 2025, month: 7, endMonth: 8 })
    expect(cahiersIssueInfo({ title: 'Cahiers du cinéma', paragraphs: ['Un texte sans numéro.'] })).toEqual({ cahiers: true })
  })
  it('falls back to the file name, and leaves other magazines alone', () => {
    expect(cahiersIssueInfo({ pages: [], fileName: 'Cahiers_du_Cinéma_2026_11_fr.pdf' })).toMatchObject({ cahiers: true, year: 2026, month: 11, title: 'Cahiers du cinéma · Novembre 2026' })
    expect(cahiersIssueInfo({ pages: [{ text: 'Une autre revue' }], fileName: 'revue.pdf' })).toEqual({ cahiers: false })
  })
  it('cleans literary titles', () => {
    expect(cleanLiteratureTitle('La_Maison_bleue (Spanish Edition).epub')).toBe('La Maison bleue')
    expect(cleanLiteratureTitle('Le Jardin ePub r1.1')).toBe('Le Jardin')
  })
})

describe('the catalogue', () => {
  it('merges every source and sorts each segment', async () => {
    const { catalog, books } = setup()
    await importMagazine(books, { id: 'book-00000000000000a1', fileName: 'scan_revue.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma\nN° 834 Septembre 2026' }] })
    await importMagazine(books, { id: 'book-00000000000000a2', fileName: 'Une autre revue.pdf', pages: [{ page: 1, text: 'Une revue de quartier' }] })
    await books.writeRecord({ id: 'book-00000000000000b1', kind: 'literature', title: 'Le_Voyage.epub', author: 'Marie Martin', format: 'epub', importedAt: '2026-12-01T08:00:00.000Z', textSource: 'text', paragraphs: ['Un.', 'Deux.'] })
    const { items } = await catalog.list()
    expect(ids(items, 'magazine')).toEqual([BUNDLED_NOV, BUNDLED_OCT, 'book-00000000000000a1', 'book-00000000000000a2'])
    expect(ids(items, 'literature')).toEqual(['literature-conte-abel', 'book-00000000000000b1', 'literature-conte-zola'])
    expect(ids(items, 'textbook')).toEqual(['textbook-latelier-a1', 'textbook-latelier-a1-cahier', 'textbook-latelier-b1', 'edito-student'])
    const byId = Object.fromEntries(items.map((item) => [item.id, item]))
    expect(byId[BUNDLED_NOV]).toMatchObject({ segment: 'magazine', source: 'bundled', author: 'Cahiers du cinéma', authorSource: 'fallback', info: ['N° 836', '100 页', '4 篇'], cover: true, canDelete: false, canFillAuthors: true, editable: true })
    expect(byId[BUNDLED_OCT]).toMatchObject({ cover: false, canFillAuthors: false })
    expect(byId['book-00000000000000a1']).toMatchObject({ title: 'Cahiers du cinéma · Septembre 2026', author: 'Cahiers du cinéma', canDelete: true, canProcess: true, status: 'unprocessed', upload: { id: 'book-00000000000000a1' } })
    expect(byId['book-00000000000000a2']).toMatchObject({ title: 'Une autre revue', author: '' })
    expect(byId['book-00000000000000b1']).toMatchObject({ title: 'Le Voyage', author: 'Marie Martin', authorSource: 'metadata' })
    expect(byId['literature-conte-zola']).toMatchObject({ title: 'Le Conte inventé', author: 'Paul Zola', cover: false })
    expect(byId['textbook-latelier-a1']).toMatchObject({ author: 'Auteure Inventée', authorSource: 'manifest', cover: false })
    expect(byId['textbook-latelier-b1']).toMatchObject({ author: 'Didier', authorSource: 'publisher', info: ['B1', '10 页', '2 单元'], cover: true })
    expect(byId['edito-student']).toMatchObject({ author: 'Didier', info: ['B2', '2 条音轨'], cover: true, editable: true, canDelete: false })
  })
  it('leaves out a source that cannot be read', async () => {
    const { catalog } = setup({ issues: undefined })
    const broken = createLibraryCatalog({ learnDirectory: () => temp(), sources: { cahiers: async () => { throw new Error('每日电影手册精读尚未配置。') }, literature: async () => [], textbooks: async () => { throw new Error('x') }, edito: async () => [], credits: async () => ({}) } })
    expect((await broken.list()).items).toEqual([])
    expect((await catalog.list()).items.length).toBeGreaterThan(0)
  })
  it('names an imported issue like the bundled one with the same number, and marks it', async () => {
    const { catalog, books } = setup()
    await importMagazine(books, { id: 'book-00000000000000c1', fileName: 'x.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma n° 836' }, { page: 2, text: 'Rédactrice en chef : Claire Martin' }] })
    await importMagazine(books, { id: 'book-00000000000000c2', fileName: 'Cahiers_du_Cinema_2026_10_fr.pdf', pages: [{ page: 1, text: '' }], textSource: 'ocr' })
    const byId = Object.fromEntries((await catalog.list()).items.map((item) => [item.id, item]))
    expect(byId['book-00000000000000c1']).toMatchObject({ title: 'Cahiers du cinéma · Novembre 2026', duplicateOf: { id: BUNDLED_NOV, number: '836' }, author: 'Claire Martin', authorSource: 'metadata' })
    // No number read, but the same month as a bundled issue (12-04): a duplicate too, with that issue's number.
    expect(byId['book-00000000000000c2']).toMatchObject({ title: 'Cahiers du cinéma · Octobre 2026', duplicateOf: { id: BUNDLED_OCT, number: '835' }, info: ['N° 835', '1 页'] })
  })
  it('trusts the month over a misread number, and recognises an old record by its paragraphs (12-04)', async () => {
    const { catalog, books } = setup()
    // The masthead's registration number comes first; the issue's own number and month are further on.
    await importMagazine(books, { id: 'book-00000000000000c3', fileName: 'import.pdf', pages: [
      { page: 1, text: 'CAHIERS DU CINÉMA\nCommission paritaire nº 1027\nN° 836 · Novembre 2026' }] })
    // A number that disagrees with the month: the month's issue wins.
    await importMagazine(books, { id: 'book-00000000000000c4', fileName: 'import2.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma N° 812 Octobre 2026' }] })
    // Written before page texts were kept: no pages, no file name, the PDF's title only.
    await books.writeRecord({ id: 'book-00000000000000c5', kind: 'magazine', title: 'Cahiers du cinéma', author: '', format: 'pdf', importedAt: '2026-11-01T08:00:00.000Z', textSource: 'text',
      paragraphs: ['Un sommaire inventé.', 'N° 835 Octobre 2026', 'Rédacteur en chef Marc Lenoir'] })
    const byId = Object.fromEntries((await catalog.list()).items.map((item) => [item.id, item]))
    expect(byId['book-00000000000000c3']).toMatchObject({ title: 'Cahiers du cinéma · Novembre 2026', duplicateOf: { id: BUNDLED_NOV, number: '836' }, info: ['N° 836', '1 页'] })
    expect(byId['book-00000000000000c4']).toMatchObject({ duplicateOf: { id: BUNDLED_OCT, number: '835' }, info: ['N° 835', '1 页'] })
    expect(byId['book-00000000000000c5']).toMatchObject({ title: 'Cahiers du cinéma · Octobre 2026', duplicateOf: { id: BUNDLED_OCT, number: '835' }, author: 'Marc Lenoir' })
  })
  it('gives each item its status from the reading records and the import state', async () => {
    const { catalog, books, learn } = setup()
    writeFileSync(join(learn, 'material-usage.jsonl'), [{ type: 'opened', kind: 'magazine', id: 'article-00000000000001' }, { type: 'opened', id: 'article-00000000000002' }, { type: 'opened', id: 'book-00000000000000d1-a1' }].map((row) => JSON.stringify(row)).join('\n'))
    writeFileSync(join(learn, 'reading.jsonl'), `${JSON.stringify({ source: 'literature', docId: 'conte-zola', from: 1, to: 2 })}\nnot json\n`)
    writeFileSync(join(learn, 'textbook.jsonl'), ['1', '2', '2'].map((page) => JSON.stringify({ type: 'page-view', sourceRef: { kind: 'textbook', id: 'latelier-b1', page: Number(page) } })).join('\n'))
    await importMagazine(books, { id: 'book-00000000000000d1', fileName: 'revue.pdf', pages: [{ page: 1, text: 'Une revue' }, { page: 2, text: 'Suite' }],
      articles: [importedArticle('book-00000000000000d1', 1, 'Un texte.'), importedArticle('book-00000000000000d1', 2, 'Un autre texte.')] })
    await importMagazine(books, { id: 'book-00000000000000d2', fileName: 'scan.pdf', pages: [], textSource: 'ocr', ocr: { status: 'running', done: 3, total: 9 } })
    await importMagazine(books, { id: 'book-00000000000000d3', fileName: 'revue3.pdf', pages: [{ page: 1, text: 'Trois' }] })
    books.processing.set('book-00000000000000d3', { controller: new AbortController(), promise: Promise.resolve() })
    const byId = Object.fromEntries((await catalog.list()).items.map((item) => [item.id, item]))
    expect(byId[BUNDLED_NOV]).toMatchObject({ status: 'reading', progress: { read: 2, total: 4, unit: 'articles' } })
    expect(byId[BUNDLED_OCT]).toMatchObject({ status: 'new' })
    expect(byId['literature-conte-zola']).toMatchObject({ status: 'reading', progress: { read: 50, total: 100, unit: 'percent' } })
    expect(byId['literature-conte-abel'].status).toBe('new')
    expect(byId['textbook-latelier-b1']).toMatchObject({ status: 'reading', progress: { read: 20, unit: 'percent' } })
    expect(byId['book-00000000000000d1']).toMatchObject({ status: 'reading', progress: { read: 1, total: 2, unit: 'articles' }, info: ['2 页', '2 篇'] })
    expect(byId['book-00000000000000d2'].status).toBe('ocr')
    expect(byId['book-00000000000000d3'].status).toBe('processing')
  })
})

describe('details', () => {
  it('lists an issue by section with each article’s author: index, local rule, 补全作者', async () => {
    const { catalog, learn } = setup()
    writeFileSync(join(learn, 'library-authors.json'), JSON.stringify({ 'article-00000000000003': { author: 'Léa Morel', line: 2, at: '2026-12-01' } }))
    const { item, contents } = await catalog.detail(BUNDLED_NOV)
    expect(contents.kind).toBe('magazine')
    expect(contents.sections.map((section) => [section.name, section.articles.map((entry) => entry.author)])).toEqual([
      ['Éditorial', ['Jean Dupont', 'Anne Index']], ['Cahier critique', ['Léa Morel']], ['其他', ['']]])
    expect(contents.sections[0].articles[0]).toMatchObject({ pages: [5, 6], readMinutes: 4, level: 'B1' })
    expect(item.info).toEqual(['N° 836', '100 页', '4 篇', 'B1 3 · B2 1', '作者 3/4'])
  })
  it('merges sections of the same name that are not next to each other, keeping the first one’s place (12-04)', async () => {
    const { catalog } = setup({ issues: [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: [
      article('article-00000000000021', { author: 'A Un' }), article('article-00000000000022', { section: 'Journal', author: 'B Deux' }),
      article('article-00000000000023', { author: 'C Trois' }), article('article-00000000000024', { section: 'Journal', author: 'D Quatre' })] }] })
    expect((await catalog.detail(BUNDLED_NOV)).contents.sections.map((section) => [section.name, section.articles.map((entry) => entry.id.slice(-2))]))
      .toEqual([['其他', ['21', '23']], ['Journal', ['22', '24']]])
  })
  it('finds a signature on the page where the next article starts, and sends sentences, not pages (12-04)', async () => {
    // Each page is one long line, as in the bundled index: the end of article 31 opens article 32’s first page.
    const body = (words) => Array.from({ length: 40 }, (_, index) => `${words} inventée numéro ${index + 1} qui continue un peu.`).join(' ')
    const issue = { id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: [
      article('article-00000000000031', { texts: [`Un titre inventé ${body('Phrase')}`, body('Suite')] }),
      article('article-00000000000032', { texts: [`${body('Fin')} Fin inventée. Jean Fictif ■ Le nouvel article commence ici. ${body('Début')}`, body('Encore')] }),
      // An index author with the same first name: Jean Fictif is someone the index knows (认人).
      article('article-00000000000033', { author: 'Jean Leroux' }),
    ] }
    const provider = fakeProvider([{ articles: [] }])
    const { catalog } = setup({ provider, issues: [issue] })
    const sections = (await catalog.detail(BUNDLED_NOV)).contents.sections
    expect(sections[0].articles.map((entry) => entry.author)).toEqual(['', '', 'Jean Leroux'])
    issue.articles[1].texts[0] = `Fin inventée. Jean Fictif ■ Le nouvel article commence ici. ${body('Début')}`
    expect((await catalog.detail(BUNDLED_NOV)).contents.sections[0].articles.map((entry) => entry.author)).toEqual(['Jean Fictif', '', 'Jean Leroux'])
    expect((await catalog.authorsPreview(BUNDLED_NOV)).sends).toMatchObject({ articles: 0, calls: 0, text: expect.stringContaining('没有找到') })
    issue.articles[1].texts[1] = `${body('Encore')} Une critique écrite par Paul Songe pour la revue.`
    const { sends } = await catalog.authorsPreview(BUNDLED_NOV)
    expect(sends).toMatchObject({ articles: 1, calls: 1 })
    await catalog.fillAuthors(BUNDLED_NOV)
    const sent = provider.calls[0].body.messages[1].content
    // Article 32 only, and only a short window around its one candidate, not its sentences or pages (~3 000 characters each).
    expect(sent).toMatch(/^文章 1\n\[1\] …[^\n]+ Une critique écrite ⟦par Paul Songe⟧ pour la revue\.$/u)
    expect(sent).not.toContain('Jean Fictif')
    expect(sent.length).toBeLessThan(200)
  })
  it('shows textbook units, Édito tracks, literature, and the reason when an import is not organised', async () => {
    const { catalog, books } = setup()
    expect((await catalog.detail('textbook-latelier-b1')).contents).toEqual({ kind: 'textbook', units: [{ title: 'Unité 1 · Jardin', pages: [2, 4] }, { title: 'Unité 2 · Mer', pages: [5, 9] }] })
    expect((await catalog.detail('textbook-latelier-a1-cahier')).contents.units).toEqual([{ title: 'Partie', pages: [1, 4] }])
    expect((await catalog.detail('edito-student')).contents.units).toEqual([{ title: 'Piste 001 · Une piste（第 13 页）' }, { title: 'Piste 002' }])
    expect((await catalog.detail('literature-conte-zola')).contents).toEqual({ kind: 'literature', chapters: [], paragraphCount: 4 })
    await importMagazine(books, { id: 'book-00000000000000e1', fileName: 'revue.pdf', pages: [{ page: 1, text: 'x' }] })
    expect((await catalog.detail('book-00000000000000e1')).contents).toEqual({ kind: 'none', reason: '还没有整理，整理后才有目录。' })
    await books.writeRecord({ id: 'book-00000000000000e2', kind: 'literature', title: 'Livre', author: '', format: 'epub', importedAt: '2026-12-01T08:00:00.000Z', textSource: 'text',
      paragraphs: ['Un.', 'Deux.', 'Trois.'], toc: [{ title: 'Premier', from: 1 }, { title: 'Second', from: 3 }] })
    expect((await catalog.detail('book-00000000000000e2')).contents).toEqual({ kind: 'literature', chapters: [{ title: 'Premier', from: 1 }, { title: 'Second', from: 3 }], paragraphCount: 3 })
    await expect(catalog.detail('literature-nope')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('edits', () => {
  it('keeps a bundled item’s title and author in library-overrides.json; an empty author restores the original', async () => {
    const { catalog, learn } = setup()
    expect((await catalog.update('literature-conte-zola', { title: '  Le  Conte ', author: 'Autre Nom' })).item).toMatchObject({ title: 'Le Conte', author: 'Autre Nom', authorSource: 'edited' })
    expect(JSON.parse(readFileSync(join(learn, 'library-overrides.json'), 'utf8'))).toEqual({ 'literature-conte-zola': { title: 'Le Conte', author: 'Autre Nom' } })
    expect((await catalog.update('literature-conte-zola', { author: '' })).item).toMatchObject({ title: 'Le Conte', author: 'Paul Zola', authorSource: 'index' })
    expect((await catalog.update('edito-student', { title: 'Mon Édito' })).item.title).toBe('Mon Édito')
    await expect(catalog.update('literature-conte-zola', { title: '' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(catalog.update('literature-conte-zola', { kind: 'magazine' })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('keeps a damaged library-overrides.json beside itself before writing a new one', async () => {
    const { catalog, learn } = setup()
    writeFileSync(join(learn, 'library-overrides.json'), '{"literature-conte-zola": {"title": "Mon')
    await catalog.update('literature-conte-zola', { title: 'Le Conte' })
    const copy = readdirSync(learn).find((name) => name.startsWith('library-overrides.json.damaged-'))
    expect(copy && readFileSync(join(learn, copy), 'utf8')).toBe('{"literature-conte-zola": {"title": "Mon')
    expect(JSON.parse(readFileSync(join(learn, 'library-overrides.json'), 'utf8'))).toEqual({ 'literature-conte-zola': { title: 'Le Conte' } })
  })
  it('hands an imported book’s edit to 书库’s own record', async () => {
    const { catalog, books } = setup()
    await importMagazine(books, { id: 'book-00000000000000f1', fileName: 'revue.pdf', pages: [{ page: 1, text: 'x' }] })
    expect((await catalog.update('book-00000000000000f1', { title: 'Ma revue', author: 'Moi Même' })).item).toMatchObject({ title: 'Ma revue', author: 'Moi Même', authorSource: 'edited' })
    expect(await books.readRecord('book-00000000000000f1')).toMatchObject({ title: 'Ma revue', author: 'Moi Même', metadataEdited: true })
  })
  it('refuses edits while a restore has 书库 paused', async () => {
    const { catalog } = setup()
    const resume = await catalog.pause()
    await expect(catalog.update('literature-conte-zola', { title: 'X' })).rejects.toMatchObject({ statusCode: 409 })
    resume()
    expect((await catalog.update('literature-conte-zola', { title: 'X' })).item.title).toBe('X')
  })
  it('counts pauses: the first resume() does not lift a second pause, and a resume() lifts only once', async () => {
    const { catalog } = setup()
    const first = await catalog.pause(), second = await catalog.pause()
    first(); first()
    await expect(catalog.update('literature-conte-zola', { title: 'Y' })).rejects.toMatchObject({ statusCode: 409 })
    second()
    expect((await catalog.update('literature-conte-zola', { title: 'Y' })).item.title).toBe('Y')
  })
})

/** A stand-in for the 整理 connection: answers in order, records every request. */
function fakeProvider(answers) {
  const calls = []
  return { calls, model: 'fake-model', async complete(body, signal, schema) {
    calls.push({ body, schema })
    const next = answers.shift()
    return typeof next === 'function' ? next(signal) : { choices: [{ message: { content: JSON.stringify(next) } }] }
  } }
}

describe('补全作者', () => {
  it('previews what is sent, then keeps the checked names in library-authors.json', async () => {
    // Article 3: two names after a colon (no « par ») and a « par » candidate mid-sentence; article 4: no candidate.
    const provider = fakeProvider([{ articles: [{ article: 1, candidate: 2 }, { article: 2, candidate: 1 }] }])
    const { catalog, learn } = setup({ provider, issues: [{ id: BUNDLED_NOV, title: 'Cahiers du cinéma · Novembre 2026', number: '836', month: 202611, articles: [
      article('article-00000000000001', { author: 'Anne Index' }),
      article('article-00000000000003', { texts: ['Le film du mois\nPropos recueillis : Léa Morel et Paul Roux, pour la revue\nUne critique vue par Claire Inventée Photo Paul Fictif © Maison Imaginaire.'] }),
      article('article-00000000000004', { texts: ['Une critique inventée sans nom.'] }),
    ] }] })
    const { sends } = await catalog.authorsPreview(BUNDLED_NOV)
    expect(sends).toMatchObject({ articles: 1, calls: 1 })
    expect(sends.text).toContain('DeepSeek')
    expect(sends.text).toContain('1 篇没有作者的文章里找到的署名候选')
    expect(sends.text).toContain('前后各约 60 字')
    expect(sends.text).toContain('另外 1 篇文中没有候选，不发送')
    expect(sends.text).toContain('作者名由本机从原文里取出')
    const events = []
    // Candidate 2 does not exist and there is no article 2 in the batch: nothing is kept.
    expect(await catalog.fillAuthors(BUNDLED_NOV, { onEvent: (event) => events.push(event) })).toEqual({ filled: 0, total: 1 })
    expect(events).toEqual([{ type: 'progress', done: 1, calls: 1 }])
    expect(provider.calls[0].body.messages[1].content).toBe('文章 1\n[1] …: Léa Morel et Paul Roux, pour la revue Une critique vue ⟦par Claire Inventée⟧ Photo Paul Fictif © Maison Imaginaire.')
    expect(provider.calls[0].schema.required).toEqual(['articles'])

    const second = fakeProvider([{ articles: [{ article: 2, candidate: 2, author: 'Autre Nom' }] }])
    // Article 5's candidate is sentence 10; the stored name is the one cut here, not the reply's.
    const again = createLibraryCatalog({ learnDirectory: () => learn, sources: { cahiers: async () => [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: [
      article('article-00000000000004', { texts: ['Texte écrit par Paul Fictif dans la revue.'] }),
      article('article-00000000000005', { texts: [Array.from({ length: 12 }, (_, index) => (index === 9 ? 'Par Marie Songe' : `Ligne inventée ${index + 1}.`)).join('\n')] }),
    ] }], literature: async () => [], textbooks: async () => [], edito: async () => [], credits: async () => ({}) },
    settings: async () => ({ generationService: 'deepseek' }), generation: { provider: second }, now: () => new Date('2026-12-04T08:00:00Z') })
    expect(await again.fillAuthors(BUNDLED_NOV)).toEqual({ filled: 1, total: 2 })
    expect(JSON.parse(readFileSync(join(learn, 'library-authors.json'), 'utf8'))).toEqual({ 'article-00000000000005': { author: 'Marie Songe', line: 10, at: '2026-12-04T08:00:00.000Z' } })
    expect((await again.detail(BUNDLED_NOV)).contents.sections[0].articles.map((entry) => entry.author)).toEqual(['', 'Marie Songe'])
  })
  it('is stopped and waited for by a pause; one that does not stop in time makes the pause fail', async () => {
    const issue = { id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: [article('article-00000000000003', { texts: ['Une critique vue par Claire Inventée.'] })] }
    // Stops when asked, but only after a moment: the pause waits for it before it returns.
    let asked
    const slow = fakeProvider([(signal) => new Promise((resolve) => { asked = resolve; signal.addEventListener('abort', () => setTimeout(() => resolve({ choices: [{ message: { content: JSON.stringify({ articles: [{ article: 1, candidate: 1 }] }) } }] }), 20)) })])
    const { catalog, learn } = setup({ provider: slow, issues: [issue] })
    const run = catalog.fillAuthors(BUNDLED_NOV)
    await vi.waitFor(() => expect(asked).toBeTypeOf('function'))
    const resume = await catalog.pause()
    await expect(run).rejects.toBeTruthy()
    expect(existsSync(join(learn, 'library-authors.json'))).toBe(false)
    resume()

    // Never stops: the pause gives up (409) and lifts itself.
    const stuck = fakeProvider([() => new Promise(() => {})])
    const other = setup({ provider: stuck, issues: [issue] })
    void other.catalog.fillAuthors(BUNDLED_NOV).catch(() => undefined)
    await vi.waitFor(() => expect(stuck.calls).toHaveLength(1))
    await expect(other.catalog.pause({ jobWait: 20 })).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('没有及时停下') })
    expect((await other.catalog.update('literature-conte-zola', { title: 'Encore' })).item.title).toBe('Encore')
  })
  it('keeps the batches done when cancelled', async () => {
    const many = Array.from({ length: 30 }, (_, index) => article(`article-${String(index + 100).padStart(14, '0')}`, { texts: ['Titre\nTexte.\nTexte vu par Anne Fable.'] }))
    const controller = new AbortController()
    const provider = fakeProvider([
      { articles: [{ article: 1, candidate: 1 }] },
      (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('stop', 'AbortError')))),
    ])
    many[0].texts = ['Titre\nPar Jean Dupont du Lac'] // rule finds a name the index knows (many[2]): not sent
    many[2].author = 'Jean Dupont du Lac'
    // Sentence 9 of 12: the local rules read « par » only in the first sentences; it is a candidate.
    many[1].texts = [Array.from({ length: 12 }, (_, index) => (index === 8 ? 'Par Claire Martin' : `Ligne inventée ${index + 1}.`)).join('\n')]
    const { catalog, learn } = setup({ provider, issues: [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: many }] })
    const run = catalog.fillAuthors(BUNDLED_NOV, { signal: controller.signal, onEvent: () => controller.abort() })
    await expect(run).rejects.toBeTruthy()
    // 28 articles: two batches; the cancel came after the first, so the second was never sent.
    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0].body.messages[1].content).toContain('Ligne inventée 8. ⟦Par Claire Martin⟧ Ligne inventée 10.')
    expect(JSON.parse(readFileSync(join(learn, 'library-authors.json'), 'utf8'))).toEqual({ [many[1].id]: { author: 'Claire Martin', line: 9, at: '2026-12-04T08:00:00.000Z' } })
  })
  it('asks DeepSeek without thinking, and calls an empty, cut or unreadable answer a failure, not « 0 » (12-05)', async () => {
    const sent = []
    const fetch = async (path, credential, init) => {
      sent.push(JSON.parse(init.body))
      return { json: async () => ({ choices: [{ finish_reason: 'length', message: { content: '' } }] }) }
    }
    const generation = { generationDeps: { getCredential: async () => 'clé-inventée', listModels: async () => ['deepseek-v4-pro', 'deepseek-flash'], fetch } }
    const { catalog, learn } = setup({ generation })
    await expect(catalog.fillAuthors(BUNDLED_NOV)).rejects.toMatchObject({ statusCode: 502, message: 'DeepSeek 这次没有给出可用的回答（回答被截断），请重试。' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ thinking: { type: 'disabled' }, max_tokens: 4000 })
    expect(existsSync(join(learn, 'library-authors.json'))).toBe(false)

    for (const content of ['{"articles": [', JSON.stringify({ names: ['Léa Songe'] }), 'null']) {
      const { catalog: other } = setup({ provider: fakeProvider([() => ({ choices: [{ message: { content } }] })]) })
      await expect(other.fillAuthors(BUNDLED_NOV)).rejects.toMatchObject({ statusCode: 502, message: 'DeepSeek 这次没有给出可用的回答，请重试。' })
    }
  })
  it('says the batches before an unusable answer are kept', async () => {
    const many = Array.from({ length: 30 }, (_, index) => article(`article-${String(index + 200).padStart(14, '0')}`, { texts: ['Titre\nTexte.\nTexte vu par Anne Fable.'] }))
    const provider = fakeProvider([{ articles: [{ article: 1, candidate: 1 }] }, () => ({ choices: [{ message: { content: '' } }] })])
    const { catalog, learn } = setup({ provider, issues: [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: many }] })
    await expect(catalog.fillAuthors(BUNDLED_NOV)).rejects.toMatchObject({ message: 'DeepSeek 这次没有给出可用的回答，前 1 批已经保存，请重试。' })
    expect(Object.keys(JSON.parse(readFileSync(join(learn, 'library-authors.json'), 'utf8')))).toEqual([many[0].id])
  })
  it('treats an index author that is a photo credit as none, and cuts a run-on second name (12-05)', async () => {
    const { catalog } = setup({ issues: [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, articles: [
      article('article-00000000000041', { author: 'Rêve Films', texts: ['Par Marc Songe\nTexte.'] }),
      article('article-00000000000042', { author: 'Anne Fable Paul Fictif' }),
      article('article-00000000000043', { author: 'Marc Songe Lopez' }),
      article('article-00000000000044', { author: 'Photo Claire Inventée' }),
      article('article-00000000000045', { texts: ['Par Maison Imaginaire\nTexte.'] }),
    ] }] })
    // The first one's author comes from the local rule, once the index credit is set aside: Marc is a first name the
    // index knows (Marc Songe Lopez). « Maison Imaginaire » is nobody it knows (认人): no author.
    expect((await catalog.detail(BUNDLED_NOV)).contents.sections[0].articles.map((entry) => entry.author)).toEqual(['Marc Songe', 'Anne Fable', 'Marc Songe Lopez', '', ''])
  })
  it('refuses a service that cannot be used (400), and items that are not magazines', async () => {
    const { catalog } = setup({ generation: { generationDeps: { getCredential: async () => undefined } } })
    await expect(catalog.fillAuthors(BUNDLED_NOV)).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('DeepSeek') })
    await expect(catalog.authorsPreview('edito-student')).rejects.toMatchObject({ statusCode: 400 })
    await expect(catalog.authorsPreview('literature-conte-zola')).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('covers', () => {
  it('makes an issue’s cover once, reads its editor-in-chief, and makes it again when the PDF changes', async () => {
    const { catalog, calls, issuePdf } = setup()
    const [first, second] = await Promise.all([catalog.cover(BUNDLED_NOV), catalog.cover(BUNDLED_NOV)])
    expect(first[0]).toBe(0xff)
    expect(second).toEqual(first)
    expect(await catalog.cover(BUNDLED_NOV)).toEqual(first)
    expect(calls).toEqual({ firstPage: 1, edge: 1 })
    expect((await catalog.list()).items.find((item) => item.id === BUNDLED_NOV)).toMatchObject({ author: 'Marc Lenoir', authorSource: 'metadata' })
    utimesSync(issuePdf, new Date('2026-01-01'), new Date('2026-01-02'))
    await catalog.cover(BUNDLED_NOV)
    expect(calls.firstPage).toBe(2)
  })
  it('answers nothing for literature, a missing source or a failed render', async () => {
    const { catalog, covers } = setup()
    expect(await catalog.cover('literature-conte-zola')).toBeUndefined()
    expect(await catalog.cover(BUNDLED_OCT)).toBeUndefined()
    expect(await catalog.cover('textbook-latelier-a1')).toBeUndefined()
    expect((await catalog.cover('textbook-latelier-b1')).subarray(2).toString()).toBe('png inventé')
    expect((await catalog.cover('textbook-latelier-a1-cahier')).subarray(2).toString()).toBe('jpg inventé')
    const failing = createLibraryCatalog({ learnDirectory: () => temp(), covers, render: { firstPage: async () => { throw new Error('illisible') }, edgeTexts: async () => [], jpeg: async (bytes) => bytes },
      sources: { cahiers: async () => [{ id: 'cahiers-cccccccccccc', title: 'T', number: '', month: 0, path: join(temp(), 'missing.pdf'), articles: [] }], literature: async () => [], textbooks: async () => [],
        edito: async () => [{ kind: 'workbook', title: 'Édito', pdf: setup().issuePdf, tracks: [] }], credits: async () => ({}) } })
    expect(await failing.cover('cahiers-cccccccccccc')).toBeUndefined()
    expect(await failing.cover('edito-workbook')).toBeUndefined()
  })
})

describe('电影手册 issues and routes', () => {
  it('lists bundled issues first and organised imports by month, one per issue number', async () => {
    const { catalog, books } = setup()
    await importMagazine(books, { id: 'book-00000000000000f7', fileName: 'a.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma N° 836 Novembre 2026' }], articles: [importedArticle('book-00000000000000f7', 1, 'x')] })
    await importMagazine(books, { id: 'book-00000000000000f8', fileName: 'b.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma N° 833 Août 2026' }], articles: [importedArticle('book-00000000000000f8', 1, 'Par Jean Dupont\nTexte.', { section: 'Journal' })] })
    await importMagazine(books, { id: 'book-00000000000000f9', fileName: 'c.pdf', pages: [{ page: 1, text: 'Cahiers du cinéma N° 837 Décembre 2026' }] })
    // Organised, no number in its text, but the month of a bundled issue: a duplicate, left out (12-04).
    await importMagazine(books, { id: 'book-00000000000000fa', fileName: 'Cahiers_du_Cinema_2026_10_fr.pdf', pages: [{ page: 1, text: 'Sommaire' }], articles: [importedArticle('book-00000000000000fa', 1, 'x')] })
    const { issues } = await catalog.cahiersIssues()
    expect(issues.map((issue) => [issue.id, issue.source, issue.number])).toEqual([[BUNDLED_NOV, 'bundled', '836'], [BUNDLED_OCT, 'bundled', '835'], ['book-00000000000000f8', 'imported', '833']])
    expect(issues[2]).toMatchObject({ title: 'Cahiers du cinéma · Août 2026', articles: [{ id: 'book-00000000000000f8-a1', author: 'Jean Dupont', pages: [1], section: 'Journal' }] })
  })
  it('serves the catalogue, covers, edits and 补全作者 over HTTP', async () => {
    const provider = fakeProvider([{ articles: [] }])
    const { catalog } = setup({ provider })
    const routes = createLibraryCatalogRoutes(catalog)
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (!await routes(request, url, response)) { response.writeHead(404); response.end() }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      expect((await (await fetch(`${base}/api/library/catalog`)).json()).items.length).toBe(8)
      const cover = await fetch(`${base}/api/library/catalog/${BUNDLED_NOV}/cover`)
      expect([cover.status, cover.headers.get('content-type'), cover.headers.get('cache-control')]).toEqual([200, 'image/jpeg', 'private, max-age=86400'])
      expect((await fetch(`${base}/api/library/catalog/literature-conte-zola/cover`)).status).toBe(404)
      expect((await fetch(`${base}/api/library/catalog/nope-1`)).status).toBe(404)
      const patched = await fetch(`${base}/api/library/catalog/literature-conte-zola`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ author: 'Quelqu’un Autre' }) })
      expect((await patched.json()).item.author).toBe('Quelqu’un Autre')
      expect((await fetch(`${base}/api/library/catalog/${BUNDLED_NOV}/authors`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415)
      const stream = await fetch(`${base}/api/library/catalog/${BUNDLED_NOV}/authors`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      expect(stream.headers.get('content-type')).toContain('application/x-ndjson')
      expect((await stream.text()).trim().split('\n').map((line) => JSON.parse(line))).toEqual([{ type: 'progress', done: 1, calls: 1 }, { type: 'result', filled: 0, total: 1 }])
      expect((await (await fetch(`${base}/api/library/cahiers/issues`)).json()).issues).toHaveLength(2)
    } finally { await new Promise((resolve) => server.close(resolve)) }
  })
})

describe('textbook credits (12-04)', () => {
  it('come from a server module, so the Mac build ships them, and give display titles', async () => {
    expect(await defaultSources().credits()).toEqual({ textbooks: TEXTBOOK_CREDITS })
    expect(existsSync(new URL('./textbookCredits.mjs', import.meta.url))).toBe(true)
    expect(existsSync(new URL('../content/textbook-credits.json', import.meta.url))).toBe(false)
    const root = temp()
    const catalog = createLibraryCatalog({ learnDirectory: () => root, sources: { cahiers: async () => [], literature: async () => [], edito: async () => [],
      textbooks: async () => [
        { id: 'latelier-b1', dir: join(root, 'a'), manifest: { id: 'latelier-b1', title: 'Un nom de fichier inventé éd2020' } },
        { id: 'latelier-a2', dir: join(root, 'b'), manifest: { id: 'latelier-a2', title: "L'atelier A2" } },
        { id: 'latelier-b2-cahier', dir: join(root, 'c'), manifest: { id: 'latelier-b2-cahier', title: 'Autre fichier', publisher: 'Maison Inventée' } },
      ], credits: defaultSources().credits } })
    const byId = Object.fromEntries((await catalog.list()).items.map((item) => [item.id, item]))
    expect(byId['textbook-latelier-b1']).toMatchObject({ title: "L'atelier B1", author: 'Didier', authorSource: 'publisher' })
    expect(byId['textbook-latelier-a2']).toMatchObject({ title: "L'atelier A2", author: 'Didier' })
    expect(byId['textbook-latelier-b2-cahier']).toMatchObject({ title: "L'atelier B2 · Cahier", author: 'Maison Inventée' })
  })
})

describe('authors known from the masthead (12-06 复验)', () => {
  const masthead = 'Revue inventée\nComité de rédaction : Claire Inventée, Paul Fictif\nOnt collaboré à ce numéro :\nAnne Fable, Élie Rêvé\nPUBLICITÉ\nRégie'
  const issueOf = (path, articles) => ({ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, path, articles, pageTexts: [] })
  const sourcesOf = (issue) => ({ cahiers: async () => [issue], literature: async () => [], textbooks: async () => [], edito: async () => [], credits: async () => ({}) })

  it('keeps the known people an index author runs into a title, and names a writer only the masthead knows', async () => {
    const { root, issuePdf } = setup()
    const calls = { edge: 0 }
    const render = { firstPage: async () => Buffer.from('png'), edgeTexts: async () => { calls.edge++; return [masthead] }, jpeg: async (bytes) => bytes }
    const catalog = createLibraryCatalog({ learnDirectory: () => root, render, sources: sourcesOf(issueOf(issuePdf, [
      article('article-00000000000001', { author: '', rawAuthor: 'Anne Fable Avec les Cahiers' }),
      article('article-00000000000002', { author: '', rawAuthor: 'Jean Inconnu Avec les Cahiers' }),
      article('article-00000000000003', { texts: ['Un titre.\nEntretien réalisé par Élie Rêvé\nLe texte.'] }),
      article('article-00000000000004', { texts: ['Un titre.\nEntretien réalisé par Marc Inconnu\nLe texte.'] }),
    ])) })
    const { issues } = await catalog.cahiersIssues()
    expect(issues[0].articles.map((entry) => entry.author)).toEqual(['Anne Fable', '', 'Élie Rêvé', ''])
    await catalog.cahiersIssues()
    expect(calls.edge).toBe(1)
  })
  it('falls back to the index page texts when the PDF cannot be read, and names nobody extra without a masthead', async () => {
    const { root, issuePdf } = setup()
    const failing = { firstPage: async () => Buffer.from('png'), edgeTexts: async () => { throw new Error('no text layer') }, jpeg: async (bytes) => bytes }
    const articles = [article('article-00000000000001', { author: '', rawAuthor: 'Anne Fable Avec les Cahiers' })]
    const none = createLibraryCatalog({ learnDirectory: () => root, render: failing, sources: sourcesOf(issueOf(issuePdf, articles)) })
    expect((await none.cahiersIssues()).issues[0].articles[0].author).toBe('')
    const indexed = createLibraryCatalog({ learnDirectory: () => root, render: failing, sources: sourcesOf({ ...issueOf(issuePdf, articles), pageTexts: [{ page: 2, text: masthead }] }) })
    expect((await indexed.cahiersIssues()).issues[0].articles[0].author).toBe('Anne Fable')
  })
})

describe('editor-in-chief of bundled issues (12-04)', () => {
  const pageTexts = [{ page: 5, text: 'ÉDITORIAL Un texte inventé. RÉDACTION Rédacteur en chef Marc Lenoir Secrétaire de rédaction Anne Petit' }, { page: 6, text: 'Suite.' }]
  it('falls back to the index page texts when the PDF gives nothing, and says which source found it', async () => {
    expect(await findIssueEditor({ path: '/x.pdf', pageTexts }, { edgeTexts: async () => ['', ''] })).toEqual({ editor: 'Marc Lenoir', source: 'index', edgeRead: false })
    expect(await findIssueEditor({ path: '/x.pdf', pageTexts }, { edgeTexts: async () => { throw new Error('illisible') } })).toMatchObject({ source: 'index' })
    expect(await findIssueEditor({ path: '/x.pdf', pageTexts }, { edgeTexts: async () => ['Réd acteur en\nchef\nClaire\nMartin'] })).toEqual({ editor: 'Claire Martin', source: 'pdf', edgeRead: true })
    expect(await findIssueEditor({ pageTexts: [] })).toEqual({ source: undefined, edgeRead: false })
    expect(indexPageTexts({ articles: [{ spreads: [{ page: 6, text: 'b' }, { page: 5, text: 'a' }] }, { spreads: [{ page: 6, text: 'c' }] }] }))
      .toEqual([{ page: 5, text: 'a' }, { page: 6, text: 'b' }])
  })
  it('searches once more for a cover kept with an empty meta, without making the cover again', async () => {
    const { root, covers, issuePdf } = setup()
    const calls = { firstPage: 0, edge: 0 }
    const render = { firstPage: async () => { calls.firstPage++; return Buffer.from('png') }, edgeTexts: async () => { calls.edge++; return ['Une page sans ours.'] }, jpeg: async (bytes) => bytes }
    const catalog = createLibraryCatalog({ learnDirectory: () => root, covers, render, sources: { cahiers: async () => [{ id: BUNDLED_NOV, title: 'T', number: '836', month: 202611, path: issuePdf, articles: [], pageTexts }],
      literature: async () => [], textbooks: async () => [], edito: async () => [], credits: async () => ({}) } })
    const stat = statSync(issuePdf)
    // As an earlier version kept it: the cover of this very file, and a meta with no editor and no check.
    await covers.put(BUNDLED_NOV, `${issuePdf}:${stat.size}:${Math.round(stat.mtimeMs)}`, Buffer.from('jpeg'), {})
    expect((await catalog.list()).items[0]).toMatchObject({ author: 'Cahiers du cinéma', authorSource: 'fallback' })
    expect((await catalog.cover(BUNDLED_NOV)).toString()).toBe('jpeg')
    expect(calls).toEqual({ firstPage: 0, edge: 1 })
    expect(await covers.meta(BUNDLED_NOV)).toMatchObject({ editor: 'Marc Lenoir', editorSource: 'index', checked: EDITOR_CHECK })
    expect((await catalog.list()).items[0]).toMatchObject({ author: 'Marc Lenoir', authorSource: 'metadata' })
    await catalog.cover(BUNDLED_NOV)
    expect(calls).toEqual({ firstPage: 0, edge: 1 })
  })
})
