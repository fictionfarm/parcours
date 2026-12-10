// 书架 › 书库: French books, magazines and textbooks the learner imports (EPUB, TXT, PDF). Each file is
// parsed once and kept beside the learner's other app data, never in the repository. Importing only
// stores on this Mac; nothing is sent to an AI until the learner presses « AI 整理 » (libraryProcessing.mjs).
// Uploaded archives are read in memory only. Full description: docs/library.md.
//
// library/books/<id>.json, id = book-<16 hex> (from the text, or from the bytes for a scanned PDF, so the
// same file imported again finds the copy already there):
//   { id, kind: 'literature' | 'magazine' | 'textbook', title, author, format: 'epub' | 'txt' | 'pdf', importedAt,
//     textSource: 'text' | 'ocr', paragraphs: string[], pageCount?, pages?: [{ page, text }] (PDF only; lines joined by \n),
//     ocr?: { status: 'pending' | 'running' | 'done' | 'failed', done, total, error? }, metadataEdited?,
//     toc?: [{ title, from }] (an EPUB's own table of contents; from = 1-based paragraph) }
// Files written before 书库 have no kind or textSource: they read as literature from a text layer.
// Beside it: <id>.processed.json and <id>.status.json (AI 整理), cache/<id>/ (checked model answers),
// ocr/<id>/ (the scanned PDF and per-page OCR lines while the background reading runs).
// .trash/<id>/ is 最近删除 (a deleted book, until put back or removed for good): never listed, read or backed up.
import { settlesWithin } from './writeActivity.mjs'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { link, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { XMLParser } from 'fast-xml-parser'
import { JSDOM } from 'jsdom'
import { documentTextFromDocument } from './documentText.mjs'
import { ensureDirectory, refuseLinks, serialized, writeFileAtomic } from './safeFiles.mjs'
import { joinPrintedLines } from './lineHyphens.mjs'

export const MAX_BOOK_BYTES = 50 * 1024 * 1024
const MAX_ENTRY_BYTES = 64 * 1024 * 1024
const MAX_TEXT_BYTES = 200 * 1024 * 1024
const MAX_PARAGRAPHS = 50_000
// Paragraph explanations take at most 3000 characters (readingExplain.mjs); longer blocks are cut at sentence ends.
const PARAGRAPH_SPLIT = 2400
const BOOK_ID = /^book-[a-f0-9]{16}$/u
export const BOOK_FORMATS = Object.freeze(['epub', 'txt', 'pdf'])

export class UploadedBookError extends Error {
  constructor(message, statusCode = 422) {
    super(message)
    this.statusCode = statusCode
  }
}

/** Like the learn and content folders: only the Mac app writes into the learner's Application Support. */
export function uploadedBooksDirectory(env = process.env) {
  if (env.PARCOURS_BOOKS_DIR) return env.PARCOURS_BOOKS_DIR
  if (env.PARCOURS_MAC_APP === '1') return join(homedir(), 'Library', 'Application Support', 'Parcours', 'library', 'books')
  return join(tmpdir(), 'parcours-books-dev')
}

const clean = (value) => String(value ?? '').normalize('NFC').replace(/[­​﻿]/gu, '').replace(/\s+/gu, ' ').trim()
const hasLetters = (value) => /\p{L}/u.test(value)

/** Cut a block longer than an explanation allows at sentence ends (or, failing that, at spaces). */
function splitLong(paragraph) {
  if (paragraph.length <= PARAGRAPH_SPLIT) return [paragraph]
  const sentences = paragraph.match(/[^.!?…»]+(?:[.!?…»]+\s*|$)/gu) ?? [paragraph]
  const parts = []
  let current = ''
  for (const sentence of sentences) {
    if (current && (current + sentence).length > PARAGRAPH_SPLIT) { parts.push(current.trim()); current = '' }
    current += sentence
    while (current.length > PARAGRAPH_SPLIT) {
      const cut = current.lastIndexOf(' ', PARAGRAPH_SPLIT)
      const at = cut > PARAGRAPH_SPLIT / 2 ? cut : PARAGRAPH_SPLIT
      parts.push(current.slice(0, at).trim()); current = current.slice(at)
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

export function finishParagraphs(blocks) {
  const paragraphs = blocks.map(clean).filter(hasLetters).flatMap(splitLong)
  if (paragraphs.length > MAX_PARAGRAPHS) throw new UploadedBookError(`这本书超过 ${MAX_PARAGRAPHS} 段，暂时无法导入。`)
  return paragraphs
}

// ---- TXT ---------------------------------------------------------------------------------

/**
 * Whether a TXT file's first line reads as its title: 1–100 characters with at least two letters, at most
 * 15 words, starting with a capital letter, a digit or an opening quote (not a lower-case word), not ending
 * in « . , ; : » or a lone « … » (a sentence, or a phrase that goes on; « ! », « ? » are fine), and not a
 * chapter or part heading (« Chapitre 1 », « Partie II », « Prologue »…, which belong to the text).
 */
export function txtTitleLine(line) {
  const text = clean(line)
  if (!text || text.length > 100 || (text.match(/\p{L}/gu)?.length ?? 0) < 2 || text.split(' ').length > 15) return false
  if (!/^[\p{Lu}\p{N}«"“'‘(]/u.test(text)) return false
  if (/[.,;:…]$/u.test(text)) return false
  if (/^(?:chapitre|chapter|partie|part|livre|tome|prologue|épilogue|preface|préface|avant-propos|introduction|sommaire|table)\b/iu.test(text)) return false
  return true
}

export function parseTxt(bytes) {
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new UploadedBookError('TXT 文件需要是 UTF-8 编码。可以在「文本编辑」里另存为 UTF-8 后再导入。') }
  text = text.replace(/^﻿/u, '').replace(/\r\n?/gu, '\n')
  let blocks = text.split(/\n[\t  ]*\n/u)
  // A file with no blank lines at all keeps one paragraph per line.
  if (blocks.length === 1) blocks = text.split('\n')
  const paragraphs = finishParagraphs(blocks)
  // The first line is the title when it stands alone (its own paragraph), reads as one and the text goes on after it.
  const [first] = blocks.map(clean).filter(hasLetters)
  if (paragraphs.length > 1 && first !== undefined && paragraphs[0] === first && txtTitleLine(first)) return { title: first, paragraphs: paragraphs.slice(1) }
  return { paragraphs }
}

// ---- EPUB (zip, read in memory) ----------------------------------------------------------

function zipEntries(bytes) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const invalid = () => new UploadedBookError('这个 EPUB 文件已损坏或不是 EPUB。')
  let end = -1
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 22 - 65_535); at--) {
    if (buffer.readUInt32LE(at) === 0x06054b50) { end = at; break }
  }
  if (end < 0) throw invalid()
  const count = buffer.readUInt16LE(end + 10)
  let offset = buffer.readUInt32LE(end + 16)
  if (count === 0xffff || offset === 0xffffffff) throw new UploadedBookError('这个 EPUB 用了暂不支持的压缩格式（ZIP64）。')
  const entries = new Map()
  for (let index = 0; index < count; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw invalid()
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10)
    const compressed = buffer.readUInt32LE(offset + 20), size = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32)
    const local = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString(flags & 0x800 ? 'utf8' : 'latin1', offset + 46, offset + 46 + nameLength)
    entries.set(name, { flags, method, compressed, size, local })
    offset += 46 + nameLength + extraLength + commentLength
  }
  let total = 0
  const read = (name) => {
    const entry = entries.get(name)
    if (!entry) return undefined
    if (entry.flags & 0x1) throw new UploadedBookError('这本 EPUB 有版权保护（DRM），无法导入。')
    if (entry.size > MAX_ENTRY_BYTES || (total += entry.size) > MAX_TEXT_BYTES) throw new UploadedBookError('这个 EPUB 解压后太大，暂时无法导入。')
    if (entry.local + 30 > buffer.length || buffer.readUInt32LE(entry.local) !== 0x04034b50) throw invalid()
    const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28)
    const data = buffer.subarray(start, start + entry.compressed)
    if (entry.method === 0) return data
    if (entry.method !== 8) throw new UploadedBookError('这个 EPUB 用了暂不支持的压缩方式。')
    try { return inflateRawSync(data, { maxOutputLength: Math.max(1, entry.size) }) } catch { throw invalid() }
  }
  return { names: [...entries.keys()], read }
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, textNodeName: '#text' })
const list = (value) => Array.isArray(value) ? value : value === undefined ? [] : [value]
const textOf = (value) => clean(typeof value === 'object' && value !== null ? value['#text'] ?? '' : value)

