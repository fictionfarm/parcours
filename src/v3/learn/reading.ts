import daudet from '../../../content/literature/daudet-chevre.json'
import champs from '../../../content/literature/maupassant-aux-champs.json'
import parure from '../../../content/literature/maupassant-parure.json'
import verne from '../../../content/literature/verne-ecueil.json'
import { wordCount } from './fluency'
import { localDate } from './schedule'
import { QUANTITIES } from './quantities'
import type { MainlineLevel } from '@/learn/mainline.mjs'
import type { ReadingRecord } from './types'
import { fetchJson } from '../api'

export interface LiteratureText {
  id: string; ladder: number; level: string; author: string; title: string; paragraphs: string[]
  /** Imported by the learner (书架 › 文学 › 添加书籍); never in the main line's plan. */
  uploaded?: boolean
}
export const LITERATURE: LiteratureText[] = [daudet, champs, parure, verne].sort((a, b) => a.ladder - b.ladder)
/** One wording for lookups everywhere: raw counts, so a single lookup in 2534 words never reads as 0. */
export const lookupLabel = (lookups: number, words: number) => `查词 ${lookups} 次 / ${words} 词`
export function literatureStats(doc: LiteratureText) {
  const words = doc.paragraphs.reduce((sum, paragraph) => sum + wordCount(paragraph), 0)
  const segmenter = new Intl.Segmenter('fr', { granularity: 'sentence' })
  // ICU otherwise treats the dot in French honorifics (notably M. Seguin) as a sentence ending.
  const sentences = doc.paragraphs.reduce((sum, paragraph) => sum + [...segmenter.segment(paragraph.replace(/\b(M|Mme|Mlle|MM|Dr|Pr)\.(?=\s+\p{L})/gu, '$1'))].filter(({ segment }) => wordCount(segment) > 0).length, 0)
  return { words, averageSentence: sentences ? words / sentences : 0 }
}

export function readingProgress(doc: LiteratureText, records: ReadingRecord[]) {
  return paragraphsRead(doc.id, doc.paragraphs.length, records)
}
/** The furthest paragraph read, for a text known only by its id and length (an imported book on the shelf). */
export function paragraphsRead(docId: string, count: number, records: ReadingRecord[]) {
  return Math.min(count, records.filter((r) => r.docId === docId).reduce((last, r) => Math.max(last, r.to), 0))
}
export const progressLabel = (doc: LiteratureText, records: ReadingRecord[]) => countProgressLabel(doc.id, doc.paragraphs.length, records)
/** The same label for a text known by its id and length (an imported book). */
export function countProgressLabel(docId: string, count: number, records: ReadingRecord[]) {
  const read = paragraphsRead(docId, count, records)
  if (read === 0) return `还没开始 · 共 ${count} 段`
  return read >= count ? '读完了' : `读到第 ${read} 段 / 共 ${count} 段`
}

export interface ReadingSection { doc: LiteratureText; from: number; to: number; words: number }

/** Keep whole paragraphs, stopping at the end of this work even if under target. */
export function nextReadingSection(records: ReadingRecord[], level: MainlineLevel, texts = LITERATURE): ReadingSection | undefined {
  for (const doc of [...texts].sort((a, b) => a.ladder - b.ladder)) {
    const start = readingProgress(doc, records)
    if (start >= doc.paragraphs.length) continue
    let words = 0
    let to = start
    while (to < doc.paragraphs.length && to - start < QUANTITIES[level].paragraphs) words += wordCount(doc.paragraphs[to++])
    return { doc, from: start + 1, to, words }
  }
}

export const sectionUrl = (section: ReadingSection) => `/library/literature/${section.doc.id}?source=today`
export function readingTotals(records: ReadingRecord[]) {
  return records.reduce((sum, r) => ({ paragraphs: sum.paragraphs + r.to - r.from + 1, words: sum.words + r.words, lookups: sum.lookups + r.lookups }), { paragraphs: 0, words: 0, lookups: 0 })
}
export function dailyReading(records: ReadingRecord[], now = new Date()) {
  return Array.from({ length: 14 }, (_, index) => {
    const day = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - index))
    const totals = readingTotals(records.filter((r) => localDate(r.at) === day))
    return { day, ...totals, perHundred: totals.words ? totals.lookups * 100 / totals.words : 0 }
  }).filter((day) => day.paragraphs > 0)
}

/* 书库 imports (server/importedReading.mjs): only organised books, and only their summaries; the reader loads the
   text itself. Paragraph numbers are those of the organised text (the same as material-question ranges). */
