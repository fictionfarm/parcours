import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { textbookApi } from './api'
import { BookContext, type BookContextValue } from './context'
import { TextbookReader } from './Reader'
import { BookLayout } from './BookLayout'
import { BookContents } from './Textbooks'
import { ShelfPage } from '../pages/ShelfPage'
import { RecordsContext } from '../learn/recordsContext'
import type { Textbook } from './types'
import { emptyRecords } from '@/learn/mainlineFixture'

const sourceRef = { kind: 'textbook' as const, id: 'latelier-b1', label: "L'atelier B1" }
const book: Textbook = {
  id: sourceRef.id, title: 'Publisher long interactive digital edition', sourceRef, format: 'epub', pageCount: 2,
  pages: [22, 23].map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, page } })),
  units: [{ unit: '1', title: 'Atelier', startPage: 22, endPage: 23, sections: [{ title: 'La fabrique', startPage: 22, endPage: 22 }] }],
  sections: [{ title: 'Sommaire', startPage: 23, endPage: 23 }],
  media: [{ id: 'unknown', kind: 'audio', file: 'unknown.wav', piste: 42, page: null, unit: null, locations: [{ page: null, bbox: { x: 10, y: 20, width: 50, height: 50 } }] }],
}
function context(value = book): BookContextValue {
  return { book: value, play: vi.fn(), image: vi.fn(), text: vi.fn().mockResolvedValue({ lines: [], paragraphs: [] }), view: vi.fn().mockResolvedValue(undefined) }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn().mockReturnValue(null), setItem: vi.fn() })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(816)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('is-zoomed') ? 801 : 816 })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('is-zoomed') ? 485 : 500 })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('uses the source short name on the shelf', async () => {
  vi.spyOn(textbookApi, 'list').mockResolvedValue([book])
  vi.spyOn(textbookApi, 'progress').mockResolvedValue({})
  render(<MemoryRouter><ShelfPage kind="textbooks" /></MemoryRouter>)
  // The strip for the one being read and the chosen cover's side both open it.
  expect((await screen.findAllByRole('link', { name: /L'atelier B1/ }))[0]).toHaveAttribute('href', '/library/textbooks/latelier-b1')
  expect(screen.getByRole('button', { name: /L'atelier B1/ })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText(book.title)).not.toBeInTheDocument()
})
it('uses the short title, formats section ranges, and keeps unplaced media in the contents', () => {
  render(<MemoryRouter><BookContext.Provider value={context()}><RecordsContext.Provider value={{ recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}><BookContents /></RecordsContext.Provider></BookContext.Provider></MemoryRouter>)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(sourceRef.label)
  expect(screen.getByRole('region', { name: '单元内容' })).toHaveTextContent('p.22–23')
  expect(screen.getByRole('link', { name: /La fabrique/ })).toHaveTextContent('La fabrique · p.22')
  expect(screen.getByRole('link', { name: /La fabrique/ })).not.toHaveTextContent('p.22–22')
  // Every unit is in the index at once; it scrolls instead of paging.
  expect(screen.queryByRole('button', { name: '下一页' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sommaire' }))
  expect(screen.getByRole('link', { name: /Sommaire/ })).not.toHaveTextContent('p.23–23')
  fireEvent.click(screen.getByRole('button', { name: '未标页码和单元的媒体' }))
  expect(screen.getByRole('button', { name: '播放 Piste 42' })).toBeInTheDocument()
})
it.each(['latelier-b1', 'latelier-b2'])('zooms the HTML reader with its text/hotspot canvas and restores by button or Escape (%s)', async (id) => {
  vi.stubGlobal('innerWidth', 1040)
  const value = context({ ...book, id, sourceRef: { ...sourceRef, id, label: id === 'latelier-b1' ? "L'atelier B1" : "L'atelier+ B2" } })
  render(<MemoryRouter initialEntries={[`/library/textbooks/${id}/22`]}><BookContext.Provider value={value}>
    <Routes><Route path="/library/textbooks/:id/:page" element={<TextbookReader />} /></Routes>
  </BookContext.Provider></MemoryRouter>)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(value.book.sourceRef.label)
  expect(screen.queryByRole('button', { name: '播放 Piste 42' })).not.toBeInTheDocument()
  const region = screen.getByRole('region', { name: '教材页面 p.22' })
  const canvas = region.querySelector('.textbook3-canvas') as HTMLElement
  const initial = canvas.style.transform
  expect(initial).toBe('scale(0.595)')
  fireEvent.click(screen.getByRole('button', { name: '放大' }))
  fireEvent(window, new Event('resize'))
  expect(canvas.style.transform).toBe('scale(1.19)')
  expect(region).toHaveStyle({ width: '714px', height: '952px' })
  expect(screen.getByLabelText('教材翻页区')).toHaveClass('is-zoomed')
  expect(within(region).getByTitle(`${value.book.sourceRef.label} p.22 原版页面`)).toHaveAttribute('sandbox', 'allow-same-origin')
  fireEvent.click(screen.getByRole('button', { name: '还原' }))
  expect(canvas.style.transform).toBe(initial)
  fireEvent.click(screen.getByRole('button', { name: '放大' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(canvas.style.transform).toBe(initial)
  expect(screen.getByLabelText('教材翻页区')).not.toHaveClass('is-zoomed')
  expect(screen.getByRole('button', { name: '放大' })).toHaveAttribute('aria-pressed', 'false')
  // Wait for the asynchronous page text loads before tearing down the context.
  await vi.waitFor(() => expect(value.text).toHaveBeenCalled())
})

it.each(['contents', 'reader'])('keeps the progress failure below the %s heading and retries', async (page) => {
  vi.spyOn(textbookApi, 'book').mockResolvedValue(book)
  vi.spyOn(textbookApi, 'progress').mockRejectedValueOnce(new Error('authored failure')).mockResolvedValue({})
  vi.spyOn(textbookApi, 'text').mockResolvedValue({ lines: [], paragraphs: [] })
  vi.spyOn(textbookApi, 'view').mockResolvedValue({ saved: true })
  render(<MemoryRouter initialEntries={[`/library/textbooks/${book.id}${page === 'reader' ? '/22' : ''}`]}>
    <RecordsContext.Provider value={{ records: emptyRecords(), recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}>
      <Routes><Route path="/library/textbooks/:id" element={<BookLayout />}><Route index element={<BookContents />} /><Route path=":page" element={<TextbookReader />} /></Route></Routes>
    </RecordsContext.Provider>
  </MemoryRouter>)
  const alert = await screen.findByRole('alert'), heading = screen.getByRole('heading', { level: 1 })
  expect(alert).toHaveTextContent('阅读进度读取失败。')
  expect(alert.parentElement).toBe(heading.closest('.page3'))
  expect(heading.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(within(alert).getByRole('button', { name: '重试读取进度' }))
  await vi.waitFor(() => expect(screen.queryByText('阅读进度读取失败。')).toBeNull())
})
