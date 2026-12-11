// 书架 › 书库 as a catalogue: every magazine issue, literary text and textbook, bundled or imported, with one
// title, one author line, a status and a cover. 书库 only lists and manages; reading stays on the 课本, 文学 and
// 电影手册 pages. Interface: docs/tasks/library-redesign-contract.md §1–§4; description: docs/library.md « 书库目录 ».
//
// Sources: the Cahiers reading index (cahiersIndex), content/literature/*.json, the textbooks of /api/textbooks,
// Édito B2 when its PDFs are on this Mac, and the imported books (uploadedBooks.mjs). A source that cannot be
// read (no index configured, no content library) is left out; the catalogue still answers.
//
// Files in the learn folder (so they ride in the backup with the rest of the learning records):
//   library-overrides.json  { [id]: { title?, author? } }   titles and authors edited for bundled items (and Édito)
//   library-authors.json    { [articleId]: { author, line, at } }  bylines found by 「补全作者」
// Covers are kept in the cache folder (libraryCovers.mjs), never in a backup.
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { readBodyText } from './requestBody.mjs'
import { readJsonTolerant, serialized, writeFileAtomic } from './safeFiles.mjs'
import { settlesWithin } from './writeActivity.mjs'
import { chosenEffort } from './generationPreferences.mjs'
import { draftingConnection, friendlyGenerationError, GenerationProviderError, generationServiceName, generationServiceOf, validateGenerationService } from './generationProvider.mjs'
import { authorName, AUTHORS_CANDIDATES, AUTHORS_HEAD, AUTHORS_SCHEMA, AUTHORS_SYSTEM, AUTHORS_TAIL, AUTHORS_WINDOW, authorsBatches, bylineFromLines, checkAuthorsAnswer, editorInChief, indexAuthor,
  issueArticleLines, knownPeople, knownPerson, mastheadPeople } from './bylines.mjs'
import { TEXTBOOK_CREDITS } from './textbookCredits.mjs'
import { pdfEdgeTexts, renderFirstPage, toCoverJpeg } from './libraryCovers.mjs'

export class CatalogError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}

const clean = (value) => String(value ?? '').normalize('NFC').replace(/[­​﻿]/gu, '').replace(/\s+/gu, ' ').trim()
const fold = (value) => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const words = (text) => String(text ?? '').split(/\s+/u).filter((word) => /\p{L}/u.test(word)).length
const pad = (value, size) => String(value).padStart(size, '0')
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1']
const CAHIERS = 'Cahiers du cinéma'
const PAUSED = '正在导出备份或从备份恢复，书库暂时不能改动，请稍候。'

// ---- Titles of imported issues and books (§2) -----------------------------------------------------------

const MONTHS = { janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12 }
const MONTH_NAMES = { 1: 'Janvier', 2: 'Février', 3: 'Mars', 4: 'Avril', 5: 'Mai', 6: 'Juin', 7: 'Juillet', 8: 'Août', 9: 'Septembre', 10: 'Octobre', 11: 'Novembre', 12: 'Décembre' }
const MONTH_WORD = Object.keys(MONTHS).join('|')
// The bundled index names a July issue « Juillet–Août » (cahiersIndex.mjs issueTitle): imported ones read alike.
const monthLabel = (month, end) => (end ? `${MONTH_NAMES[month]}–${MONTH_NAMES[end]}` : month === 7 ? 'Juillet–Août' : MONTH_NAMES[month])
const ISSUE_NUMBER = /\bn\s*[°º]\s*(\d{3,4})\b/giu
const ISSUE_MONTH = new RegExp(`\\b(${MONTH_WORD})(?:\\s*[-–/]\\s*(${MONTH_WORD}))?\\s+(20\\d{2})\\b`, 'iu')
const MASTHEAD = /r[ée]dact(?:eur|rice)s?\s+en\s+chef/iu
// (12-04) A masthead's registration numbers are not the issue's: « Commission paritaire nº 1027 » was read as N° 1027.
const REGISTRATION = /(?:commission\s+paritaire|\bcppap\b|\bissn\b|\bisbn\b|d[ée]p[ôo]t\s+l[ée]gal|\bsiret\b|\bsiren\b|\brcs\b|\bimprim)/iu
/** Cahiers numbers in use (n° 500 came out in 1996): anything else is a misreading. */
const PLAUSIBLE_NUMBER = (number) => number >= 500 && number <= 1500
// Old records keep no page texts: their first paragraphs stand in for the cover and the masthead.
const OLD_RECORD_PARAGRAPHS = 30

/** The issue number in `text` with where it stands: registration numbers (in the same phrase, up to 40 characters before) skipped. */
function issueNumberIn(text) {
  for (const match of text.matchAll(ISSUE_NUMBER)) {
    const pieces = text.slice(Math.max(0, match.index - 40), match.index).split(/[.!?;■]\s|\n|\s·\s/u)
    // A number opening its line belongs to the line before only when that line ends on the registration label.
    const registered = pieces.at(-1).trim() ? REGISTRATION.test(pieces.at(-1)) : new RegExp(`${REGISTRATION.source}[^\\d]{0,12}$`, 'iu').test(pieces.at(-2) ?? '')
    if (registered || !PLAUSIBLE_NUMBER(Number(match[1]))) continue
    return { number: String(Number(match[1])), index: match.index }
  }
  return undefined
}

/**
 * What an imported magazine says about itself: `{ cahiers, number?, year?, month?, endMonth?, title? }`.
 * First its text (the first three pages and the masthead page, PDF text layer or OCR lines; an old record without
 * page texts gives its first paragraphs; `title` is the PDF's own title): when « Cahiers du cinéma » appears there,
 * the issue number (« N° 822 ») and month (« Juillet-Août 2025 », the one next to the number first) are read from it.
 * What is missing is then read from the original file name (« Cahiers_du_Cinéma_2026_11_fr »).
 */
