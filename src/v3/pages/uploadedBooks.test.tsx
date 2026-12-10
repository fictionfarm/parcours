import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords, ReadingInput } from '../learn/types'
import { uploadedBooksApi, type ImportedLiterature, type ImportedLiteratureSummary, type UploadedBook } from '../learn/uploadedBooks'
import { ApiError } from '../api'
import { ShelfPage } from './ShelfPage'
import { LiteratureReaderPage } from './LiteratureReader'
import type * as FreeReading from '../learn/freeReading'
import type { MaterialInput } from '../materials/types'

// The practice panel itself has its own tests; here only what the reader hands it.
vi.mock('../materials/MaterialPractice', () => ({ MaterialPractice: ({ input }: { input: MaterialInput }) => <section aria-label="出题练习">{JSON.stringify(input)}</section> }))

// Whole paragraphs count as read only after two seconds in view; here every paragraph shown is read at once.
vi.mock('../learn/freeReading', async (original) => ({
  ...await original<typeof FreeReading>(),
  observeFreeReading: (_root: HTMLElement, article: HTMLElement, onRead: (number: number) => void) => {
    for (const paragraph of article.querySelectorAll<HTMLElement>('[data-reading-number]')) onRead(Number(paragraph.dataset.readingNumber))
    return () => undefined
  },
}))

const ID = 'book-0123456789abcdef'
const paragraphs = Array.from({ length: 450 }, (_, index) => `Paragraphe ${index + 1} : Claire marche dans la ville.`)
const book: UploadedBook = { id: ID, title: 'Une journée de Claire', author: '', format: 'txt', importedAt: '2026-11-25T10:00:00.000Z', paragraphs }
const processedSummary: ImportedLiteratureSummary = { id: ID, title: book.title, author: '', level: 'A2', textSource: 'text', processedAt: '2026-11-26T09:00:00.000Z', paragraphCount: paragraphs.length, chapters: [{ title: 'Chapitre un', from: 1, to: 300 }, { title: 'Chapitre deux', from: 301, to: 450 }] }
const organised: ImportedLiterature = { id: ID, kind: 'literature', uploaded: true, level: 'A2', levelReasonZh: '短句。', title: book.title, author: '', format: 'txt', textSource: 'text',
  processedAt: processedSummary.processedAt, paragraphs, chapters: [{ title: 'Chapitre un', from: 1, to: 300 }, { title: 'Chapitre deux', from: 301, to: 450 }] }
const notOrganised = () => new ApiError('这本文学还没有用 AI 整理（或整理后改了类型），整理后才能用。', 404)
const baseRecords: LearnRecords = { directory: '/tmp/uploaded-test', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }
const context = (changes: Partial<RecordsState> = {}): RecordsState => ({
  records: baseRecords, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn().mockResolvedValue(undefined), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn(), ...changes,
})
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.scrollTo = vi.fn()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('书架 › 文学: imported books', () => {
  it('lists only organised imported literature, with its level, and has no import button (that is in 书库)', async () => {
    const list = vi.spyOn(uploadedBooksApi, 'literatureList').mockResolvedValue([processedSummary])
    const all = vi.spyOn(uploadedBooksApi, 'list')
    render(<MemoryRouter><RecordsContext.Provider value={context()}><ShelfPage kind="literature" /></RecordsContext.Provider></MemoryRouter>)
    const shelf = within(screen.getByRole('list', { name: '全部文学' }))
    const added = await shelf.findByRole('button', { name: /Une journée de Claire/ })
    expect(added).toHaveTextContent('自己导入 · A2')
    // Four bundled texts and the import, each a cover; choosing one shows it on the right with the link that opens it.
    expect(shelf.getAllByRole('button')).toHaveLength(5)
    await userEvent.setup().click(added)
    expect(within(screen.getByRole('complementary')).getByRole('link', { name: /Une journée de Claire/ })).toHaveAttribute('href', `/library/literature/${ID}`)
    expect(list).toHaveBeenCalledOnce()
    expect(all).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /^(添加书籍|导入)/u })).not.toBeInTheDocument()
  })
  it('counts reading progress for an imported book like a bundled text', async () => {
    vi.spyOn(uploadedBooksApi, 'literatureList').mockResolvedValue([processedSummary])
    const records: LearnRecords = { ...baseRecords, reading: [{ kind: 'free', source: 'literature', docId: ID, from: 1, to: 250, words: 1500, seconds: 600, lookups: 0, sessionId: 'r-free-1', at: '2026-11-25T11:00:00.000Z' }] }
    render(<MemoryRouter><RecordsContext.Provider value={context({ records })}><ShelfPage kind="literature" /></RecordsContext.Provider></MemoryRouter>)
    const lead = await within(screen.getByRole('region', { name: '正在读' })).findByRole('link', { name: /继续读/ })
    expect(screen.getByRole('region', { name: '正在读' })).toHaveTextContent('自己导入 · 第 250 段 / 450')
    expect(lead).toHaveAttribute('href', `/library/literature/${ID}?paragraph=249`)
  })
})