export interface ImportedReadingText {
  id: string; title: string; author: string; level: string; textSource: 'text' | 'ocr'; processedAt: string; paragraphCount: number; format?: 'epub' | 'txt' | 'pdf'
  chapters: { title: string; from: number; to: number }[]
}
export interface ImportedMagazineDaily {
  date: string; link: string
  issue: { id: string; title: string; number: string; documentId: string; textSource: 'text' | 'ocr' }
  article: { id: string; issueId: string; title: string; section?: string; author: string; level: string; pages: number[]; wordCount: number; readMinutes: number; paragraphs: string[] }
}
export const importedReadingApi = {
  /** Every 书库 book's id and title, any kind or state. */
  library: (signal?: AbortSignal) => fetchJson<{ books: LibraryBookTitle[] }>('/api/library/books', { signal }).then((result) => result.books.map(({ id, title }) => ({ id, title }))),
  literature: (signal?: AbortSignal) => fetchJson<{ books: ImportedReadingText[] }>('/api/library/imported/literature', { signal }).then((result) => result.books),
  /** The day's imported magazine article; `preview` (a cover on 今天) does not count as opening it for 阶梯任务. */
  magazineDaily: (date: string, preview = false) => fetchJson<ImportedMagazineDaily>(`/api/library/imported/magazines/daily?date=${encodeURIComponent(date)}${preview ? '&preview=1' : ''}`),
  /** Opening an imported article this way records it as read for 阶梯任务 (like /api/library/cahiers/article). */
  magazineArticle: (id: string, signal?: AbortSignal) => fetchJson<ImportedMagazineDaily>(`/api/library/imported/magazines/article?id=${encodeURIComponent(id)}`, { signal }),
}

/** The next unread section of an imported book: whole paragraphs, as many as the level's daily quantity. */
export function importedReadingSection(text: ImportedReadingText, records: ReadingRecord[], level: MainlineLevel) {
  const read = paragraphsRead(text.id, text.paragraphCount, records)
  if (read >= text.paragraphCount) return undefined
  return { from: read + 1, to: Math.min(text.paragraphCount, read + QUANTITIES[level].paragraphs) }
}

/** Every book in 书库, of any kind and state (GET /api/library/books), for titles only. */
export interface LibraryBookTitle { id: string; title: string }
/**
 * A title for a reading record. An imported book counts as deleted only when the full 书库 list was read and
 * does not hold it; an unorganised book keeps its own title. Without that list the title is the neutral « 导入的书 ».
 */
export function readingTitle(docId: string, imported: Pick<ImportedReadingText, 'id' | 'title'>[] = [], library?: LibraryBookTitle[]) {
  const known = LITERATURE.find((doc) => doc.id === docId)?.title ?? imported.find((doc) => doc.id === docId)?.title ?? library?.find((doc) => doc.id === docId)?.title
  if (known !== undefined) return known
  if (!/^book-[0-9a-f]{16}/u.test(docId)) return docId
  return library ? '已删除的书' : '导入的书'
}

/** 我的 › 阅读: organised imports with their progress, then other imported books read (unorganised ones under
    their own title, deleted ones as « 已删除的书 »), each with the furthest paragraph read. */
export function importedReadingRows(records: ReadingRecord[], imported: ImportedReadingText[] = [], library?: LibraryBookTitle[]) {
  const rows = imported.filter((doc) => !LITERATURE.some((bundled) => bundled.id === doc.id))
    .map((doc) => ({ id: doc.id, title: doc.title, label: countProgressLabel(doc.id, doc.paragraphCount, records), removed: false }))
  const others = [...new Set(records.map((r) => r.docId))].filter((id) => /^book-[0-9a-f]{16}$/u.test(id) && !imported.some((doc) => doc.id === id))
  return [...rows, ...others.map((id) => ({ id, title: readingTitle(id, imported, library),
    label: `读到第 ${records.filter((r) => r.docId === id).reduce((last, r) => Math.max(last, r.to), 0)} 段`,
    removed: Boolean(library && !library.some((doc) => doc.id === id)) }))]
}

/** Sent after 书库 changes (import, organisation, kind or title change, deletion, OCR done), so lists read from it refresh. */
export const LIBRARY_CHANGED = 'parcours:library-changed'
export function notifyLibraryChanged() {
  try { window.dispatchEvent(new Event(LIBRARY_CHANGED)) } catch { /* No window (tests on the service side). */ }
}