export function cahiersIssueInfo({ pages = [], paragraphs = [], title = '', fileName = '' } = {}) {
  const pageTexts = pages.length ? pages.filter((page, index) => index < 3 || MASTHEAD.test(page?.text ?? '')).map((page) => String(page?.text ?? ''))
    : paragraphs.slice(0, OLD_RECORD_PARAGRAPHS).map(String)
  const texts = [String(title ?? ''), ...pageTexts].join('\n')
  const info = { cahiers: /cahiers\s+du\s+cin[ée]ma/iu.test(texts) }
  if (info.cahiers) {
    const found = issueNumberIn(texts)
    if (found) info.number = found.number
    const after = found ? ISSUE_MONTH.exec(texts.slice(found.index, found.index + 80)) : undefined
    const before = found ? [...texts.slice(Math.max(0, found.index - 60), found.index).matchAll(new RegExp(ISSUE_MONTH.source, 'giu'))].at(-1) : undefined
    const month = after ?? before ?? ISSUE_MONTH.exec(texts)
    if (month) Object.assign(info, { month: MONTHS[month[1].toLowerCase()], ...(month[2] ? { endMonth: MONTHS[month[2].toLowerCase()] } : {}), year: Number(month[3]) })
  }
  const name = clean(basename(String(fileName))).replace(/\.[a-z0-9]+$/iu, '')
  if (/cahiers/iu.test(name) && (!info.cahiers || !info.year)) {
    info.cahiers = true
    const year = /(20\d{2})/u.exec(name)
    const numeric = /20\d{2}[_ .-](0[1-9]|1[0-2])(?!\d)/u.exec(name)
    const word = new RegExp(`(${MONTH_WORD})`, 'iu').exec(name)
    if (year && (numeric || word)) Object.assign(info, { year: Number(year[1]), month: numeric ? Number(numeric[1]) : MONTHS[word[1].toLowerCase()] })
    if (!info.number) {
      const number = /(?:^|[^\p{L}\d])n[°ºo]?[\s_-]*(\d{3,4})(?!\d)/iu.exec(name)
      if (number && !/^20\d{2}$/u.test(number[1]) && PLAUSIBLE_NUMBER(Number(number[1]))) info.number = String(Number(number[1]))
    }
  }
  if (info.cahiers && info.year && info.month) info.title = `${CAHIERS} · ${monthLabel(info.month, info.endMonth)} ${info.year}`
  else if (info.cahiers && info.number) info.title = `${CAHIERS} · N° ${info.number}`
  return info
}

/**
 * The bundled issue an imported one duplicates (12-04): the one of the same month first (a double issue is kept
 * under its first month, so « Août » alone also finds « Juillet–Août »), else the one of the same number. When the
 * number read disagrees with the month's issue, the month wins.
 */
export function bundledTwin(info, issues) {
  if (!info?.cahiers) return undefined
  const byMonth = (key) => issues.find((issue) => issue.month === key)
  if (info.year && info.month) {
    const twin = byMonth(info.year * 100 + info.month) ?? (info.month === 8 && !info.endMonth ? byMonth(info.year * 100 + 7) : undefined)
    if (twin) return twin
  }
  return info.number ? issues.find((issue) => issue.number && String(Number(issue.number)) === info.number) : undefined
}

/** The texts an imported magazine's masthead is looked for in: its first four and last three pages, or an old record's paragraphs. */
const importedEdgeTexts = (record) => (record.pages?.length ? [...record.pages.slice(0, 4), ...record.pages.slice(-3)].map((page) => page.text)
  : [...(record.paragraphs ?? []).slice(0, OLD_RECORD_PARAGRAPHS), ...(record.paragraphs ?? []).slice(-10)])

/** A literary title as the book has it: no underscores, file extension or edition stamps (« ePub r1.1 », « (Spanish Edition) »). */
export function cleanLiteratureTitle(title) {
  const value = clean(String(title ?? '').replace(/_+/gu, ' ').replace(/\.(?:epub|txt|pdf)$/iu, '')
    .replace(/[([]\s*e-?pub(?:\s+base)?\s+r\d+(?:\.\d+)*\s*[)\]]/giu, '').replace(/\be-?pub(?:\s+base)?\s+r\d+(?:\.\d+)*\b/giu, '')
    .replace(/[([]\s*(?:\p{L}+\s+)?(?:edition|édition|edición)\s*[)\]]/giu, ''))
  return value.replace(/^[\s.:;,·–—-]+|[\s.:;,·–—-]+$/gu, '') || clean(title)
}

/** The family name of an author line for sorting: its last word, without accents. */
const surname = (author) => fold(clean(author).split(' ').at(-1) ?? '')

// ---- Learning records: what has been read -------------------------------------------------------------

async function jsonLines(path) {
  let raw
  try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  return raw.split('\n').flatMap((line) => { try { const value = JSON.parse(line); return value && typeof value === 'object' ? [value] : [] } catch { return [] } })
}

async function readingRecords(directory) {
  const [usage, reading, textbook] = await Promise.all(['material-usage.jsonl', 'reading.jsonl', 'textbook.jsonl'].map((name) => jsonLines(join(directory, name)).catch(() => [])))
  const opened = new Set(usage.filter((row) => row.type === 'opened' && typeof row.id === 'string').map((row) => row.id))
  const paragraphs = new Map()
  for (const row of reading) {
    if (row.source !== 'literature' || typeof row.docId !== 'string' || !Number.isInteger(row.from) || !Number.isInteger(row.to)) continue
    const seen = paragraphs.get(row.docId) ?? new Set()
    for (let at = row.from; at <= Math.min(row.to, row.from + 100_000); at++) seen.add(at)
    paragraphs.set(row.docId, seen)
  }
  const pages = new Map()
  for (const row of textbook) {
    const ref = row.sourceRef
    if (row.type !== 'page-view' || ref?.kind !== 'textbook' || typeof ref.id !== 'string' || !Number.isInteger(ref.page)) continue
    pages.set(ref.id, (pages.get(ref.id) ?? new Set()).add(ref.page))
  }
  return { opened, paragraphs, pages }
}

const articleProgress = (ids, opened) => {
  const read = ids.filter((id) => opened.has(id)).length
  return read ? { status: 'reading', progress: { read, total: ids.length, unit: 'articles' } } : { status: 'new' }
}
const percentProgress = (seen, total) => {
  const count = seen ? [...seen].filter((value) => value >= 1 && value <= total).length : 0
  if (!count || !total) return { status: 'new' }
  return { status: 'reading', progress: { read: Math.max(1, Math.min(100, Math.round(count * 100 / total))), total: 100, unit: 'percent' } }
}

// ---- Sources on this Mac (tests pass their own) -------------------------------------------------------------

const TEXTBOOK_ID = /^latelier-(?:a1|a2|b1|b2)(?:-cahier)?$/u
const COVER_NAME = /cover|couverture/iu
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

/**
 * The bundled and local sources the catalogue reads. Each may throw or answer nothing when it is not on this
 * Mac; the catalogue then leaves that kind out.
 */