function chapterBlocks(source) {
  // The HTML parser also reads XHTML, forgives what strict XML would refuse, and gives the
  // upper-case tag names the shared extractor expects.
  const dom = new JSDOM(source, { contentType: 'text/html' })
  try {
    const { document } = dom.window
    if (!document.body) return []
    // Footnote markers and page-number spans are not part of the text.
    for (const link of document.querySelectorAll('sup a, a[role="doc-noteref"]')) (link.closest('sup') ?? link).remove()
    for (const node of document.querySelectorAll('[role="doc-pagebreak"]')) node.remove()
    return documentTextFromDocument(document).split(/\n+/u)
  } finally { dom.window.close() }
}

// ---- Front matter of an EPUB (production notes) ------------------------------------------

/**
 * Lines an EPUB's makers put before the text, which are not part of the book: the edition stamp
 * (« ePub r1.1 », « ePub base r2.1 »), the digital editor and its date stamp (« Editor digital: … »,
 * « Titivillus 12.03.13 »), original title, translation and cover credits (« Título original: … »,
 * « Traduction : … », « Diseño de cubierta: … »), ISBN, copyright and legal notes, a bare web address.
 * Each pattern names one of these on its own line; none of them reads as a sentence of a story.
 */
const FRONT_MATTER = [
  /^e-?pub(?:\s+base)?\s+r\d+(?:\.\d+)*$/iu,
  /^(?:editor(?:a)?|edici[oó]n|[ée]dition|edition)\s+(?:digital|num[ée]rique|electr[oó]nica|[ée]lectronique)(?:\s*[:：].*)?$/iu,
  /^(?:t[ií]tulo original|titre original|original title)\s*[:：]/iu,
  /^(?:traducci[oó]n|traduction|traduit (?:de|par)|translated by|dise[ñn]o(?: de)? (?:de )?(?:cubierta|portada)|cubierta|couverture|illustration de couverture|cr[ée]dits?|correcci[oó]n(?:es)?|maquetaci[oó]n|conversi[oó]n|conversion|mise en page|ilustraciones?)\s*[:：]/iu,
  /^isbn(?:[\s:-]|$)/iu,
  /^(?:©|\(c\)\s|copyright\b)/iu,
  /^(?:tous droits r[ée]serv[ée]s|todos los derechos reservados|all rights reserved)/iu,
  /^(?:d[ée]p[oô]t l[ée]gal|achev[ée] d['’]imprimer)/iu,
  /^(?:https?:\/\/|www\.)\S+$/iu,
  /^epublibre(?:\.org)?$/iu,
]
/**
 * Taken out only next to another production line (they could be text anywhere else): the digital editor's
 * signature and date (« Titivillus 12.03.13 ») and the rights line under an original title (« Auteur, 1984 »).
 */
const NEXT_TO_FRONT_MATTER = [
  /^[\p{L}\d_.-]{2,30}(?:\s[\p{L}\d_.-]{2,30})?\s\d{1,2}[./]\d{1,2}[./]\d{2,4}$/u,
  /^\p{L}[^.!?:;]{1,80},\s*\d{4}(?:\s*[-–]\s*\d{4})?$/u,
]
/** The front of the book: no further than this many paragraphs, and only before the first paragraph of prose. */
const FRONT_LIMIT = 40
/** A synopsis or blurb (at most this many prose paragraphs) may come before the production notes. */
const LEADING_PROSE = 2
const isProse = (paragraph) => paragraph.length >= 200 || (paragraph.length >= 80 && /[.!?…»]$/u.test(paragraph) && paragraph.split(' ').length >= 12)
const isFrontMatter = (paragraph) => FRONT_MATTER.some((pattern) => pattern.test(paragraph))

/**
 * Where the front of the book ends: at the first paragraph of prose, unless production notes come after it.
 * With p0, p1, p2 the first prose paragraphs (within FRONT_LIMIT), the front reaches p_k for the largest
 * k ≤ LEADING_PROSE whose stretch between p_(k-1) and p_k holds a FRONT_MATTER line (p_k a real prose paragraph
 * within FRONT_LIMIT, not the end of the book); so a synopsis of one
 * or two paragraphs before « ePub r1.1 … Título original » does not hide the notes after it.
 */
function frontEnd(paragraphs) {
  const limit = Math.min(paragraphs.length, FRONT_LIMIT)
  const nextProse = (from) => { let at = from; while (at < limit && !isProse(paragraphs[at])) at++; return at }
  const starts = [nextProse(0)]
  while (starts.length <= LEADING_PROSE && starts.at(-1) < limit) starts.push(nextProse(starts.at(-1) + 1))
  let end = starts[0]
  // Only notes that prose follows (within the limit) are front matter: a note-like line after the last prose is the book's.
  for (let k = 1; k < starts.length; k++) if (starts[k] < limit && paragraphs.slice(starts[k - 1] + 1, starts[k]).some(isFrontMatter)) end = starts[k]
  return end
}

/**
 * Drop an EPUB's production notes at the front (FRONT_MATTER), before the first paragraph of prose (or
 * after a synopsis, see frontEnd) and within the first FRONT_LIMIT paragraphs; nothing after that is looked
 * at, and the title, author, dedication and synopsis stay. Rules only, no AI; AI 整理 later works on what is left.
 */
export function stripEpubFrontMatter(paragraphs) {
  const drop = frontMatterDrops(paragraphs)
  return paragraphs.filter((_, index) => !drop.has(index))
}

/** The indexes stripEpubFrontMatter drops (none when dropping them would leave the book empty). */
export function frontMatterDrops(paragraphs) {
  const drop = new Set()
  const end = frontEnd(paragraphs)
  for (let index = 0; index < end; index++) if (isFrontMatter(paragraphs[index])) drop.add(index)
  if (drop.size) {
    for (let index = 0; index < end; index++) {
      if (!drop.has(index) && NEXT_TO_FRONT_MATTER.some((pattern) => pattern.test(paragraphs[index])) && (drop.has(index - 1) || drop.has(index + 1))) drop.add(index)
    }
  }
  // Never leave a book empty for the sake of its front matter.
  return drop.size === paragraphs.length ? new Set() : drop
}

// ---- EPUB table of contents and cover (书库目录) ------------------------------------------------

const TOC_MAX = 500
const hrefPath = (base, href) => {
  let path
  try { path = decodeURIComponent(String(href).split('#')[0]) } catch { path = String(href).split('#')[0] }
  return posix.normalize(base === '.' ? path : posix.join(base, path))
}
const hrefFragment = (href) => { const at = String(href).indexOf('#'); if (at < 0) return ''; try { return decodeURIComponent(String(href).slice(at + 1)) } catch { return String(href).slice(at + 1) } }

/** Entries of an EPUB 3 nav document: the toc nav (or the first nav), every link in reading order, with paths from the OPF folder. */
function navEntries(source, navPath) {
  const dom = new JSDOM(source, { contentType: 'text/html' })
  try {
    const navs = [...dom.window.document.querySelectorAll('nav')]
    const nav = navs.find((element) => /\btoc\b/u.test(element.getAttribute('epub:type') ?? element.getAttribute('role') ?? '')) ?? navs[0]
    if (!nav) return []
    return [...nav.querySelectorAll('a[href]')].map((link) => ({ title: clean(link.textContent), path: hrefPath(posix.dirname(navPath), link.getAttribute('href')), fragment: hrefFragment(link.getAttribute('href')) }))
  } finally { dom.window.close() }
}

/** Entries of an EPUB 2 NCX navMap, nested navPoints flattened in reading order. */
function ncxEntries(source, ncxPath) {
  const out = []
  const walk = (points) => {
    for (const point of list(points)) {
      const src = point?.content?.['@_src']
      if (src) out.push({ title: textOf(list(point.navLabel)[0]?.text), path: hrefPath(posix.dirname(ncxPath), src), fragment: hrefFragment(src) })
      walk(point?.navPoint)
    }
  }
  walk(xml.parse(source)?.ncx?.navMap?.navPoint)
  return out
}

/**
 * The book's own table of contents as `[{ title, from }]`, `from` the 1-based number of the entry's first
 * paragraph among the paragraphs kept after the front matter. An entry pointing inside a file (#id) starts at the
 * paragraph that begins with that element's text, else at the file's first paragraph; an entry in the dropped front
 * matter starts at the next kept paragraph. Entries that point nowhere, repeat a start or go backwards are left out.
 */
function epubToc({ entries, files, paragraphs, drop, read }) {
  const keptBefore = []
  let kept = 0
  for (let index = 0; index < paragraphs.length; index++) { keptBefore[index] = kept; if (!drop.has(index)) kept++ }
  const toc = []
  for (const entry of entries.slice(0, TOC_MAX * 2)) {
    const file = files.get(entry.path)
    if (!entry.title || !file || !file.count) continue
    let at = file.start
    if (entry.fragment) {
      const source = read(entry.path)
      if (source) {
        const dom = new JSDOM(source, { contentType: 'text/html' })
        try {
          const heading = clean(dom.window.document.getElementById(entry.fragment)?.textContent ?? '').slice(0, 80)
          if (heading) for (let index = file.start; index < file.start + file.count; index++) if (paragraphs[index].startsWith(heading)) { at = index; break }
        } finally { dom.window.close() }
      }
    }
    while (at < paragraphs.length && drop.has(at)) at++
    if (at >= paragraphs.length) continue
    const from = keptBefore[at] + 1
    if (toc.length && from <= toc.at(-1).from) continue
    toc.push({ title: entry.title.slice(0, 200), from })
    if (toc.length >= TOC_MAX) break
  }
  return toc
}

export function parseEpub(bytes) {
  const zip = zipEntries(bytes)
  const decode = (data) => data && new TextDecoder('utf-8').decode(data)
  const encryption = decode(zip.read('META-INF/encryption.xml'))
  // Font obfuscation also lives in encryption.xml; only encrypted text documents mean DRM.
  if (encryption && /EncryptedData/u.test(encryption) && !/(?:obfuscation|font)/iu.test(encryption)) throw new UploadedBookError('这本 EPUB 有版权保护（DRM），无法导入。')
  const container = decode(zip.read('META-INF/container.xml'))
  if (!container) throw new UploadedBookError('这个 EPUB 文件已损坏或不是 EPUB。')
  const rootfile = list(xml.parse(container)?.container?.rootfiles?.rootfile)[0]?.['@_full-path']
  const opfSource = rootfile && decode(zip.read(rootfile))
  if (!opfSource) throw new UploadedBookError('这个 EPUB 缺少书目信息（OPF），无法读取。')
  const pkg = xml.parse(opfSource)?.package
  const metadata = pkg?.metadata ?? {}
  const base = posix.dirname(rootfile)
  const manifest = new Map(list(pkg?.manifest?.item).map((item) => [item['@_id'], item]))
  const blocks = []
  // Where each spine file's paragraphs start, for the table of contents (finishParagraphs works block by block).
  const files = new Map(), sources = new Map()
  let start = 0
  for (const ref of list(pkg?.spine?.itemref)) {
    const item = manifest.get(ref['@_idref'])
    if (!item || !/x?html/iu.test(item['@_media-type'] ?? '') || ref['@_linear'] === 'no') continue
    let href
    try { href = decodeURIComponent(String(item['@_href']).split('#')[0]) } catch { href = String(item['@_href']) }
    const path = posix.normalize(base === '.' ? href : posix.join(base, href))
    const source = decode(zip.read(path))
    if (!source) continue
    const fileBlocks = chapterBlocks(source)
    blocks.push(...fileBlocks)
    sources.set(path, source)
    const count = fileBlocks.map(clean).filter(hasLetters).flatMap(splitLong).length
    if (!files.has(path)) files.set(path, { start, count })
    start += count
  }
  const all = finishParagraphs(blocks)
  const drop = frontMatterDrops(all)
  const paragraphs = all.filter((_, index) => !drop.has(index))
  let toc = []
  try {
    const items = [...manifest.values()]
    const nav = items.find((item) => /\bnav\b/u.test(item['@_properties'] ?? ''))
    const ncx = manifest.get(pkg?.spine?.['@_toc']) ?? items.find((item) => item['@_media-type'] === 'application/x-dtbncx+xml')
    const navPath = nav && hrefPath(base, nav['@_href']), ncxPath = ncx && hrefPath(base, ncx['@_href'])
    const navSource = navPath && decode(zip.read(navPath)), ncxSource = !navSource && ncxPath && decode(zip.read(ncxPath))
    const entries = navSource ? navEntries(navSource, navPath) : ncxSource ? ncxEntries(ncxSource, ncxPath) : []
    toc = epubToc({ entries, files, paragraphs: all, drop, read: (path) => sources.get(path) })
  } catch { /* A table of contents that cannot be read is left out; the book imports as before. */ }
  const cover = epubCoverImage(pkg, manifest, base, zip)
  return { title: textOf(list(metadata.title)[0]), author: list(metadata.creator).map(textOf).filter(Boolean).join(', '), paragraphs,
    ...(toc.length ? { toc } : {}), ...(cover ? { coverImage: cover } : {}) }
}

/** The cover image an EPUB names (EPUB 3 `properties="cover-image"`, or EPUB 2 `<meta name="cover" content="id">`), as bytes. */
function epubCoverImage(pkg, manifest, base, zip) {
  try {
    const items = [...manifest.values()]
    const metaId = list(pkg?.metadata?.meta).find((meta) => meta?.['@_name'] === 'cover')?.['@_content']
    const item = items.find((candidate) => /\bcover-image\b/u.test(candidate['@_properties'] ?? '')) ?? (metaId ? manifest.get(metaId) : undefined)
    if (!item || !/^image\/(?:jpeg|png|gif|webp)$/iu.test(item['@_media-type'] ?? '')) return undefined
    const bytes = zip.read(hrefPath(base, item['@_href']))
    return bytes?.length ? Buffer.from(bytes) : undefined
  } catch { return undefined }
}

// ---- PDF (text layer only) ---------------------------------------------------------------

/** Lines from one page's text items, top to bottom, with their baseline and height. */
function pageLines(items) {
  const lines = []
  let current
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    const y = item.transform?.[5] ?? 0, height = Math.abs(item.transform?.[3] ?? item.height ?? 0) || item.height || 10
    if (current && Math.abs(current.y - y) > height * 0.5 && current.text.trim()) { lines.push(current); current = undefined }
    current ??= { y, height, text: '' }
    current.text += item.str
    current.height = Math.max(current.height, height)
    if (item.hasEOL) { if (current.text.trim()) lines.push(current); current = undefined }
  }
  if (current?.text.trim()) lines.push(current)
  return lines.map((line) => ({ ...line, text: clean(line.text) })).filter((line) => line.text)
}
// A line that is only a number is a page number: kept in the page text (it maps printed to PDF pages), not in paragraphs.
const isFolio = (text) => /^[\divxlc]+$/iu.test(text)

const quantile = (values, at) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length * at)] ?? 0 }
// A hyphen at a line end is dropped only when it was a line break (rules in lineHyphens.mjs).
const joinLine = joinPrintedLines