describe('reading an imported book', () => {
  const open = (url: string, changes: Partial<RecordsState> = {}) => render(<MemoryRouter initialEntries={[url]}>
    <RecordsContext.Provider value={context(changes)}>
      <Routes><Route path="/library/literature/:id" element={<LiteratureReaderPage />} /><Route path="/library/literature" element={<h1>文学</h1>} /></Routes>
    </RecordsContext.Provider>
  </MemoryRouter>)

  it('opens a long book a page at a time where you left off, and records the paragraphs read there', async () => {
    vi.spyOn(uploadedBooksApi, 'literature').mockRejectedValue(notOrganised())
    const get = vi.spyOn(uploadedBooksApi, 'get').mockResolvedValue(book)
    const recordReading = vi.fn<(record: ReadingInput) => Promise<void>>().mockResolvedValue(undefined)
    const user = userEvent.setup()
    const view = open(`/library/literature/${ID}?paragraph=249`, { recordReading })
    expect(await screen.findByRole('heading', { name: book.title })).toBeVisible()
    expect(get).toHaveBeenCalledWith(ID, expect.any(AbortSignal))
    expect(screen.getByText(/自己导入 · 450 段 · \d+ 词/u)).toBeVisible()
    // Paragraphs 201–400 of 450: page 2 of 3, not all at once.
    expect(document.querySelectorAll('[data-reading-number]')).toHaveLength(200)
    // The reader moves focus to the paragraph in an effect after the page is laid out.
    await vi.waitFor(() => expect(document.querySelector('[data-reading-number="250"]')).toHaveFocus())
    expect(screen.getByRole('status', { name: '第 2 页，共 3 页' })).toHaveTextContent('2 / 3')
    // The gutter shows each paragraph's own number (CSS attr(data-number)): page 2 starts at 201, not 1.
    const numbers = [...document.querySelectorAll<HTMLButtonElement>('.explanation3 > button[data-number]')]
    expect(numbers[0]).toBe(screen.getByRole('button', { name: '讲解第 201 段' }))
    expect(numbers[0]).toHaveAttribute('data-number', '201')
    expect(numbers.at(-1)).toHaveAttribute('data-number', '400')
    // No duplicate of the sidebar's 文学, and no question practice for a book the service has no copy of.
    expect(screen.queryByRole('link', { name: '文学' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '出题练习' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '下一页' }))
    expect(document.querySelectorAll('[data-reading-number]')).toHaveLength(50)
    await vi.waitFor(() => expect(document.querySelector('[data-reading-number="401"]')).toHaveFocus())
    // Turning the page saved what was read on the one before.
    expect(recordReading).toHaveBeenCalledWith(expect.objectContaining({ kind: 'free', source: 'literature', docId: ID, from: 201, to: 400 }))
    view.unmount()
    await vi.waitFor(() => expect(recordReading).toHaveBeenLastCalledWith(expect.objectContaining({ docId: ID, from: 401, to: 450 })))
  })
  it('explains a book that cannot be opened and offers the way back to 书库', async () => {
    vi.spyOn(uploadedBooksApi, 'literature').mockRejectedValue(notOrganised())
    vi.spyOn(uploadedBooksApi, 'get').mockRejectedValue(new ApiError('没有找到这本书。', 404))
    open(`/library/literature/${ID}`)
    expect(await screen.findByRole('alert')).toHaveTextContent('没有找到这本书。')
    expect(screen.getByRole('link', { name: '回到书库' })).toHaveAttribute('href', '/library/books')
  })
  it('reads an organised book in its kept paragraphs, by chapter, and opens question practice like a bundled text', async () => {
    const literature = vi.spyOn(uploadedBooksApi, 'literature').mockResolvedValue(organised)
    const get = vi.spyOn(uploadedBooksApi, 'get')
    const user = userEvent.setup()
    open(`/library/literature/${ID}`)
    expect(await screen.findByRole('heading', { name: book.title })).toBeVisible()
    expect(literature).toHaveBeenCalledWith(ID, expect.any(AbortSignal))
    expect(get).not.toHaveBeenCalled()
    expect(screen.getByText(/自己导入 · A2 · \d+ 词/u)).toBeVisible()
    const chapters = screen.getByRole('combobox', { name: '章节' })
    expect(within(chapters).getAllByRole('option').map((option) => option.textContent)).toEqual(['Chapitre un', 'Chapitre deux'])
    await user.selectOptions(chapters, '301')
    // Chapter two starts on page 2 (paragraphs 201–400).
    await vi.waitFor(() => expect(document.querySelector('[data-reading-number="301"]')).toHaveFocus())
    expect(screen.getByRole('status', { name: '第 2 页，共 3 页' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '出题练习' }))
    const input = JSON.parse(screen.getByRole('region', { name: '出题练习' }).textContent) as MaterialInput
    expect(input).toMatchObject({ kind: 'literature', id: ID })
    expect(input.range!.to - input.range!.from + 1).toBeLessThanOrEqual(5)
  })
  it('keeps the chapter chosen when several chapters share the page shown, and can go back to the first', async () => {
    const short = paragraphs.slice(0, 30)
    vi.spyOn(uploadedBooksApi, 'literature').mockResolvedValue({ ...organised, paragraphs: short,
      chapters: [{ title: 'Chapitre un', from: 1, to: 10 }, { title: 'Chapitre deux', from: 11, to: 20 }, { title: 'Chapitre trois', from: 21, to: 30 }] })
    const user = userEvent.setup()
    open(`/library/literature/${ID}`)
    const chapters = await screen.findByRole('combobox', { name: '章节' })
    expect(chapters).toHaveValue('1')
    await user.selectOptions(chapters, '21')
    expect(chapters).toHaveValue('21')
    expect(document.querySelector('[data-reading-number="21"]')).toHaveFocus()
    await user.selectOptions(chapters, '1')
    expect(chapters).toHaveValue('1')
    expect(document.querySelector('[data-reading-number="1"]')).toHaveFocus()
  })
  it('keeps question practice closed for a book not organised yet', async () => {
    vi.spyOn(uploadedBooksApi, 'literature').mockRejectedValue(notOrganised())
    vi.spyOn(uploadedBooksApi, 'get').mockResolvedValue({ ...book, paragraphs: paragraphs.slice(0, 10) })
    open(`/library/literature/${ID}`)
    expect(await screen.findByRole('heading', { name: book.title })).toBeVisible()
    expect(screen.getByText(/自己导入 · 10 段/u)).toBeVisible()
    expect(screen.queryByRole('button', { name: '出题练习' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '章节' })).not.toBeInTheDocument()
  })
})
