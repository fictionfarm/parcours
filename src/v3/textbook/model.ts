import type { Box, Medium, Section, Textbook, TextbookPage, Unit } from './types'

export const pageUrl = (id: string, page: string | number) => `/library/textbooks/${encodeURIComponent(id)}/${encodeURIComponent(String(page))}`
export const assetUrl = (id: string, kind: 'pages' | 'text' | 'media', file: string) => `/api/textbooks/${encodeURIComponent(id)}/${kind}/${encodeURIComponent(file)}`
export const mediaLabel = (medium: Medium) => medium.piste != null ? `${medium.kind === 'video' ? '视频' : 'Piste'} ${medium.piste}` : medium.title ?? (medium.kind === 'video' ? '视频' : '音频')
export const unitFor = (book: Textbook, page: TextbookPage): Unit | undefined => page.page == null ? undefined : book.units.find((u) => page.page! >= u.startPage && page.page! <= u.endPage)
export const pagesIn = (pages: TextbookPage[], section: Section) => pages.filter((p) => p.page != null && p.page >= section.startPage && p.page <= section.endPage)
export const printedPage = (pages: TextbookPage[], input: string) => /^\d+$/u.test(input.trim()) ? pages.find((p) => p.page === Number(input.trim())) : undefined
export const pageRange = ({ startPage, endPage }: Section) => startPage === endPage ? `p.${startPage}` : `p.${startPage}–${endPage}`

/** Pair by printed parity, never by array offset (covers/unnumbered pages exist). */
export function spreads(pages: TextbookPage[], double: boolean): TextbookPage[][] {
  const result: TextbookPage[][] = []
  for (const page of pages) {
    const left = result.at(-1)
    if (double && page.page != null && page.page % 2 === 1 && left?.length === 1 && left[0].page === page.page - 1) left.push(page)
    else result.push([page])
  }
  return result
}
export function visiblePages(pages: TextbookPage[], key: string, double: boolean) {
  return spreads(pages, double).find((group) => group.some((p) => p.key === key)) ?? []
}
export function turnPage(pages: TextbookPage[], key: string, double: boolean, direction: -1 | 1) {
  const groups = spreads(pages, double), index = groups.findIndex((group) => group.some((p) => p.key === key))
  return groups[index + direction]?.[0]
}
export function unitBoundary(book: Textbook, page: TextbookPage, end: boolean) {
  const unit = unitFor(book, page), pages = unit ? pagesIn(book.pages, unit) : book.pages
  return end ? pages.at(-1) : pages[0]
}
export function fitPages(pages: Pick<TextbookPage, 'width' | 'height'>[], width: number, height: number, gap = 16) {
  if (!pages.length || width <= 0 || height <= 0) return 0
  return Math.max(0, Math.min((width - gap * (pages.length - 1)) / pages.reduce((n, p) => n + p.width, 0), height / Math.max(...pages.map((p) => p.height))))
}
export function lineStyle(box: Box, measuredWidth: number) {
  return { left: box.x, top: box.y, fontSize: box.height, height: box.height, transform: `scaleX(${measuredWidth > 0 ? box.width / measuredWidth : 1})` }
}
export function unpagedMedia(book: Textbook, unit?: string) {
  return book.media.filter((m) => !m.locations.some((l) => l.page != null) && m.page == null && (unit === undefined ? m.unit == null : m.unit === unit))
}
export function sideMedia(book: Textbook, pages: TextbookPage[]) {
  const numbers = new Set(pages.flatMap((p) => p.page == null ? [] : [p.page]))
  const units = new Set(pages.map((p) => unitFor(book, p)?.unit).filter((u) => u !== undefined))
  const onPage = book.media.filter((m) => m.locations.some((l) => l.page != null && numbers.has(l.page)))
  const inUnit = book.media.filter((m) => !m.locations.some((l) => l.page != null) && m.page == null && m.unit != null && units.has(m.unit))
  return [...onPage, ...inUnit]
}

export function isTextInput(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
}
export function playbackKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'target'>): 'toggle' | 'back' | 'forward' | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey || isTextInput(event.target)) return undefined
  if (event.target instanceof Element && event.target.closest('dialog, .selection-translate, .st-trigger')) return undefined
  if (event.shiftKey && event.key === 'ArrowLeft') return 'back'
  if (event.shiftKey && event.key === 'ArrowRight') return 'forward'
  if (event.key === ' ' && !event.shiftKey && !(event.target instanceof Element && event.target.closest('button, a, video'))) return 'toggle'
  return undefined
}
export const seekTime = (time: number, seconds: number, duration: number) => Math.max(0, Math.min(Number.isFinite(duration) ? duration : 0, time + seconds))
export const clockTime = (seconds: number) => `${Math.floor((Number.isFinite(seconds) ? seconds : 0) / 60)}:${String(Math.floor((Number.isFinite(seconds) ? seconds : 0) % 60)).padStart(2, '0')}`