export function defaultSources() {
  return {
    /**
     * Issues in index order: { id, title, number, pageCount, month (yyyymm or 0), path?, articles: [{ …index article, texts }],
     * pageTexts: [{ page, text }] (each indexed page once, in page order: the masthead fallback) }.
     */
    async cahiers() {
      const library = await import('./private-library.mjs')
      const { issueSortKey } = await import('./cahiersIndex.mjs')
      return library.cahiersIndex().issues.map((issue) => {
        const raw = library.cahiersArchiveIssue(issue.id)
        const spreads = new Map((raw?.articles ?? []).map((article) => [article.id, (article.spreads ?? []).map((spread) => spread.text)]))
        const authors = new Map((raw?.articles ?? []).map((article) => [article.id, library.cahiersIndexAuthor(article)]))
        return { id: issue.id, title: issue.title, number: issue.number ?? '', pageCount: issue.pageCount, path: raw?.path, month: raw?.fileName ? issueSortKey(raw.fileName) : 0,
          articles: issue.articles.map((article) => ({ ...article, rawAuthor: authors.get(article.id), texts: spreads.get(article.id) ?? [] })), pageTexts: indexPageTexts(raw) }
      })
    },
    async literature() {
      const root = new URL('../content/literature/', import.meta.url)
      const docs = []
      for (const name of (await readdir(root)).filter((entry) => entry.endsWith('.json')).sort()) {
        try { docs.push(JSON.parse(await readFile(new URL(name, root), 'utf8'))) } catch { /* A damaged file is left out. */ }
      }
      return docs
    },
    /** The textbooks /api/textbooks lists: { id, manifest, dir } (manifest read, nothing else). */
    async textbooks() {
      const { contentDirectory } = await import('./contentStore.mjs')
      const { listContentItems } = await import('./contentLibrary.mjs')
      const { safePath } = await import('./textbooks/paths.mjs')
      const books = []
      for (const entry of listContentItems(contentDirectory(), 'textbooks')) {
        if (!TEXTBOOK_ID.test(entry.name)) continue
        try {
          const manifest = JSON.parse(await readFile(await safePath(entry.root, `${entry.name}/manifest.json`), 'utf8'))
          books.push({ id: manifest.id ?? entry.name, manifest, dir: join(entry.root, entry.name) })
        } catch { /* Not readable: left out. */ }
      }
      return books
    },
    /** Édito B2 books whose PDF is on this Mac: { kind, title, pdf, tracks: [{ number, title?, page? }] }. Only titles and pages of the local index are read. */
    async edito() {
      const { discoverEditoLibrary } = await import('./edito.mjs')
      const library = discoverEditoLibrary()
      return [['student', 'Édito B2 · 学生用书'], ['workbook', 'Édito B2 · 练习册']].flatMap(([kind, title]) => {
        const pdf = library.documents[kind]
        if (!pdf) return []
        const tracks = library.collections[kind].map((file) => {
          const transcript = kind === 'student' ? library.transcripts.get(file.trackNumber) : undefined
          return { number: file.trackNumber, ...(transcript?.title ? { title: String(transcript.title) } : {}), ...(Number.isInteger(transcript?.page) ? { page: transcript.page } : {}) }
        })
        return [{ kind, title, pdf, tracks }]
      })
    },
    // (12-04) A server module, not a file under content/: the Mac build copies server/ whole but only some of content/.
    async credits() {
      return { textbooks: TEXTBOOK_CREDITS }
    },
  }
}

/** Each page of an indexed issue once, in page order, from its articles' spreads. */
export function indexPageTexts(issue) {
  const pages = new Map()
  for (const article of issue?.articles ?? []) for (const spread of article.spreads ?? []) {
    if (Number.isInteger(spread?.page) && typeof spread.text === 'string' && !pages.has(spread.page)) pages.set(spread.page, spread.text)
  }
  return [...pages].sort(([a], [b]) => a - b).map(([page, text]) => ({ page, text }))
}

/** Raised when the editor search changes: a cover's meta checked by an older search is searched again once (12-04). */
export const EDITOR_CHECK = 2

/**
 * A bundled issue's editor-in-chief: `{ editor?, source: 'pdf' | 'index' | undefined, edgeRead }`. First the masthead
 * in the PDF's text layer (its first six and last three pages); when that gives nothing (a scanned issue, or a text
 * layer that cannot be read), the index page texts (first four and last three pages, as for imported issues).
 */
export async function findIssueEditor(issue, { edgeTexts = pdfEdgeTexts } = {}) {
  let edgeRead = false
  if (issue.path) {
    const texts = await edgeTexts({ path: issue.path }).catch(() => [])
    edgeRead = texts.some((text) => /\p{L}/u.test(text ?? ''))
    const editor = edgeRead ? editorInChief(texts.join('\n')) : undefined
    if (editor) return { editor, source: 'pdf', edgeRead }
  }
  const pages = issue.pageTexts ?? []
  const editor = editorInChief([...pages.slice(0, 4), ...pages.slice(-3)].map((page) => page.text).join('\n'))
  return editor ? { editor, source: 'index', edgeRead } : { source: undefined, edgeRead }
}

const settle = async (read, fallback) => { try { return (await read()) ?? fallback } catch { return fallback } }

// ---- The catalogue ----------------------------------------------------------------------------------------

/**
 * `learnDirectory()`: the learn folder (overrides, 补全作者 results, reading records). `books`: the uploadedBooks
 * store. `covers`: libraryCovers.mjs's cache. `render`: { firstPage, edgeTexts, jpeg } (tests count calls).
 * `settings()` and `generation` ({ provider } in tests) as in AI 整理: 补全作者 uses the same service and model.
 */