export async function parsePdf(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, useSystemFonts: false, disableFontFace: true })
  let pdf
  try { pdf = await task.promise } catch (error) {
    if (error?.name === 'PasswordException') throw new UploadedBookError('这个 PDF 有密码保护，无法导入。')
    throw new UploadedBookError('这个 PDF 文件已损坏或无法读取。')
  }
  try {
    const info = (await pdf.getMetadata().catch(() => undefined))?.info ?? {}
    const pages = [], pageTexts = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent({ includeMarkedContent: false })
      page.cleanup()
      const lines = pageLines(content.items)
      pageTexts.push({ page: number, text: lines.map((line) => line.text).join('\n') })
      pages.push(lines.filter((line) => !isFolio(line.text)))
    }
    // The book's usual line spacing, over all pages (a short page has too few lines to tell);
    // the lower quartile, since paragraph gaps are the wider ones.
    const gaps = pages.flatMap((lines) => lines.slice(1).map((line, index) => Math.abs(lines[index].y - line.y)).filter((gap) => gap > 0))
    const spacing = quantile(gaps, 0.25) || quantile(pages.flat().map((line) => line.height), 0.5) * 1.2
    const blocks = []
    let paragraph = ''
    for (const lines of pages) {
      lines.forEach((line, index) => {
        const gap = index > 0 ? Math.abs(lines[index - 1].y - line.y) : 0
        // A wider gap than the usual line spacing starts a paragraph; a new page goes on with
        // the same paragraph unless the last one ended a sentence.
        if (index > 0 && gap > spacing * 1.45 && paragraph) { blocks.push(paragraph); paragraph = '' }
        if (index === 0 && paragraph && /[.!?…»:]$/u.test(paragraph)) { blocks.push(paragraph); paragraph = '' }
        paragraph = joinLine(paragraph, line.text)
      })
    }
    if (paragraph) blocks.push(paragraph)
    const paragraphs = finishParagraphs(blocks)
    const letters = paragraphs.join('').match(/\p{L}/gu)?.length ?? 0
    // Too few letters for its pages: a scanned PDF (images only), read later by OCR if the caller can.
    const scanned = letters < Math.max(40, pdf.numPages * 20)
    return { title: clean(info.Title), author: clean(info.Author), paragraphs: scanned ? [] : paragraphs, pages: scanned ? [] : pageTexts, pageCount: pdf.numPages, scanned }
  } finally { await task.destroy().catch(() => undefined) }
}

