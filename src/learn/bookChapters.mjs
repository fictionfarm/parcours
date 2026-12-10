import placement from '../../content/mainline/book-chapters.json' with { type: 'json' }
import { BOOK_ORDER, LEVELS, levelOf } from './unitSteps.mjs'
import { suspiciousText } from './ocrSuspect.mjs'

/** Main-line order of « latelier-b1:4 »: book first, then unit number. */
export function unitOrder(ref) {
  const [book, unit] = String(ref).split(':')
  const index = BOOK_ORDER.indexOf(book)
  return index < 0 ? -1 : index * 1000 + Number(unit)
}

/** The lowest CECR level of a publisher range (« A2-B1 », « intermédiaire »), or undefined. */
export function floorLevel(bookLevel, fallback) {
  const level = /\b(A1|A2|B1|B2|C1)\b/u.exec(String(bookLevel ?? ''))?.[1]
  return level ?? (LEVELS.includes(fallback) ? fallback : undefined)
}

/**
 * Units and level of one exercise-book item. A chapter (or page) whose grammar is first taught in unit T never
 * reaches a unit before T, whatever the toc says; the item keeps T's level instead of borrowing the unit's.
 */
export function bookItemPlacement(bookId, item, tocUnits = [], table = placement) {
  const book = table.books?.[bookId] ?? {}
  const chapter = book.chapters?.[String(item.chapter?.number ?? item.chapter)] ?? {}
  const page = chapter.pages?.[String(item.page)] ?? {}
  const taught = page.taught ?? chapter.taught
  const units = [...new Set([...(page.units ?? chapter.units ?? tocUnits), ...(page.units ? [] : chapter.add ?? [])])]
  const level = taught ? levelOf(taught.split(':')[0]) : floorLevel(item.bookLevel, book.floor)
  return { level, taught, units: taught ? units.filter((unit) => unitOrder(unit) >= unitOrder(taught)) : units }
}

/** Text a learner sees for a book item: prompt, instruction, worked examples and context rows. */
export const bookItemTexts = (item) => [item.prompt, item.instruction, ...(item.examples ?? []), ...(item.context ?? [])].filter((text) => typeof text === 'string')

/** Placed, level-tagged items of one unit; items with suspected OCR damage are held back. */
export function bookUnitItems(bookId, items, chapterOf, unit, { table = placement, tocSha256, lexicon } = {}) {
  // Placement was written against one reviewed toc; a different toc keeps its own units.
  if (tocSha256 !== undefined && table.books?.[bookId]?.tocSha256 !== tocSha256) table = { books: {} }
  return items.flatMap((item) => {
    const where = bookItemPlacement(bookId, item, chapterOf(item)?.units ?? [], table)
    if (!where.units.includes(unit) || !where.level) return []
    if (bookItemTexts(item).some((text) => suspiciousText(text, lexicon))) return []
    return [{ ...item, level: where.level }]
  })
}