export function createLibraryCatalog({ learnDirectory, books, covers, sources = defaultSources(), settings = async () => ({}), generation = {},
  render = { firstPage: renderFirstPage, edgeTexts: pdfEdgeTexts, jpeg: toCoverJpeg }, now = () => new Date() } = {}) {
  const overridesPath = () => join(learnDirectory(), 'library-overrides.json')
  const authorsPath = () => join(learnDirectory(), 'library-authors.json')
  // A damaged file is kept beside itself before anything is written over it (safeFiles.mjs).
  const readObject = (path, options) => readJsonTolerant(path, {}, options)
  let pauses = 0 // export and restore may both hold it: each resume() lifts its own
  const rechecks = new Map()
  const jobs = new Set()
  const writes = new Set()
  /** Every change goes through here: refused while a restore from backup has 书库 paused. */
  function changing(task) {
    if (pauses > 0) return Promise.reject(new CatalogError(PAUSED, 409))
    const work = Promise.resolve().then(task)
    const entry = work.then(() => undefined, () => undefined)
    writes.add(entry); void entry.then(() => writes.delete(entry))
    return work
  }
  const updateJson = (path, change) => serialized(`library-catalog\0${path}`, async () => {
    const next = change(await readObject(path, { forWrite: true }))
    await writeFileAtomic(path, JSON.stringify(next), { mode: 0o600 })
    return next
  })

  // ---- Raw entries of each source, with what the items and details are made from ----

  /** `known`: the people the bundled index names (knownPeople); a name the local rules read must be one (认人). */
  async function issueArticles(issue, stored, known) {
    const sentences = issueArticleLines(issue.articles.map((article) => article.texts ?? []))
    return issue.articles.map((article, index) => {
      const lines = sentences[index]
      // The index author checked again here (normalizeCahiersArticle already did for the bundled index): a credit,
      // loose text or an empty name counts as none, so the local rules and 补全作者 can name one (12-05).
      // `rawAuthor`: the index author before the reader's strict check, which loose text around a name made ''; with
      // `known` the people it starts with are kept (indexAuthor).
      const indexed = indexAuthor(article.author, { known }) || indexAuthor(article.rawAuthor, { known }), filled = authorName(clean(stored[article.id]?.author))
      const rule = indexed ? undefined : bylineFromLines(lines, { accept: (name) => knownPerson(name, known) })
      const found = indexed ? { author: indexed, authorSource: 'index' } : rule ? { author: rule.author, authorSource: 'rule' }
        : filled ? { author: filled, authorSource: 'model' } : { author: '', authorSource: undefined }
      return { id: article.id, title: clean(article.title), section: clean(article.section ?? ''), level: article.level ?? '', pages: article.pages, readMinutes: article.readMinutes, lines, ...found }
    })
  }

  // A PDF's first and last pages as text, read once per file (the masthead people and the editor-in-chief come from the same pages).
  const edges = new Map()
  const edgeTexts = async (source) => {
    const key = await fileFingerprint(source.path)
    if (!edges.has(key)) edges.set(key, Promise.resolve(render.edgeTexts(source)).catch((error) => { edges.delete(key); throw error }))
    return edges.get(key)
  }
  // The people an issue's masthead lists (comité de rédaction, « Ont collaboré à ce numéro »): from the PDF's pages, and
  // from the index page texts when the PDF has no text layer. A PDF that cannot be read gives the index's people only.
  const mastheadOf = async (issue) => {
    const texts = issue.path ? await edgeTexts({ path: issue.path }).catch(() => []) : []
    return mastheadPeople([...texts, ...(issue.pageTexts ?? []).map((page) => page.text)].join('\n'))
  }

  async function bundledIssues(stored) {
    const issues = await settle(() => sources.cahiers(), [])
    // The index authors that are only a name, and every name on a masthead (12-06 复验: new writers were refused).
    const names = issues.flatMap((issue) => issue.articles.map((article) => indexAuthor(article.author)))
    const listed = []
    for (let at = 0; at < issues.length; at += 4) listed.push(...await Promise.all(issues.slice(at, at + 4).map((issue) => mastheadOf(issue).catch(() => []))))
    const known = knownPeople([...names, ...listed.flat()])
    return { known, issues: await Promise.all(issues.map(async (issue, position) => ({ ...issue, position, articles: await issueArticles(issue, stored, known) }))) }
  }

  /** Imported books: summary, record and (when organised) the AI result. */
  async function importedEntries() {
    if (!books) return []
    const summaries = await settle(() => books.list(), [])
    const out = []
    for (const summary of summaries) {
      let record
      try { record = await books.readRecord(summary.id) } catch { continue }
      const state = await books.processingState(record).catch(() => ({ status: 'unprocessed' }))
      out.push({ summary, record, processed: state.status === 'processed' ? state.processed : undefined })
    }
    return out
  }

  function importedArticles(entry, stored, known) {
    const articles = entry.processed?.result?.articles ?? []
    return issueArticles({ articles: articles.map((article) => {
      const texts = (article.spreads ?? []).map((spread) => spread.text)
      const count = texts.reduce((sum, text) => sum + words(text), 0)
      return { id: article.id, title: article.title, section: article.section, level: article.level, author: '',
        pages: Array.from({ length: Math.max(0, article.pages.to - article.pages.from + 1) }, (_, index) => article.pages.from + index),
        readMinutes: Math.max(3, Math.ceil(count / 180)), texts: texts.length ? texts : article.paragraphs ?? [] }
    }) }, stored, known)
  }

  const importedStatus = (entry) => {
    const { record, summary } = entry
    if (['pending', 'running'].includes(record.ocr?.status)) return 'ocr'
    if (record.ocr?.status === 'failed') return 'failed'
    const status = summary.processing?.status
    return ['processing', 'unprocessed', 'stale', 'failed'].includes(status) ? status : undefined
  }

  // ---- Items ----

  async function gather() {
    const [stored, overrides, records, credits] = await Promise.all([readObject(authorsPath()), readObject(overridesPath()),
      readingRecords(learnDirectory()).catch(() => ({ opened: new Set(), paragraphs: new Map(), pages: new Map() })), settle(() => sources.credits(), {})])
    const [{ issues, known }, literature, textbooks, edito, imported] = await Promise.all([bundledIssues(stored), settle(() => sources.literature(), []),
      settle(() => sources.textbooks(), []), settle(() => sources.edito(), []), importedEntries()])
    const entries = []
    const edited = (id, item) => {
      const override = overrides[id]
      if (!override) return item
      return { ...item, ...(override.title ? { title: override.title } : {}), ...(override.author !== undefined ? { author: override.author, authorSource: 'edited' } : {}) }
    }
    const base = { canDelete: false, canProcess: false, canFillAuthors: false, editable: true }

    for (const issue of issues) {
      const meta = await covers?.meta(issue.id)
      const month = issue.month || 0
      entries.push({ issue, articles: issue.articles, item: edited(issue.id, { ...base, id: issue.id, segment: 'magazine', source: 'bundled', title: clean(issue.title),
        author: meta?.editor ?? CAHIERS, authorSource: meta?.editor ? 'metadata' : 'fallback',
        info: [...(issue.number ? [`N° ${issue.number}`] : []), ...(issue.pageCount ? [`${issue.pageCount} 页`] : []), `${issue.articles.length} 篇`],
        sort: month ? `a-${pad(999999 - month, 6)}-0-${pad(issue.position, 5)}` : `b-0-${pad(issue.position, 5)}`,
        cover: Boolean(issue.path), ...articleProgress(issue.articles.map((article) => article.id), records.opened),
        canFillAuthors: issue.articles.some((article) => !article.author) }) })
    }

    for (const doc of literature) {
      const id = `literature-${doc.id}`
      const total = doc.paragraphs?.length ?? 0
      entries.push({ doc, item: edited(id, { ...base, id, segment: 'literature', source: 'bundled', title: cleanLiteratureTitle(doc.title), author: clean(doc.author), authorSource: 'index',
        info: [...(doc.level ? [doc.level] : []), ...(total ? [`${total} 段`] : [])], cover: false, ...percentProgress(records.paragraphs.get(doc.id), total) }) })
    }

    for (const book of textbooks) {
      const id = `textbook-${book.id}`, manifest = book.manifest ?? {}
      const authors = Array.isArray(manifest.authors) ? manifest.authors.map(clean).filter(Boolean) : []
      const credit = credits.textbooks?.[book.id] ?? {}
      const publisher = clean(manifest.publisher) || clean(credit.publisher)
      // (12-04) Some manifest titles are file names (« L'atelier niv B1 éd2020 Livre Numérique interactif élève »).
      const title = clean(credit.title) || clean(manifest.title ?? book.id)
      const level = /-(a1|a2|b1|b2)/u.exec(book.id)?.[1]?.toUpperCase() ?? ''
      const total = manifest.pageCount ?? manifest.pages?.length ?? 0
      const units = manifest.units?.length ?? 0
      entries.push({ textbook: book, item: edited(id, { ...base, id, segment: 'textbook', source: 'bundled', title,
        author: authors.length ? authors.join(', ') : publisher, authorSource: authors.length ? 'manifest' : publisher ? 'publisher' : undefined,
        info: [...(level ? [level] : []), ...(total ? [`${total} 页`] : []), ...(units ? [`${units} 单元`] : [])],
        sort: `${LEVELS.indexOf(level) < 0 ? 9 : LEVELS.indexOf(level)}-${book.id.endsWith('-cahier') ? 1 : 0}-${fold(title)}`,
        cover: Boolean(await textbookCoverFile(book)), ...percentProgress(records.pages.get(book.id), total) }) })
    }

    for (const book of edito) {
      const id = `edito-${book.kind}`
      const publisher = clean(credits.textbooks?.[id]?.publisher)
      entries.push({ edito: book, item: edited(id, { ...base, id, segment: 'textbook', source: 'bundled', title: book.title, author: publisher, authorSource: publisher ? 'publisher' : undefined,
        info: ['B2', ...(book.tracks.length ? [`${book.tracks.length} 条音轨`] : [])], sort: `3-2-${book.kind === 'student' ? 0 : 1}`, cover: Boolean(book.pdf), status: 'new' }) })
    }

    for (const entry of imported) {
      const { record, summary, processed } = entry
      const status = importedStatus(entry)
      const common = { ...base, id: record.id, source: 'imported', canDelete: true, canProcess: true, upload: summary,
        cover: Boolean(covers?.has(record.id)) || existsSync(join(books.paths(record.id).ocr, 'source.pdf')) }
      const authorOf = (fallback, source) => (record.metadataEdited ? { author: clean(record.author), authorSource: 'edited' } : { author: fallback, authorSource: fallback ? source : undefined })
      if (record.kind === 'magazine') {
        const info = cahiersIssueInfo({ pages: record.pages ?? [], paragraphs: record.paragraphs ?? [], title: record.title, fileName: record.source?.fileName })
        const twin = bundledTwin(info, issues)
        // The duplicate's number is the bundled issue's (a misread number gives way to the month).
        if (twin?.number) info.number = String(Number(twin.number))
        const articles = processed ? await importedArticles(entry, stored, known) : []
        const editor = info.cahiers ? editorInChief(importedEdgeTexts(record).join('\n')) : undefined
        const title = record.metadataEdited ? clean(record.title) : twin ? clean(twin.title) : info.title ?? clean(record.title)
        const month = twin?.month || (info.year && info.month ? info.year * 100 + info.month : 0)
        entries.push({ imported: entry, articles, item: { ...common, segment: 'magazine', title,
          ...authorOf(info.cahiers ? editor ?? CAHIERS : clean(record.author), info.cahiers ? (editor ? 'metadata' : 'fallback') : 'metadata'),
          info: [...(info.number ? [`N° ${info.number}`] : []), ...(record.pageCount ? [`${record.pageCount} 页`] : []), ...(processed ? [`${articles.length} 篇`] : [])],
          sort: month ? `a-${pad(999999 - month, 6)}-1-${record.importedAt}` : `c-${record.importedAt}`,
          ...(status ? { status } : articleProgress(articles.map((article) => article.id), records.opened)),
          ...(twin ? { duplicateOf: { id: twin.id, number: info.number } } : {}),
          canFillAuthors: articles.some((article) => !article.author) } })
      } else if (record.kind === 'literature') {
        const kept = processed ? record.paragraphs.length - (processed.result.removed?.length ?? 0) : record.paragraphs.length
        const author = authorOf(clean(record.author), 'metadata')
        entries.push({ imported: entry, item: { ...common, segment: 'literature', title: record.metadataEdited ? clean(record.title) : cleanLiteratureTitle(record.title), ...author,
          info: [String(record.format ?? '').toUpperCase(), ...(processed?.result?.level ? [processed.result.level] : []), `${kept} 段`].filter(Boolean),
          ...(status ? { status } : percentProgress(records.paragraphs.get(record.id), kept)) } })
      } else {
        const level = processed?.result?.level ?? ''
        entries.push({ imported: entry, item: { ...common, segment: 'textbook', title: clean(record.title), ...authorOf(clean(record.author), 'metadata'),
          info: [...(level ? [level] : []), ...(record.pageCount ? [`${record.pageCount} 页`] : []), ...(processed ? [`${processed.result.sections.length} 节`] : [])],
          sort: `${LEVELS.indexOf(level) < 0 ? 9 : LEVELS.indexOf(level)}-3-${record.importedAt}`, status: status ?? 'new' } })
      }
    }
    // Literature sorts by the author line as shown (an edit included), then by title.
    for (const entry of entries) {
      if (entry.item.segment === 'literature') entry.item.sort = `${surname(entry.item.author) || '~'}\u0000${fold(entry.item.title)}`
      if (!entry.item.authorSource) delete entry.item.authorSource
      entry.item.status ??= 'new'
    }
    return { entries, stored }
  }

  async function find(id) {
    const { entries, stored } = await gather()
    const entry = entries.find((candidate) => candidate.item.id === id)
    if (!entry) throw new CatalogError('书库里没有这一项。', 404)
    return { entry, stored }
  }

  // ---- Contents (§1 GET /:id) ----

  function magazineContents(articles) {
    // (12-04) One section per name: a name met again further on (« 其他 ») adds to the first one, in article order.
    const sections = new Map()
    for (const article of articles) {
      const name = article.section || '其他'
      if (!sections.has(name)) sections.set(name, { name, articles: [] })
      sections.get(name).articles.push({ id: article.id, title: article.title, author: article.author, pages: [Math.min(...article.pages), Math.max(...article.pages)],
        readMinutes: article.readMinutes, level: article.level })
    }
    return { kind: 'magazine', sections: [...sections.values()] }
  }

  function contentsOf(entry) {
    if (entry.issue) return magazineContents(entry.articles)
    if (entry.doc) return { kind: 'literature', chapters: [], paragraphCount: entry.doc.paragraphs?.length ?? 0 }
    if (entry.textbook) {
      const manifest = entry.textbook.manifest ?? {}
      const range = (item) => (Number.isInteger(item.startPage) && Number.isInteger(item.endPage) ? { pages: [item.startPage, item.endPage] } : {})
      if (manifest.units?.length) return { kind: 'textbook', units: manifest.units.map((unit) => ({ title: `Unité ${unit.unit} · ${clean(unit.title)}`, ...range(unit) })) }
      return { kind: 'textbook', units: (manifest.sections ?? []).map((section) => ({ title: clean(section.title), ...range(section) })) }
    }
    if (entry.edito) {
      // Only the local track list (numbers, titles, pages); nothing of the book is read or sent.
      return { kind: 'textbook', units: entry.edito.tracks.map((track) => ({ title: `Piste ${pad(track.number, entry.edito.kind === 'student' ? 3 : 2)}${track.title ? ` · ${clean(track.title)}` : ''}${track.page ? `（第 ${track.page} 页）` : ''}` })) }
    }
    const { record, processed } = entry.imported
    if (record.kind === 'magazine') return processed ? magazineContents(entry.articles) : { kind: 'none', reason: '还没有整理，整理后才有目录。' }
    if (record.kind === 'literature') {
      const chapters = processed?.result?.chapters?.length ? processed.result.chapters.map((chapter) => ({ title: chapter.title, from: chapter.from }))
        : (record.toc ?? []).map((entry) => ({ title: entry.title, from: entry.from }))
      if (!processed && !chapters.length) return { kind: 'none', reason: '还没有整理，整理后才有目录。' }
      return { kind: 'literature', chapters, paragraphCount: processed ? record.paragraphs.length - (processed.result.removed?.length ?? 0) : record.paragraphs.length }
    }
    if (!processed) return { kind: 'none', reason: '还没有整理，整理后才有目录。' }
    return { kind: 'textbook', units: processed.result.sections.map((section) => ({ title: section.title, pages: [section.pages.from, section.pages.to] })) }
  }

  function detailInfo(entry) {
    const info = [...entry.item.info]
    if (entry.articles?.length) {
      const levels = LEVELS.map((level) => [level, entry.articles.filter((article) => article.level === level).length]).filter(([, count]) => count)
      if (levels.length) info.push(levels.map(([level, count]) => `${level} ${count}`).join(' · '))
      info.push(`作者 ${entry.articles.filter((article) => article.author).length}/${entry.articles.length}`)
    }
    const processing = entry.imported?.summary?.processing
    if (processing?.status === 'processed' && processing.processedAt) info.push(`${processing.processedAt.slice(0, 10)} 整理`)
    return info
  }

  // ---- Covers (§1 GET /:id/cover) ----

  async function textbookCoverFile(book) {
    const first = book.manifest?.pages?.[0]
    const candidates = [join(book.dir, 'pages', '0001.png'), ...(first?.key ? [join(book.dir, 'pages', `${first.key}.png`)] : [])]
    for (const path of candidates) if (existsSync(path)) return path
    const assets = join(book.dir, 'assets')
    // A book kept as HTML pages (L'atelier B1, B2): its first page is the cover, drawn as one picture from the book's own assets.
    if (first?.key) {
      const html = await readFile(join(book.dir, 'pages', `${first.key}.html`), 'utf8').catch(() => '')
      const name = /<img\b[^>]*\bsrc="[^"]*\/assets\/([^"?#]+)"/iu.exec(html)?.[1]
      if (name && !name.split('/').includes('..') && IMAGE.has(extname(name).toLowerCase())) {
        const path = join(assets, ...name.split('/'))
        if (existsSync(path)) return path
      }
    }
    const walk = async (folder, depth) => {
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const path = join(folder, entry.name)
        if (entry.isFile() && IMAGE.has(extname(entry.name).toLowerCase()) && COVER_NAME.test(entry.name)) return path
        if (entry.isDirectory() && !entry.isSymbolicLink() && depth > 0) { const found = await walk(path, depth - 1); if (found) return found }
      }
      return undefined
    }
    return walk(assets, 2)
  }

  const fileFingerprint = async (path) => { const info = await stat(path); return `${path}:${info.size}:${Math.round(info.mtimeMs)}` }

  async function cover(id) {
    if (!covers) return undefined
    const { entry } = await find(id)
    if (entry.doc) return undefined
    if (entry.imported) {
      const kept = await covers.any(id)
      if (kept) return kept
      // A scanned PDF keeps its file until its OCR is done; a cover can still be made from it.
      const scan = join(books.paths(id).ocr, 'source.pdf')
      if (!existsSync(scan)) return undefined
      return covers.get(id, { fingerprint: entry.imported.record.source?.sha256 ?? await fileFingerprint(scan), make: async () => ({ jpeg: await render.jpeg(await render.firstPage({ path: scan })) }) })
    }
    if (entry.textbook) {
      const path = await textbookCoverFile(entry.textbook)
      if (!path) return undefined
      return covers.get(id, { fingerprint: await fileFingerprint(path), make: async () => ({ jpeg: await render.jpeg(await readFile(path)) }) })
    }
    const path = entry.issue?.path ?? entry.edito?.pdf
    if (!path || !existsSync(path)) return undefined
    const editorMeta = async () => {
      const found = await findIssueEditor(entry.issue, { edgeTexts })
      return { ...(found.editor ? { editor: found.editor, editorSource: found.source } : {}), checked: EDITOR_CHECK }
    }
    const jpeg = await covers.get(id, { fingerprint: await fileFingerprint(path), make: async () => {
      const jpeg = await render.jpeg(await render.firstPage({ path }))
      // The editor-in-chief, read from the masthead while the issue is open anyway (§1).
      return entry.issue ? { jpeg, meta: await editorMeta() } : { jpeg }
    } })
    // A cover kept from an older search (an empty meta) is searched again once, without making the cover again.
    if (jpeg && entry.issue && (await covers.meta(id))?.checked !== EDITOR_CHECK) {
      if (!rechecks.has(id)) rechecks.set(id, editorMeta().then((meta) => covers.setMeta(id, meta)).catch(() => undefined).finally(() => rechecks.delete(id)))
      await rechecks.get(id)
    }
    return jpeg
  }

  // ---- Edits (§1 PATCH) ----

  function checkedEdits(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length || Object.keys(changes).some((key) => !['title', 'author'].includes(key)))
      throw new CatalogError('只能修改标题和作者。', 400)
    const out = {}
    for (const field of ['title', 'author']) {
      if (changes[field] === undefined) continue
      if (typeof changes[field] !== 'string') throw new CatalogError('标题和作者需要是文字。', 400)
      const value = clean(changes[field])
      if (value.length > 200 || (field === 'title' && !value)) throw new CatalogError(field === 'title' ? '标题不能为空，最多 200 字。' : '作者最多 200 字。', 400)
      out[field] = value
    }
    return out
  }

  async function update(id, changes) {
    const edits = checkedEdits(changes)
    const { entry } = await find(id)
    if (entry.imported) {
      // Imported books keep their own record (metadataEdited), as with 书库's own edit.
      await books.update(id, edits)
    } else {
      await changing(() => updateJson(overridesPath(), (all) => {
        const next = { ...all[id] }
        if (edits.title !== undefined) next.title = edits.title
        // An empty author goes back to the original one.
        if (edits.author !== undefined) { if (edits.author) next.author = edits.author; else delete next.author }
        const rest = { ...all }
        if (Object.keys(next).length) rest[id] = next; else delete rest[id]
        return rest
      }))
    }
    return { item: (await find(id)).entry.item }
  }

  // ---- 补全作者 (§1 GET / POST /:id/authors) ----

  async function pendingArticles(id) {
    const { entry } = await find(id)
    if (entry.item.segment !== 'magazine') throw new CatalogError('只有杂志可以补全作者。', 400)
    if (entry.imported && !entry.imported.processed) throw new CatalogError('这期杂志还没有整理，整理后才能补全作者。', 409)
    return entry.articles.filter((article) => !article.author && article.lines.length)
  }

  async function authorsPreview(id) {
    const articles = await pendingArticles(id)
    const service = generationServiceOf(await settings())
    const batches = authorsBatches(articles.map((article) => ({ id: article.id, lines: article.lines })))
    const sent = batches.reduce((sum, batch) => sum + batch.articles.length, 0)
    const skipped = articles.length - sent
    if (!articles.length) return { sends: { articles: 0, calls: 0, text: '这期每篇文章都已经有作者，不需要补全。' } }
    if (!sent) return { sends: { articles: 0, calls: 0, text: `这期还有 ${articles.length} 篇没有作者，但文中都没有找到 « par 名字 » 这样的署名候选，不需要发送。` } }
    const text = `会发送给 ${generationServiceName(service)}：${sent} 篇没有作者的文章里找到的署名候选（« par 名字 » 前后各约 ${AUTHORS_WINDOW} 字的短片段，带编号，每篇最多 ${AUTHORS_CANDIDATES} 处，开头 ${AUTHORS_HEAD} 句和结尾 ${AUTHORS_TAIL} 句里的优先），分 ${batches.length} 次发送。`
      + `${skipped ? `另外 ${skipped} 篇文中没有候选，不发送。` : ''}模型只回答选哪个编号，作者名由本机从原文里取出；其余正文只留在本机。`
    return { sends: { articles: sent, calls: batches.length, text } }
  }

  /**
   * Ask the 整理 service, batch by batch, which candidate (authorCandidates) is each article's byline. `onStart` is called once the
   * service is connected (the route then starts its stream); a service that cannot be used is refused before
   * (400). Each batch's results are saved as soon as it is checked, so a cancel keeps the batches already done.
   */
  async function fillAuthors(id, { signal, onStart = () => {}, onEvent = () => {} } = {}) {
    if (pauses > 0) throw new CatalogError(PAUSED, 409)
    // Counted before anything is awaited, so a pause that starts meanwhile stops it and waits for it to exit.
    const controller = new AbortController()
    const stop = () => controller.abort(signal.reason)
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) controller.abort()
    let exited
    const job = { controller, exited: new Promise((resolve) => { exited = resolve }) }
    jobs.add(job)
    try {
      const articles = await pendingArticles(id)
      const batches = authorsBatches(articles.map((article) => ({ id: article.id, lines: article.lines })))
      let connection, model, service
      if (batches.length) {
        const current = await settings()
        try { service = validateGenerationService(generationServiceOf(current)) } catch (error) { throw new CatalogError(error.message, 400) }
        try {
          // The service, model and effort of AI 整理; never another one, never a higher effort. DeepSeek without
          // thinking (12-05): picking a number needs none, and its thinking counts toward max_tokens — a 25-article
          // batch of invented text used all 4000 tokens on reasoning and came back with no answer at all.
          ;({ connection, model } = await draftingConnection(generation, { service, effort: chosenEffort(current), signal: controller.signal, thinking: 'disabled',
            maxTokens: 4000, timeoutMs: 5 * 60_000, codexOptions: { answerTimeoutMs: 5 * 60_000 } }))
        } catch (error) {
          if (controller.signal.aborted) throw error
          throw new CatalogError(error instanceof GenerationProviderError ? error.message : friendlyGenerationError(service, error), 400)
        }
      }
      onStart()
      let filled = 0, done = 0
      for (const batch of batches) {
        controller.signal.throwIfAborted()
        const response = await connection.complete({ model, messages: [{ role: 'system', content: AUTHORS_SYSTEM }, { role: 'user', content: batch.text }] }, controller.signal, AUTHORS_SCHEMA)
        controller.signal.throwIfAborted()
        const choice = response?.choices?.[0]
        let value
        try { value = JSON.parse(choice?.message?.content ?? '') } catch { value = undefined }
        // No usable answer is a failure, never « 补上了 0/N »: the batches already checked stay saved.
        if (!value || typeof value !== 'object' || !Array.isArray(value.articles)) {
          throw new CatalogError(`${generationServiceName(service)} 这次没有给出可用的回答${choice?.finish_reason === 'length' ? '（回答被截断）' : ''}，`
            + `${done ? `前 ${done} 批已经保存，` : ''}请重试。`, 502)
        }
        const found = checkAuthorsAnswer(value, batch)
        if (found.length) {
          const at = now().toISOString()
          controller.signal.throwIfAborted()
          await updateJson(authorsPath(), (all) => ({ ...all, ...Object.fromEntries(found.map((item) => [item.id, { author: item.author, line: item.line, at }])) }))
          filled += found.length
        }
        done++
        onEvent({ type: 'progress', done, calls: batches.length })
      }
      // Out of the articles sent (those with a candidate), as the preview counts them.
      return { filled, total: batches.reduce((sum, batch) => sum + batch.articles.length, 0) }
    } finally {
      signal?.removeEventListener('abort', stop)
      jobs.delete(job)
      exited()
    }
  }

  // ---- 电影手册's issue picker (§5 GET /api/library/cahiers/issues) ----

  async function cahiersIssues() {
    const { entries } = await gather()
    const issues = entries.filter((entry) => entry.item.segment === 'magazine' && (entry.issue || (entry.imported?.processed && !entry.item.duplicateOf)))
      .sort((a, b) => (a.item.sort < b.item.sort ? -1 : a.item.sort > b.item.sort ? 1 : 0))
    return { issues: issues.map((entry) => {
      const number = /^N° (\d+)$/u.exec(entry.item.info[0] ?? '')?.[1]
      return { id: entry.item.id, title: entry.item.title, ...(number ? { number } : {}), source: entry.item.source,
      articles: entry.articles.map((article) => ({ id: article.id, title: article.title, author: article.author, pages: article.pages, readMinutes: article.readMinutes, ...(article.section ? { section: article.section } : {}) })) }
    }) }
  }

  return {
    async list() { return { items: (await gather()).entries.map((entry) => entry.item) } },
    async detail(id) {
      const { entry } = await find(id)
      return { item: { ...entry.item, info: detailInfo(entry) }, contents: contentsOf(entry) }
    },
    cover,
    update,
    authorsPreview,
    fillAuthors,
    cahiersIssues,
    /**
     * For an export or a restore from backup: stop 补全作者 runs and wait for them to exit (one still running
     * could write library-authors.json into the folder being zipped or swapped), wait for edits under way,
     * refuse new ones until `resume()`. Either wait running out lifts the pause and refuses (409).
     */
    async pause({ writeWait = 30_000, jobWait = 10_000 } = {}) {
      pauses++
      let lifted = false
      const resume = () => { if (!lifted) { lifted = true; pauses-- } }
      const running = [...jobs]
      for (const job of running) job.controller.abort()
      if (!await settlesWithin(running.map((job) => job.exited), jobWait)) {
        resume()
        throw new CatalogError('补全作者没有及时停下，这次没有暂停书库目录。请稍后再试。', 409)
      }
      if (!await settlesWithin([...writes], writeWait)) {
        resume()
        throw new CatalogError('书库目录还有修改没有结束，这次没有暂停。请稍后再试。', 409)
      }
      return resume
    },
  }
}