// ---- Import and storage ------------------------------------------------------------------

export function bookFormat(fileName, bytes) {
  const extension = /\.([a-z0-9]+)$/iu.exec(String(fileName ?? ''))?.[1]?.toLowerCase()
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 5)).toString('latin1')
  if (extension === 'epub') return 'epub'
  if (extension === 'pdf') return 'pdf'
  if (extension === 'txt') return 'txt'
  if (head.startsWith('%PDF')) return 'pdf'
  if (head.startsWith('PK')) return 'epub'
  throw new UploadedBookError('只支持 EPUB、TXT 和 PDF 文件。', 415)
}

const PAUSED = '正在导出备份或从备份恢复，书库暂时不能改动，请稍候。'
const SCANNED = '这个 PDF 读不到文字，可能是扫描版（只有图片）。目前只能导入带文字层的 PDF。'
const titleFromName = (fileName) => clean(String(fileName ?? '').replace(/^.*[\\/]/u, '').replace(/\.[a-z0-9]+$/iu, '').replace(/[_]+/gu, ' ')) || '未命名的书'

/** Parse bytes into paragraphs (and, for a PDF with `withPages`, page texts). A scanned PDF is refused unless `allowScanned`. */
export async function parseBook(bytes, fileName, { allowScanned = false, withPages = false } = {}) {
  if (bytes.byteLength > MAX_BOOK_BYTES) throw new UploadedBookError('文件超过 50 MB，暂时无法导入。', 413)
  if (bytes.byteLength === 0) throw new UploadedBookError('这个文件是空的。')
  const format = bookFormat(fileName, bytes)
  if (format === 'pdf') {
    const parsed = await parsePdf(bytes)
    if (parsed.scanned && !allowScanned) throw new UploadedBookError(SCANNED)
    return { format, title: parsed.title || titleFromName(fileName), author: parsed.author ?? '', paragraphs: parsed.paragraphs,
      ...(allowScanned || withPages ? { pages: parsed.pages, pageCount: parsed.pageCount, scanned: parsed.scanned } : {}) }
  }
  const parsed = format === 'epub' ? parseEpub(bytes) : parseTxt(bytes)
  if (!parsed.paragraphs.length) throw new UploadedBookError('这个文件里没有读到正文。')
  return { format, title: parsed.title || titleFromName(fileName), author: parsed.author ?? '', paragraphs: parsed.paragraphs,
    ...(parsed.toc ? { toc: parsed.toc } : {}), ...(parsed.coverImage ? { coverImage: parsed.coverImage } : {}) }
}

export const BOOK_KINDS = Object.freeze(['literature', 'magazine', 'textbook'])
export const BOOK_KIND_NAMES = Object.freeze({ literature: '文学', magazine: '杂志', textbook: '教材' })
/** Scanned PDFs are read on this Mac page by page; more pages than this are refused at import. */
export const OCR_MAX_PAGES = 300
const OCR_BATCH = 10

export function validateBookKind(kind, format) {
  if (!BOOK_KINDS.includes(kind)) throw new UploadedBookError('书库类型只能是文学、杂志或教材。', 400)
  if (kind !== 'literature' && format !== 'pdf') throw new UploadedBookError('杂志和教材只接受 PDF 文件。', 422)
  return kind
}

/** Files written before 书库 have no kind or text source: they are literature read from a text layer. */
export const withDefaults = (record) => ({ ...record, kind: record.kind ?? 'literature', textSource: record.textSource ?? 'text' })
/** The text the AI organisation was made from; a processed result for other text is not used. */
export const bookSourceHash = (record) => createHash('sha256').update(JSON.stringify([record.paragraphs, record.pages ?? []])).digest('hex')

/** Paths of everything kept for one book; deleting the book removes all of them. */
export function bookPaths(directory, id) {
  return {
    record: join(directory, `${id}.json`), processed: join(directory, `${id}.processed.json`), status: join(directory, `${id}.status.json`),
    cache: join(directory, 'cache', id), ocr: join(directory, 'ocr', id),
  }
}

/** Under a unique temporary name, refusing a link anywhere on the way (the books folder of an old trial profile). */
const writeAtomic = (_directory, path, value) => writeFileAtomic(path, JSON.stringify(value), { mode: 0o600 })
/** 最近删除 inside the books folder; never listed, read for practice, or backed up. */
export const TRASH = '.trash'
const TRASH_NOTE = 'deleted.json'
async function moveIfThere(from, to) {
  try { await rename(from, to) } catch (error) { if (error.code !== 'ENOENT') throw error }
}
const readJson = async (path) => {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}

/** Joins OCR or page lines into paragraphs: a line ending a sentence before a capital, dash or quote starts a new one. */
export function linesToParagraphs(lines) {
  const paragraphs = []
  let paragraph = ''
  for (const raw of lines) {
    const line = clean(raw)
    if (!line) { if (paragraph) paragraphs.push(paragraph); paragraph = ''; continue }
    if (paragraph && /[.!?…»"]$/u.test(paragraph) && /^[\p{Lu}«—–"-]/u.test(line)) { paragraphs.push(paragraph); paragraph = '' }
    paragraph = joinLine(paragraph, line)
  }
  if (paragraph) paragraphs.push(paragraph)
  return paragraphs
}
export { clean as cleanBookText, joinLine }

async function renderPagePng(page, file) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: 1800 / base.width })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  await page.render({ canvas, viewport }).promise
  await writeFile(file, canvas.toBuffer('image/png'))
}

/**
 * Read a scanned PDF on this Mac: each page is rendered to a PNG in `workDir`, read by the Vision
 * helper (ParcoursOCR, as for scanned Cahiers issues) and its lines kept in `workDir/pages/<n>.json`,
 * so a restarted job goes on where it stopped. Nothing leaves the Mac. Returns each page's lines.
 */
export async function ocrPdfPages(bytes, { workDir, run, render = renderPagePng, signal, onProgress = async () => {} }) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, useSystemFonts: false })
  const pdf = await task.promise
  try {
    const total = pdf.numPages, pagesDir = join(workDir, 'pages')
    await ensureDirectory(pagesDir)
    const results = []
    for (let number = 1; number <= total; number++) results[number - 1] = (await readJson(join(pagesDir, `${number}.json`)).catch(() => undefined))?.lines
    const pending = results.flatMap((lines, index) => (lines ? [] : [index + 1]))
    let done = total - pending.length, failed = 0
    await onProgress(done, total)
    for (let offset = 0; offset < pending.length; offset += OCR_BATCH) {
      signal?.throwIfAborted()
      const files = []
      for (const number of pending.slice(offset, offset + OCR_BATCH)) {
        const page = await pdf.getPage(number)
        const file = join(workDir, `page-${String(number).padStart(4, '0')}.png`)
        try { await render(page, file) } finally { page.cleanup() }
        files.push({ number, file })
      }
      signal?.throwIfAborted()
      // A batch normally takes seconds; if it fails, read its pages one by one so one page cannot sink the book.
      // The signal goes to the helper too: a stopped job (delete, restore) ends its process at once.
      let read = await run(files.map((entry) => entry.file), { signal }).catch(() => undefined)
      signal?.throwIfAborted()
      if (!read) {
        read = []
        for (const { file } of files) read.push(...await run([file], { signal }).catch(() => []))
        signal?.throwIfAborted()
      }
      const byFile = new Map(read.map((result) => [result.file, result.lines ?? []]))
      for (const { number, file } of files) {
        await rm(file, { force: true })
        // A page the helper could not read is not saved, so a retry reads it again.
        if (!byFile.has(file)) { failed++; continue }
        results[number - 1] = byFile.get(file)
        await writeFileAtomic(join(pagesDir, `${number}.json`), JSON.stringify({ lines: results[number - 1] }), { mode: 0o600 })
        done++
      }
      signal?.throwIfAborted()
      await onProgress(done, total)
    }
    if (failed) throw new UploadedBookError(`本机文字识别有 ${failed} 页没有读出来，可以在书库里重试。`)
    return results.map((lines) => lines ?? [])
  } finally { await task.destroy().catch(() => undefined) }
}

/**
 * Vision lines worth keeping in an imported book. Wider than 电影手册's readableOcrLines (which drops
 * every line under 0.5 confidence or with a tall box, to skip words inside photographs): a plain book
 * page has few photographs, and a title or a line's first words can come back with low confidence.
 * Dropped here are only specks: a line with no letter or digit of 1–3 characters (« . », « — », « ~ »),
 * or a line under 0.3 confidence and under 4 characters whose letters do not form a word of 2+ letters
 * (« l », « ' i »). A tall box (vertical credits along an image) is dropped only if also under 0.5.
 */
export function libraryOcrLines(lines) {
  return lines.filter((line) => {
    const text = String(line.text ?? '').replace(/\s+/gu, '')
    if (!text) return false
    const confidence = line.confidence ?? 1
    if (!/[\p{L}\p{N}]/u.test(text) && text.length <= 3) return false
    if (confidence < 0.3 && text.length < 4 && !/\p{L}{2,}/u.test(text)) return false
    const tall = line.w > 0 && line.h / (line.w / text.length) > 3.5
    return !(tall && confidence < 0.5)
  })
}

/** Page text from Vision lines, in the same reading order as scanned Cahiers pages, keeping the margins (titles) too. */
export async function ocrPageText(lines) {
  const { ocrPlainText } = await import('./cahiersIndex.mjs')
  return ocrPlainText(libraryOcrLines(lines), { margins: false }).split('\n').map(clean).filter(Boolean).join('\n')
}

/** How long a restore waits for stopped background jobs to end (they write nothing more after the stop). */
const PAUSE_JOB_WAIT = 10_000
const PAUSE_WRITE_WAIT = 30_000


/**
 * The learner's 书库. `ocr`: false to refuse scanned PDFs, or `{ helper, run, render }` (defaults: the
 * ParcoursOCR helper next to the app). `settings` reads 设置 (the AI service); `generation` is passed to
 * draftingConnection (tests inject `{ provider }`).
 */
/**
 * `editoGuard` (editoGuard.mjs, index.mjs passes it): an Édito file is refused at import and at AI 整理. Without one
 * (tests that do not test it) nothing is checked. `aiModels` (aiChat.mjs createAiModels): checks a model picked for
 * one AI 整理 run against the service's list.
 */
/**
 * `covers` (libraryCovers.mjs createLibraryCovers, index.mjs passes it): after an import, the EPUB's cover image or
 * the PDF's first page goes into 书库's cover cache (the original file is not kept). Without it (tests that do not
 * test covers) nothing is made, so no test writes a cache.
 */