// ---- Routes ------------------------------------------------------------------------------------------------

const jsonRequest = (request) => /^application\/json(?:\s*;|$)/iu.test(String(request.headers['content-type'] ?? '').trim())
function send(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(payload))
}

/**
 * GET /api/library/catalog, GET|PATCH /api/library/catalog/:id, GET /api/library/catalog/:id/cover,
 * GET|POST /api/library/catalog/:id/authors (POST: JSON only, NDJSON answer; closing the connection cancels),
 * GET /api/library/cahiers/issues.
 */
export function createLibraryCatalogRoutes(catalog) {
  return async (request, url, response) => {
    const { pathname } = url
    if (pathname !== '/api/library/cahiers/issues' && pathname !== '/api/library/catalog' && !pathname.startsWith('/api/library/catalog/')) return false
    try {
      if (pathname === '/api/library/cahiers/issues') {
        if (request.method !== 'GET') { send(response, 405, { error: '这个操作不支持。' }); return true }
        send(response, 200, await catalog.cahiersIssues()); return true
      }
      if (pathname === '/api/library/catalog') {
        if (request.method !== 'GET') { send(response, 405, { error: '这个操作不支持。' }); return true }
        send(response, 200, await catalog.list()); return true
      }
      const [rawId, action, extra] = pathname.slice('/api/library/catalog/'.length).split('/')
      let id
      try { id = decodeURIComponent(rawId) } catch { id = '' }
      if (!/^[a-z0-9][a-z0-9-]{0,99}$/u.test(id) || extra !== undefined) { send(response, 404, { error: '这个接口不存在。' }); return true }
      if (action === undefined && request.method === 'GET') { send(response, 200, await catalog.detail(id)); return true }
      if (action === undefined && request.method === 'PATCH') {
        let changes
        try { changes = JSON.parse(await readBodyText(request, 16 * 1024) || '{}') } catch { throw new CatalogError('请求格式不对。', 400) }
        send(response, 200, await catalog.update(id, changes)); return true
      }
      if (action === 'cover' && request.method === 'GET') {
        const jpeg = await catalog.cover(id)
        if (!jpeg) { send(response, 404, { error: '这一项没有封面。' }); return true }
        response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' })
        response.end(jpeg); return true
      }
      if (action === 'authors' && request.method === 'GET') { send(response, 200, await catalog.authorsPreview(id)); return true }
      if (action === 'authors' && request.method === 'POST') {
        // Like AI 整理: a plain form on another page cannot send a JSON body, and a cross-site fetch that does is preflighted.
        if (!jsonRequest(request)) throw new CatalogError('请求格式不对：这个操作只能在书库里点按钮发起。', 415)
        await readBodyText(request, 16 * 1024).catch(() => '')
        const controller = new AbortController()
        const onClose = () => { if (!response.writableEnded) controller.abort() }
        response.on('close', onClose)
        let started = false
        const sendEvent = (event) => { if (!controller.signal.aborted && !response.writableEnded) response.write(`${JSON.stringify(event)}\n`) }
        try {
          const result = await catalog.fillAuthors(id, { signal: controller.signal, onEvent: sendEvent,
            onStart: () => { started = true; response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }) } })
          sendEvent({ type: 'result', ...result })
        } catch (error) {
          if (!started) throw error
          if (!controller.signal.aborted) sendEvent({ type: 'error', message: error instanceof CatalogError || error instanceof GenerationProviderError || ['EDAMAGED', 'ESYMLINK'].includes(error?.code) ? error.message : '补全作者没有完成，请重试。' })
        } finally {
          response.off('close', onClose)
          if (started && !response.writableEnded) response.end()
        }
        return true
      }
      send(response, 405, { error: '这个操作不支持。' }); return true
    } catch (error) {
      if (response.destroyed || response.writableEnded || response.headersSent) return true
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500
      // A damaged file that could not be kept aside, or a link on the way: its own message says which and what to do.
      send(response, status, { error: status === 500 && !['EDAMAGED', 'ESYMLINK'].includes(error?.code) ? '书库目录没有读出来，请重试。' : error.message })
      return true
    }
  }
}