export function createUploadedBooks({ directory = uploadedBooksDirectory(), now = () => new Date(), ocr = {}, settings, generation = {}, editoGuard, aiModels, covers } = {}) {
  const paths = (id) => bookPaths(directory, id)
  const coverJobs = new Map()
  /** Made in the background after an import; a failure only means 书库 shows a drawn cover. */
  function makeCover(id, fingerprint, format, bytes, image) {
    if (!covers || coverJobs.has(id) || (format === 'epub' && !image) || format === 'txt') return
    const job = (async () => {
      const { renderFirstPage, toCoverJpeg } = await import('./libraryCovers.mjs')
      const jpeg = await toCoverJpeg(format === 'pdf' ? await renderFirstPage({ bytes }) : image)
      await covers.put(id, fingerprint, jpeg)
    })().catch(() => undefined).finally(() => coverJobs.delete(id))
    coverJobs.set(id, job)
  }
  const ocrJobs = new Map(), processing = new Map()
  // Books being moved to or back from 最近删除: no OCR is started for them until the move is over.
  const moving = new Set()
  // Imports, edits, deletes and restores under way (a restore from backup waits for them: pause below).
  const writes = new Set()
  // A count, not a flag: an export and a restore may both hold 书库 paused; each resume() lifts its own.
  let pauses = 0
  const track = (promise) => {
    writes.add(promise)
    void promise.then(() => writes.delete(promise), () => writes.delete(promise))
    return promise
  }
  /** Every change to 书库 goes through here: refused while a restore from backup is swapping the folder. */
  function changing(task) {
    if (pauses > 0) return Promise.reject(new UploadedBookError(PAUSED, 409))
    return track(Promise.resolve().then(task))
  }
  async function readRecord(id) {
    if (!BOOK_ID.test(String(id))) throw new UploadedBookError('没有找到这本书。', 404)
    try { return withDefaults(JSON.parse(await readFile(paths(id).record, 'utf8'))) } catch (error) {
      if (error.code === 'ENOENT') throw new UploadedBookError('没有找到这本书。', 404)
      throw new UploadedBookError('这本书的文件读不出来。', 500)
    }
  }
  const writeRecord = (record) => writeAtomic(directory, paths(record.id).record, record)
  /**
   * One read-change-write of a book's record at a time, always from what is on disk: the background
   * OCR (progress, then the text), an edit of the title, author or kind, and AI 整理's corrected title
   * each change only their own fields, so none of them writes back a stale copy over another's.
   * `change(current)` returns the next record (or the same one: nothing is written).
   */
  const recordLock = (id, task) => serialized(`uploaded-book\0${paths(id).record}`, task)
  const updateRecord = (id, change) => recordLock(id, async () => {
    const current = await readRecord(id)
    const next = await change(current)
    if (next && next !== current) { await writeRecord(next); return next }
    return current
  })
  /**
   * `.trash` (or `.trash/<id>`) inside the books folder, refused if it is a link: deleting and
   * purging only ever rename or remove inside the books folder itself.
   */
  async function trashFolder(id, { create = false } = {}) {
    const trash = join(directory, TRASH)
    await refuseLinks(directory)
    let info = await lstat(trash).catch(() => undefined)
    if (!info && create) { await mkdir(trash, { recursive: true, mode: 0o700 }); info = await lstat(trash) }
    if (!info) return undefined
    if (!info.isDirectory() || info.isSymbolicLink()) throw new UploadedBookError('「最近删除」文件夹不对，没有改动。', 500)
    return id === undefined ? trash : join(trash, id)
  }
  async function deletedFolder(id) {
    if (!BOOK_ID.test(String(id))) throw new UploadedBookError('最近删除里没有这本书。', 404)
    const folder = await trashFolder(id)
    const info = folder && await lstat(folder).catch(() => undefined)
    if (!info?.isDirectory() || info.isSymbolicLink()) throw new UploadedBookError('最近删除里没有这本书。', 404)
    return folder
  }

  async function processingState(record) {
    if (processing.has(record.id)) return { status: 'processing' }
    const processed = await readJson(paths(record.id).processed).catch(() => undefined)
    if (processed) {
      const current = processed.kind === record.kind && processed.sourceHash === bookSourceHash(record)
      return { status: current ? 'processed' : 'stale', processed,
        ...(current ? {} : { message: '类型或正文变了，需要重新整理。' }) }
    }
    const failed = await readJson(paths(record.id).status).catch(() => undefined)
    if (failed?.state === 'failed') return { status: 'failed', error: failed.error, failedAt: failed.failedAt, ...(failed.batches ? { batches: failed.batches } : {}) }
    return { status: 'unprocessed' }
  }

  async function summary(record) {
    const { paragraphs, pages, source: _source, toc: _toc, ...rest } = record
    const state = await processingState(record)
    const done = state.status === 'processed' ? state.processed : undefined
    const result = done?.result ?? {}
    return {
      ...rest, paragraphCount: paragraphs.length, pageCount: record.pageCount ?? (pages?.length || undefined),
      processing: { status: state.status, ...(state.error ? { error: state.error, failedAt: state.failedAt } : {}), ...(state.batches ? { batches: state.batches } : {}), ...(state.message ? { message: state.message } : {}),
        ...(done ? { processedAt: done.processedAt, service: done.service, model: done.model } : {}) },
      ...(result.level ? { level: result.level } : {}),
      ...(done && record.kind === 'literature' ? { chapterCount: result.chapters.length } : {}),
      ...(done && record.kind === 'magazine' ? { articleCount: result.articles.length } : {}),
      ...(done && record.kind === 'textbook' ? { sectionCount: result.sections.length } : {}),
    }
  }

  const ocrAvailable = async () => ocr !== false && Boolean(ocr.run || ocr.helper || (await import('./cahiersIndex.mjs')).ocrHelperPath())
  async function defaultRun(files, { signal } = {}) {
    const { ocrHelperPath, runOcr } = await import('./cahiersIndex.mjs')
    const helper = ocr.helper ?? ocrHelperPath()
    if (!helper) throw new UploadedBookError('没有找到本机文字识别组件。', 503)
    return runOcr(helper, files, { timeout: 3 * 60_000, signal })
  }

  async function moveToTrash(id, book) {
    const target = await trashFolder(id, { create: true })
    await rm(target, { recursive: true, force: true })
    await mkdir(target)
    const { record, processed, status, cache, ocr: ocrDir } = paths(id)
    await writeAtomic(target, join(target, TRASH_NOTE), { id, title: book.title, author: book.author, kind: book.kind, format: book.format, deletedAt: now().toISOString() })
    for (const [from, name] of [[processed, 'processed.json'], [status, 'status.json'], [ocrDir, 'ocr']]) await moveIfThere(from, join(target, name))
    await rm(cache, { recursive: true, force: true })
    // The record last: until it moves, the book is still on the shelf. If it cannot move, the rest goes back.
    try { await rename(record, join(target, 'book.json')) } catch {
      for (const [name, to] of [['processed.json', processed], ['status.json', status], ['ocr', ocrDir]]) await moveIfThere(join(target, name), to).catch(() => undefined)
      await rm(target, { recursive: true, force: true })
      throw new UploadedBookError('没有删除，请重试。', 500)
    }
    return { deleted: true, id }
  }
  /**
   * Back from 最近删除 as one step: the record is claimed first without replacing anything (a hard link
   * fails if the same book was imported meanwhile), then its AI result, failure state and scan follow.
   * If any of that fails, what moved goes back into the trash folder: nothing is left half-restored.
   */
  async function moveFromTrash(id, folder) {
    const { record, processed, status, ocr: ocrDir } = paths(id)
    const conflict = () => new UploadedBookError('书库里已经有这本书了。可以在「最近删除」里彻底删除这一份。', 409)
    if (existsSync(record)) throw conflict()
    try { await link(join(folder, 'book.json'), record) } catch (error) {
      if (error.code === 'EEXIST') throw conflict()
      throw new UploadedBookError('没有放回书库，请重试。', 500)
    }
    const moved = []
    try {
      if (existsSync(join(folder, 'ocr'))) await ensureDirectory(join(directory, 'ocr'))
      for (const [name, to] of [['processed.json', processed], ['status.json', status], ['ocr', ocrDir]]) {
        if (!existsSync(join(folder, name))) continue
        await rename(join(folder, name), to)
        moved.push([name, to])
      }
    } catch {
      for (const [name, to] of moved.reverse()) await moveIfThere(to, join(folder, name)).catch(() => undefined)
      await rm(record, { force: true }).catch(() => undefined)
      throw new UploadedBookError('没有放回书库，请重试。', 500)
    }
    await rm(folder, { recursive: true, force: true })
  }
  function startOcr(id) {
    if (ocrJobs.has(id)) return ocrJobs.get(id).promise
    // While a restore swaps the books folder nothing is started; the next read of the shelf goes on with it.
    // Nor while this book is being deleted or put back: its scan folder is on the move.
    if (pauses > 0 || moving.has(id)) return Promise.resolve()
    const controller = new AbortController(), { signal } = controller
    const promise = (async () => {
      let state = (await readRecord(id)).ocr
      // Only the OCR fields are written, onto the record as it is on disk now (updateRecord): an edit
      // made meanwhile stays, and a stopped job (delete, restore) writes nothing more.
      const save = async (next) => {
        if (signal.aborted) return
        state = next
        await updateRecord(id, (current) => signal.aborted ? current : { ...current, ocr: next })
      }
      await save({ ...state, status: 'running', error: undefined })
      try {
        const bytes = await readFile(join(paths(id).ocr, 'source.pdf'))
        const lines = await ocrPdfPages(bytes, { workDir: paths(id).ocr, run: ocr.run ?? defaultRun, render: ocr.render, signal,
          onProgress: (done, total) => save({ status: 'running', done, total }) })
        const pages = []
        for (const [index, pageLines] of lines.entries()) pages.push({ page: index + 1, text: await ocrPageText(pageLines) })
        const paragraphs = finishParagraphs(linesToParagraphs(pages.flatMap((page) => [...page.text.split('\n'), ''])))
        if (!paragraphs.length) throw new UploadedBookError('本机文字识别没有读到文字。')
        if (signal.aborted) return
        let written = false
        await updateRecord(id, (current) => {
          if (signal.aborted) return current
          written = true
          return { ...current, paragraphs, pages, ocr: { status: 'done', done: pages.length, total: pages.length } }
        })
        // The scan goes only once its text is on disk.
        if (written) await rm(paths(id).ocr, { recursive: true, force: true })
      } catch (error) {
        if (signal.aborted) return
        const message = error instanceof UploadedBookError ? error.message : '本机文字识别失败，可以在书库里重试。'
        await save({ ...state, status: 'failed', error: message }).catch(() => undefined)
      }
    })().catch(() => undefined).finally(() => ocrJobs.delete(id))
    ocrJobs.set(id, { controller, promise })
    return promise
  }

  const store = {
    directory,
    paths,
    readRecord,
    writeRecord,
    updateRecord,
    processing,
    /** Refuses (409) while a restore from backup has 书库 paused; AI 整理 checks it before it starts. */
    assertWritable() { if (pauses > 0) throw new UploadedBookError(PAUSED, 409) },
    /**
     * For an export or a restore from backup (index.mjs's quiesceWrites): stop the background OCR and AI 整理 (stopped jobs write
     * nothing; OCR goes on later from the pages it saved), wait for imports, edits and deletes under way,
     * and refuse new ones until the returned `resume()` is called.
     */
    async pause({ writeWait = PAUSE_WRITE_WAIT, jobWait = PAUSE_JOB_WAIT } = {}) {
      pauses++
      let lifted = false
      const resume = () => { if (!lifted) { lifted = true; pauses-- } }
      try {
        const jobs = [...ocrJobs.values(), ...processing.values()]
        for (const job of jobs) job.controller.abort()
        // Asked to stop, a job is waited for, but not forever: one that does not exit in time could still be
        // writing to 书库, so the pause is lifted again and the export or restore does not happen.
        if (!await settlesWithin(jobs.map((job) => Promise.resolve(job.promise).catch(() => undefined)), jobWait)) {
          throw new UploadedBookError('书库的识别或整理没有及时停下，这次没有暂停书库。请稍后再试。', 409)
        }
        // Imports, edits and deletes under way are waited for, but not forever either.
        if (!await settlesWithin([...writes].map((write) => write.catch(() => undefined)), writeWait)) {
          throw new UploadedBookError('书库还有导入、修改或删除没有结束，这次没有暂停书库。请稍后再试。', 409)
        }
      } catch (error) { resume(); throw error }
      return resume
    },
    settings,
    generation,
    editoGuard,
    aiModels,
    now,
    async importBook(bytes, fileName, { kind } = {}) {
      if (bytes.byteLength > MAX_BOOK_BYTES) throw new UploadedBookError('文件超过 50 MB，暂时无法导入。', 413)
      if (bytes.byteLength === 0) throw new UploadedBookError('这个文件是空的。')
      // Édito files stay out of 书库 (by name or by identical bytes): Édito has its own pages.
      if (editoGuard) {
        try { await editoGuard.checkFile(fileName, bytes) } catch (error) {
          if (error?.code === 'edito') throw new UploadedBookError(error.message, 400)
          throw error
        }
      }
      // Kept so that AI 整理 can check the file again (editoGuard.checkBook); not shown in the shelf.
      const source = { fileName: String(fileName ?? '').replace(/^.*[\\/]/u, '').slice(0, 300), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength }
      const format = bookFormat(fileName, bytes)
      kind = validateBookKind(kind ?? 'literature', format)
      const canOcr = format === 'pdf' && await ocrAvailable()
      const parsed = await parseBook(bytes, fileName, { allowScanned: canOcr, withPages: true })
      if (parsed.scanned) {
        if (parsed.pageCount > OCR_MAX_PAGES) throw new UploadedBookError(`这个扫描版 PDF 有 ${parsed.pageCount} 页，超过本机文字识别的上限 ${OCR_MAX_PAGES} 页。可以先拆成较小的 PDF 再导入。`, 413)
        const id = `book-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`
        if (existsSync(paths(id).record)) { if (!covers?.has(id)) makeCover(id, source.sha256, format, bytes); return { book: await summary(await readRecord(id)), duplicate: true } }
        const record = { id, kind, title: parsed.title, author: parsed.author, format, importedAt: now().toISOString(), textSource: 'ocr', source,
          pageCount: parsed.pageCount, paragraphs: [], pages: [], ocr: { status: 'pending', done: 0, total: parsed.pageCount } }
        try {
          await writeFileAtomic(join(paths(id).ocr, 'source.pdf'), bytes, { mode: 0o600 })
          await writeRecord(record)
        } catch {
          await rm(paths(id).ocr, { recursive: true, force: true })
          throw new UploadedBookError('这本书没有保存上，请重试。', 500)
        }
        void startOcr(id)
        makeCover(id, source.sha256, format, bytes)
        return { book: await summary(record), duplicate: false }
      }
      if (format === 'pdf' && !parsed.paragraphs.length) throw new UploadedBookError(SCANNED)
      const id = `book-${createHash('sha256').update(parsed.paragraphs.join('\n')).digest('hex').slice(0, 16)}`
      if (existsSync(paths(id).record)) { if (!covers?.has(id)) makeCover(id, source.sha256, format, bytes, parsed.coverImage); return { book: await summary(await readRecord(id)), duplicate: true } }
      // toc: the EPUB's own table of contents (书库目录 shows it until AI 整理 gives chapters).
      const record = { id, kind, title: parsed.title, author: parsed.author, format, importedAt: now().toISOString(), textSource: 'text', source, paragraphs: parsed.paragraphs,
        ...(format === 'pdf' ? { pageCount: parsed.pageCount, pages: parsed.pages } : {}), ...(parsed.toc ? { toc: parsed.toc } : {}) }
      try { await writeRecord(record) } catch { throw new UploadedBookError('这本书没有保存上，请重试。', 500) }
      makeCover(id, source.sha256, format, bytes, parsed.coverImage)
      return { book: await summary(record), duplicate: false }
    },
    async list() {
      let names
      try { names = await readdir(directory) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
      const books = []
      for (const name of names) {
        const id = name.replace(/\.json$/u, '')
        if (name === id || !BOOK_ID.test(id)) continue
        let record
        try { record = await readRecord(id) } catch { continue /* A damaged file is left out of the shelf, not fatal to it. */ }
        // A job cut short by quitting the app goes on the next time the shelf is read.
        if (['pending', 'running'].includes(record.ocr?.status) && !ocrJobs.has(id) && !moving.has(id) && await ocrAvailable()) void startOcr(id)
        books.push(await summary(record))
      }
      return books.sort((a, b) => a.importedAt.localeCompare(b.importedAt))
    },
    /**
     * A short fingerprint of what is in the books folder (names, sizes and change times of the book files
     * and of 最近删除), read from disk each time: the page compares it when the window comes back, so a
     * change made in Finder shows without a restart. Nothing is parsed.
     */
    async signature() {
      let names
      try { names = await readdir(directory) } catch (error) { if (error.code !== 'ENOENT') throw error; names = [] }
      const parts = []
      for (const name of names.sort()) {
        if (!/^book-[a-f0-9]{16}(?:\.processed|\.status)?\.json$/u.test(name)) continue
        const info = await stat(join(directory, name)).catch(() => undefined)
        if (info) parts.push(`${name}:${info.size}:${Math.round(info.mtimeMs)}`)
      }
      const trash = await trashFolder(undefined).catch(() => undefined)
      if (trash) parts.push(`trash:${(await readdir(trash).catch(() => [])).filter((name) => BOOK_ID.test(name)).sort().join(',')}`)
      return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16)
    },
    /** The stored book (paragraphs and, for a PDF, pages) with the list's status fields. */
    async readBook(id) {
      const record = await readRecord(id)
      const { paragraphCount: _count, ...fields } = await summary(record)
      return { ...fields, paragraphs: record.paragraphs, ...(record.pages ? { pages: record.pages } : {}) }
    },
    async update(id, changes) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).some((key) => !['kind', 'title', 'author'].includes(key)) || !Object.keys(changes).length)
        throw new UploadedBookError('只能修改类型、书名和作者。', 400)
      if (processing.has(id)) throw new UploadedBookError('这本书正在整理，整理完再修改。', 409)
      // Changed on the record as it is on disk (updateRecord), so the text a background OCR has just
      // written is kept: only the fields edited here change.
      let kindChanged = false
      const record = await updateRecord(id, (current) => {
        const next = { ...current }
        if (changes.kind !== undefined) next.kind = validateBookKind(changes.kind, current.format)
        for (const field of ['title', 'author']) {
          if (changes[field] === undefined) continue
          if (typeof changes[field] !== 'string') throw new UploadedBookError('书名和作者需要是文字。', 400)
          const value = clean(changes[field])
          if (value.length > 200 || (field === 'title' && !value)) throw new UploadedBookError(field === 'title' ? '书名不能为空，最多 200 字。' : '作者最多 200 字。', 400)
          if (value !== current[field]) { next[field] = value; next.metadataEdited = true }
        }
        kindChanged = next.kind !== current.kind
        return next
      })
      if (kindChanged) await rm(paths(id).status, { force: true })
      return summary(record)
    },
    async retryOcr(id) {
      if ((await readRecord(id)).ocr?.status !== 'failed') throw new UploadedBookError('这本书不需要重新识别。', 409)
      if (!await ocrAvailable()) throw new UploadedBookError('没有找到本机文字识别组件。', 503)
      // Only the OCR fields, on the record as it is on disk now: a title edited meanwhile stays.
      const record = await updateRecord(id, (current) => {
        if (current.ocr?.status !== 'failed') throw new UploadedBookError('这本书不需要重新识别。', 409)
        return { ...current, ocr: { ...current.ocr, status: 'pending', error: undefined } }
      })
      void startOcr(id)
      return summary(record)
    },
    /**
     * Move the book to 最近删除 (`.trash/<id>/`, inside the books folder): its record, AI result, failure
     * state and an unfinished scan go there by rename; the model-answer cache is dropped. Learning records
     * (reads, answers) live in the learn folder and stay. Lists, readers and backups skip `.trash`.
     */
    async remove(id) {
      const book = await readRecord(id)
      // Marked first: a shelf read meanwhile must not start this book's OCR again while its files move.
      moving.add(id)
      try {
        const running = [ocrJobs.get(id), processing.get(id)].filter(Boolean)
        for (const job of running) job.controller.abort()
        if (!await settlesWithin(running.map((job) => Promise.resolve(job.promise).catch(() => undefined)), PAUSE_JOB_WAIT)) {
          throw new UploadedBookError('这本书的识别或整理还没停下来，暂时没有移到最近删除。请稍后再试。', 409)
        }
        // One writer per book (the same lock as updateRecord): no edit lands on a record that is moving.
        return await recordLock(id, () => moveToTrash(id, book))
      } finally { moving.delete(id) }
    },
    /** 最近删除: newest first, `{ id, title, author, kind, format, deletedAt }`. */
    async listDeleted() {
      const trash = await trashFolder(undefined)
      if (!trash) return []
      const books = []
      for (const name of await readdir(trash).catch(() => [])) {
        if (!BOOK_ID.test(name)) continue
        const folder = join(trash, name)
        if (!(await lstat(folder).catch(() => undefined))?.isDirectory()) continue
        const note = await readJson(join(folder, TRASH_NOTE)).catch(() => undefined)
        if (!note || !existsSync(join(folder, 'book.json'))) continue
        books.push({ id: name, title: String(note.title ?? ''), author: String(note.author ?? ''), kind: note.kind ?? 'literature', format: note.format, deletedAt: note.deletedAt })
      }
      return books.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
    },
    /** Put a deleted book back on the shelf as it was (AI result included). 409 if the same book was imported again since. */
    async restoreDeleted(id) {
      const folder = await deletedFolder(id)
      moving.add(id)
      try { await recordLock(id, () => moveFromTrash(id, folder)) } finally { moving.delete(id) }
      const book = await readRecord(id)
      if (['pending', 'running'].includes(book.ocr?.status) && await ocrAvailable()) void startOcr(id)
      return summary(book)
    },
    /** 彻底删除: only the book's own folder inside `.trash` goes; nothing is followed out of it. */
    async purgeDeleted(id) {
      await rm(await deletedFolder(id), { recursive: true, force: true })
      return { purged: true, id }
    },
    /** Resolves once the book's OCR job (if any) is over; for tests and shutdown. */
    ocrSettled: (id) => ocrJobs.get(id)?.promise ?? Promise.resolve(),
    /** Resolves once the cover made after importing this book (if any) is written or given up; for tests. */
    coverSettled: (id) => coverJobs.get(id) ?? Promise.resolve(),
    summary,
    processingState,
  }
  // Changes wait for nothing else, but a restore from backup waits for them (pause) and refuses new ones.
  for (const name of ['importBook', 'update', 'retryOcr', 'remove', 'restoreDeleted', 'purgeDeleted']) {
    const run = store[name]
    store[name] = (...args) => changing(() => run.apply(store, args))
  }
  return store
}

async function readBody(request, limit, message = '文件超过 50 MB，暂时无法导入。') {
  const declared = Number(request.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) throw new UploadedBookError(message, 413)
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new UploadedBookError(message, 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const jsonRequest = (request) => /^application\/json(?:\s*;|$)/iu.test(String(request.headers['content-type'] ?? '').trim())

function send(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(payload))
}

/**
 * Routes under /api/library/books (see docs/library.md):
 * POST / (raw bytes, X-Parcours-File-Name, ?kind=), GET /, GET|PATCH|DELETE /:id, POST /:id/ocr,
 * GET /:id/process (what would be sent), POST /:id/process (ndjson), GET /:id/processed.
 * 最近删除: GET /trash, POST /trash/:id/restore, DELETE /trash/:id. GET /state: the folder's fingerprint.
 * Reading an organised book for 书库's readers: GET /:id/literature, /:id/articles, /:id/textbook, /:id/pages?pages=
 * (readOrganised below). The imported-literature list and one magazine article are served by importedReading.mjs.
 *
 * Only the learner's own clicks may import, re-read or send a book to an AI: the import needs the
 * X-Parcours-File-Name header and the two POSTs a JSON Content-Type. A plain form on another web page
 * can send neither, and a cross-site fetch that does is preflighted, which this service never allows.
 */
export function createUploadedBookRoutes(store = createUploadedBooks()) {
  return async (request, url, response) => {
    if (url.pathname !== '/api/library/books' && !url.pathname.startsWith('/api/library/books/')) return false
    try {
      if (url.pathname === '/api/library/books' && request.method === 'POST') {
        if (!String(request.headers['x-parcours-file-name'] ?? '').trim()) throw new UploadedBookError('导入请求缺少文件名，请在书库里选择文件导入。', 400)
        let fileName = ''
        try { fileName = decodeURIComponent(String(request.headers['x-parcours-file-name'] ?? '')) } catch { /* Fall back to sniffing the bytes. */ }
        const kind = url.searchParams.get('kind') ?? undefined
        const result = await store.importBook(await readBody(request, MAX_BOOK_BYTES), fileName, { kind })
        const status = result.duplicate ? 200 : result.book.ocr && result.book.ocr.status !== 'done' ? 202 : 201
        send(response, status, result); return true
      }
      if (url.pathname === '/api/library/books' && request.method === 'GET') { send(response, 200, { books: await store.list() }); return true }
      if (url.pathname === '/api/library/books/state' && request.method === 'GET') { send(response, 200, { signature: await store.signature() }); return true }
      // 最近删除: GET /trash, POST /trash/:id/restore (JSON, like the other starts), DELETE /trash/:id (彻底删除).
      if (url.pathname === '/api/library/books/trash' || url.pathname.startsWith('/api/library/books/trash/')) {
        const [, trashId, trashAction, trashExtra] = url.pathname.slice('/api/library/books/'.length).split('/')
        if (trashExtra !== undefined) { send(response, 404, { error: '这个接口不存在。' }); return true }
        if (trashId === undefined && request.method === 'GET') { send(response, 200, { books: await store.listDeleted() }); return true }
        if (trashId && trashAction === 'restore' && request.method === 'POST') {
          if (!jsonRequest(request)) throw new UploadedBookError('请求格式不对：这个操作只能在书库里点按钮发起。', 415)
          send(response, 200, { book: await store.restoreDeleted(trashId) }); return true
        }
        if (trashId && trashAction === undefined && request.method === 'DELETE') { send(response, 200, await store.purgeDeleted(trashId)); return true }
        send(response, 405, { error: '这个操作不支持。' }); return true
      }
      const [id, action, extra] = url.pathname.slice('/api/library/books/'.length).split('/')
      if (!id || extra !== undefined) { send(response, 404, { error: '这个接口不存在。' }); return true }
      if (action === undefined) {
        if (request.method === 'GET') { send(response, 200, await store.readBook(id)); return true }
        if (request.method === 'PATCH') {
          let changes
          try { changes = JSON.parse((await readBody(request, 16 * 1024, '请求太大。')).toString('utf8') || '{}') } catch (error) {
            if (error instanceof UploadedBookError) throw error
            throw new UploadedBookError('请求格式不对。', 400)
          }
          send(response, 200, { book: await store.update(id, changes) }); return true
        }
        if (request.method === 'DELETE') { send(response, 200, await store.remove(id)); return true }
      }
      if (['ocr', 'process'].includes(action) && request.method === 'POST' && !jsonRequest(request))
        throw new UploadedBookError('请求格式不对：这个操作只能在书库里点按钮发起。', 415)
      if (action === 'ocr' && request.method === 'POST') { send(response, 202, { book: await store.retryOcr(id) }); return true }
      if (ORGANISED_READS.includes(action) && request.method === 'GET') { await readOrganised(store, id, action, url, response); return true }
      if (action === 'process' || action === 'processed') {
        const processing = await import('./libraryProcessing.mjs')
        if (action === 'processed' && request.method === 'GET') { send(response, 200, await processing.readProcessed(store, id)); return true }
        if (action === 'process' && request.method === 'GET') {
          // ?service=&model=: what a run with that model would send (AI 侧栏); nothing is saved.
          const override = await processing.processOverride(store, { service: url.searchParams.get('service') ?? undefined, model: url.searchParams.get('model') ?? undefined })
          send(response, 200, await processing.processPreview(store, id, override)); return true
        }
        if (action === 'process' && request.method === 'POST') { store.assertWritable?.(); await processing.processRoute(store, id, request, response); return true }
      }
      send(response, 405, { error: '这个操作不支持。' }); return true
    } catch (error) {
      if (response.destroyed || response.writableEnded) return true
      // Messages are written here for the learner; anything else (a path, a parser's words) stays out.
      if (error instanceof UploadedBookError) send(response, error.statusCode, { error: error.message })
      else send(response, 500, { error: url.pathname === '/api/library/books' && request.method === 'POST' ? '这本书没有导入成功。' : '书库操作没有完成，请重试。' })
      return true
    }
  }
}

const ORGANISED_READS = ['literature', 'articles', 'textbook', 'pages']
/**
 * GET reads of an organised book (libraryProcessing.mjs readers), for 书库's readers:
 *   /:id/literature           readImportedLiterature (kept paragraphs and chapters; the numbers questions are checked against)
 *   /:id/articles             { book: BookSummary, articles: listImportedMagazineArticles({ bookId }) }
 *   /:id/textbook             readImportedTextbook without the page texts
 *   /:id/pages?pages=3,4      readImportedTextbookPages (1–4 consecutive pages)
 * A book that is missing, deleted, of another kind or not (or no longer) organised: 404 { error, code }.
 */
async function readOrganised(store, id, action, url, response) {
  const reading = await import('./libraryProcessing.mjs')
  const options = { directory: store.directory }
  try {
    if (action === 'literature') send(response, 200, await reading.readImportedLiterature(id, options))
    else if (action === 'articles') {
      const articles = await reading.listImportedMagazineArticles({ ...options, bookId: id })
      send(response, 200, { book: await store.summary(await store.readRecord(id)), articles })
    } else if (action === 'textbook') {
      const { pages: _pages, ...textbook } = await reading.readImportedTextbook(id, options)
      send(response, 200, textbook)
    } else {
      const pages = String(url.searchParams.get('pages') ?? '').split(',').filter(Boolean).map(Number)
      send(response, 200, await reading.readImportedTextbookPages(id, pages, options))
    }
  } catch (error) {
    if (!(error instanceof reading.LibraryUnavailableError)) throw error
    // A textbook not organised yet still opens, page by page, from its imported pages (no sections, no questions).
    const raw = error.code === 'not-processed' && ['textbook', 'pages'].includes(action) ? await unorganisedTextbook(store, id) : undefined
    if (!raw) { send(response, 404, { error: error.message, code: error.code }); return }
    if (action === 'textbook') { const { pages: _pages, ...outline } = raw; send(response, 200, outline); return }
    const pages = String(url.searchParams.get('pages') ?? '').split(',').filter(Boolean).map(Number)
    if (pages.length < 1 || pages.length > 4 || !pages.every((page, index) => Number.isInteger(page) && page >= 1 && page <= raw.pageCount && (index === 0 || page === pages[index - 1] + 1)))
      throw new UploadedBookError(`教材页码需要是 1–${raw.pageCount} 之间连续的 1–4 页。`, 400)
    send(response, 200, { title: raw.title, accuracy: raw.textSource === 'ocr' ? 'ocr' : 'original', section: '', organised: false,
      pages: pages.map((page) => { const text = raw.pages[page - 1].text; return { page, text, wordCount: text.split(/\s+/u).filter((word) => /\p{L}/u.test(word)).length } }) })
  }
}

/**
 * An imported textbook that has not been organised (or was organised before its kind or text changed):
 * the shape of readImportedTextbook with no sections, level or practice pages, and `organised: false`.
 * Undefined for anything else, or while its pages are still being read on this Mac.
 */
async function unorganisedTextbook(store, id) {
  let record
  try { record = await store.readRecord(id) } catch { return undefined }
  if (record.kind !== 'textbook' || !record.pages?.length || ['pending', 'running', 'failed'].includes(record.ocr?.status)) return undefined
  return { id: record.id, kind: 'textbook', title: record.title, author: record.author, level: '', levelReasonZh: '', textSource: record.textSource,
    pageCount: record.pages.length, sections: [], exercisePages: [], listeningPages: [], organised: false, pages: record.pages }
}
