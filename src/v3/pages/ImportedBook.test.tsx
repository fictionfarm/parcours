import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords } from '../learn/types'
import { uploadedBooksApi, type ImportedArticleReading, type ImportedTextbook, type UploadedBookSummary } from '../learn/uploadedBooks'
import type { MaterialInput } from '../materials/types'
import { ImportedTextbookContentsPage, ImportedTextbookPage, LegacyImportedPageRedirect } from './ImportedBook'
import { ImportedMagazinePage } from './ImportedMagazine'
import { selectionSource } from '../reading/selection'
import { catalogApi, type CatalogDetail } from '../learn/catalog'
import { parentFor } from '../shell/navigation'

// Every text here is made up for the test.
vi.mock('../materials/MaterialPractice', () => ({ MaterialPractice: ({ input }: { input: MaterialInput }) => <section aria-label="出题练习">{JSON.stringify(input)}</section> }))

const MAG = 'book-3333333333333333', TEXT = 'book-4444444444444444'
const base = { author: '', importedAt: '2026-11-26T08:00:00.000Z', textSource: 'text' as const, paragraphCount: 3, format: 'pdf' as const }
const magazine: UploadedBookSummary = { ...base, id: MAG, kind: 'magazine', title: 'Revue inventée', pageCount: 3, articleCount: 2, processing: { status: 'processed' } }
const textbook: ImportedTextbook = { id: TEXT, kind: 'textbook', title: 'Méthode inventée', author: '', level: 'A1', levelReasonZh: '入门。', textSource: 'ocr', pageCount: 9, processedAt: '2026-11-26T09:00:00.000Z',
  sections: [{ title: 'Unité 1', pages: { from: 2, to: 5 } }, { title: 'Unité 2', pages: { from: 6, to: 9 } }], exercisePages: [4], listeningPages: [5, 8] }
const records: LearnRecords = { directory: '/tmp/imported-test', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }
const context: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn().mockResolvedValue(undefined), recordListening: vi.fn(),
  recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }

beforeEach(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); HTMLElement.prototype.scrollTo = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const open = (url: string) => render(<MemoryRouter initialEntries={[url]}><RecordsContext.Provider value={context}><Routes>
  <Route path="/library/textbooks/imported/:id" element={<ImportedTextbookContentsPage />} />
  <Route path="/library/textbooks/imported/:id/pages/:page" element={<ImportedTextbookPage />} />
  <Route path="/library/books/:id/pages/:page" element={<LegacyImportedPageRedirect />} />
  <Route path="/library/magazines/:articleId" element={<ImportedMagazinePage />} />
  <Route path="/library/literature/:id" element={<h1>文学阅读器</h1>} />
</Routes></RecordsContext.Provider></MemoryRouter>)

describe('an imported textbook on 课本', () => {
  it('lists its sections with their pages, exercise and listening pages, each opening at its first page', async () => {
    vi.spyOn(uploadedBooksApi, 'textbook').mockResolvedValue(textbook)
    open(`/library/textbooks/imported/${TEXT}`)
    const sections = await screen.findByRole('list', { name: '各节' })
    const one = within(sections).getByRole('link', { name: /Unité 1/u })
    expect(one).toHaveAttribute('href', `/library/textbooks/imported/${TEXT}/pages/2`)
    expect(one).toHaveTextContent('p. 2–5')
    expect(one).toHaveTextContent('练习 p. 4')
    expect(one).toHaveTextContent('听力 p. 5')
    expect(within(sections).getByRole('link', { name: /Unité 2/u })).toHaveTextContent('听力 p. 8')
    // The way back is the toolbar's pill (shell/navigation.ts); the page does not repeat it.
    expect(screen.queryByRole('link', { name: '回到课本' })).not.toBeInTheDocument()
    expect(parentFor(`/library/textbooks/imported/${TEXT}`)).toEqual({ to: '/library/textbooks', label: '课本' })
  })
  it('sends the old 书库 page address to the new one', async () => {
    vi.spyOn(uploadedBooksApi, 'textbook').mockResolvedValue(textbook)
    vi.spyOn(uploadedBooksApi, 'textbookPages').mockResolvedValue({ title: textbook.title, accuracy: 'ocr', section: 'Unité 2', pages: [{ page: 6, text: 'Ligne inventée.', wordCount: 2 }, { page: 7, text: 'Autre ligne.', wordCount: 2 }] })
    open(`/library/books/${TEXT}/pages/6`)
    expect(await screen.findByRole('region', { name: 'PDF 第 6 页' })).toBeVisible()
    expect(screen.getByRole('link', { name: '目录' })).toHaveAttribute('href', `/library/textbooks/imported/${TEXT}`)
  })
})

describe('reading an imported textbook', () => {
  it('shows two PDF pages, turns by two, and practises on the pages shown, marking recognised text', async () => {
    vi.spyOn(uploadedBooksApi, 'textbook').mockResolvedValue(textbook)
    const pages = vi.spyOn(uploadedBooksApi, 'textbookPages').mockImplementation((_id, wanted) => Promise.resolve({ title: textbook.title, accuracy: 'ocr', section: 'Unité 1',
      pages: wanted.map((page) => ({ page, text: `Ligne une de la page ${page}.\nLigne deux de la page ${page}.`, wordCount: 12 })) }))
    const user = userEvent.setup()
    open(`/library/textbooks/imported/${TEXT}/pages/2`)
    expect(await screen.findByRole('region', { name: 'PDF 第 2 页' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'PDF 第 3 页' })).toHaveTextContent('Ligne deux de la page 3.')
    expect(pages).toHaveBeenCalledWith(TEXT, [2, 3], expect.any(AbortSignal))
    expect(screen.getByText('PDF 第 2–3 页 / 9 · Unité 1')).toBeVisible()
    expect(screen.getByText(/识别文字，待核对/u)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '出题练习' }))
    expect(JSON.parse(screen.getByRole('region', { name: '出题练习' }).textContent)).toEqual({ kind: 'textbook', id: TEXT, pages: [2, 3] })
    await user.click(screen.getByRole('button', { name: '下一页' }))
    expect(await screen.findByRole('region', { name: 'PDF 第 4 页' })).toBeVisible()
    expect(pages).toHaveBeenLastCalledWith(TEXT, [4, 5], expect.any(AbortSignal))
    expect(screen.queryByRole('region', { name: '出题练习' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '目录' })).toHaveAttribute('href', `/library/textbooks/imported/${TEXT}`)
  })
  it('shows the last page alone and stops there', async () => {
    vi.spyOn(uploadedBooksApi, 'textbook').mockResolvedValue({ ...textbook, textSource: 'text' })
    vi.spyOn(uploadedBooksApi, 'textbookPages').mockResolvedValue({ title: textbook.title, accuracy: 'original', section: 'Unité 2', pages: [{ page: 9, text: 'Fin inventée.', wordCount: 2 }] })
    open(`/library/textbooks/imported/${TEXT}/pages/9`)
    expect(await screen.findByRole('region', { name: 'PDF 第 9 页' })).toBeVisible()
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
    expect(screen.queryByText(/识别文字/u)).not.toBeInTheDocument()
    // A word picked on this page keeps the PDF page it came from (查看出处 goes back to it).
    const line = within(screen.getByRole('region', { name: 'PDF 第 9 页' })).getByText('Fin inventée.')
    expect(selectionSource(line, null)).toMatchObject({ kind: 'textbook', id: TEXT, page: 9 })
  })
})

describe('reading an imported magazine article', () => {
  const reading: ImportedArticleReading = {
    issue: { id: MAG, title: 'Revue inventée', number: '', documentId: MAG, textSource: 'ocr' },
    article: { id: `${MAG}-a1`, issueId: MAG, title: 'Le retour des salles', section: 'CINÉMA', author: '', level: 'B2', pages: [2, 3], wordCount: 40, readMinutes: 3,
      spreads: [{ page: 2, text: 'Un premier paragraphe inventé.\n\nUn deuxième paragraphe inventé.', wordCount: 8 }, { page: 3, text: 'Un troisième paragraphe inventé.', wordCount: 4 }] },
    sequence: { index: 1, total: 2 },
  }
  const articles = [
    { id: `${MAG}-a1`, issueId: MAG, issueTitle: magazine.title, title: 'Le retour des salles', author: '', level: 'B2', pages: [2, 3], wordCount: 40, readMinutes: 3, textSource: 'ocr' as const },
    { id: `${MAG}-a2`, issueId: MAG, issueTitle: magazine.title, title: 'Un roman discret', author: '', level: 'B1', pages: [4], wordCount: 40, readMinutes: 3, textSource: 'ocr' as const }]
  beforeEach(() => { vi.spyOn(catalogApi, 'get').mockRejectedValue(new Error('没有这个接口。')) })
  it('names the issue by its 书库 title, keeping the PDF title when that cannot be read', async () => {
    const get = vi.spyOn(catalogApi, 'get').mockResolvedValue({ item: { id: MAG, title: 'Revue inventée · Mai 2026' } } as unknown as CatalogDetail)
    vi.spyOn(uploadedBooksApi, 'article').mockResolvedValue({ ...reading, issue: { ...reading.issue, title: 'REVUE INVENTÉE (pdf)' } })
    vi.spyOn(uploadedBooksApi, 'magazine').mockResolvedValue({ book: magazine, articles })
    const user = userEvent.setup()
    open(`/library/magazines/${MAG}-a1`)
    expect(await screen.findByText('Revue inventée · Mai 2026')).toHaveClass('page5-info')
    expect(screen.queryByText('REVUE INVENTÉE (pdf)')).toBeNull()
    expect(get).toHaveBeenCalledWith(MAG, expect.any(AbortSignal))
    await user.click(screen.getByRole('button', { name: '本期目录' }))
    expect(within(screen.getByRole('navigation', { name: '本期目录' })).getByRole('heading', { name: 'Revue inventée · Mai 2026' })).toBeVisible()
    cleanup()
    get.mockRejectedValue(new Error('服务没有回应。'))
    open(`/library/magazines/${MAG}-a1`)
    expect(await screen.findByText('REVUE INVENTÉE (pdf)')).toHaveClass('page5-info')
  })
  it('opens with the contents shown when entered with ?issue=', async () => {
    vi.spyOn(uploadedBooksApi, 'article').mockResolvedValue(reading)
    vi.spyOn(uploadedBooksApi, 'magazine').mockResolvedValue({ book: magazine, articles })
    open(`/library/magazines/${MAG}-a1?issue=${MAG}`)
    const contents = await screen.findByRole('navigation', { name: '本期目录' })
    expect(await within(contents).findByRole('link', { name: /Un roman discret/u })).toHaveAttribute('href', `/library/magazines/${MAG}-a2`)
    expect(screen.getByRole('button', { name: '本期目录' })).toHaveAttribute('aria-expanded', 'true')
  })
  it('says why the contents could not be read instead of loading forever', async () => {
    vi.spyOn(uploadedBooksApi, 'article').mockResolvedValue(reading)
    vi.spyOn(uploadedBooksApi, 'magazine').mockRejectedValue(new Error('目录接口没有回应。'))
    open(`/library/magazines/${MAG}-a1?issue=${MAG}`)
    const contents = await screen.findByRole('navigation', { name: '本期目录' })
    expect(await within(contents).findByRole('alert')).toHaveTextContent('目录接口没有回应。')
    expect(within(contents).queryByText('正在读取…')).toBeNull()
  })
  it('reads the article page by page with numbered paragraphs, no page images, and practises with kind magazine', async () => {
    vi.spyOn(uploadedBooksApi, 'article').mockResolvedValue(reading)
    vi.spyOn(uploadedBooksApi, 'magazine').mockResolvedValue({ book: magazine, articles: [
      { id: `${MAG}-a1`, issueId: MAG, issueTitle: magazine.title, title: 'Le retour des salles', author: '', level: 'B2', pages: [2, 3], wordCount: 40, readMinutes: 3, textSource: 'ocr' },
      { id: `${MAG}-a2`, issueId: MAG, issueTitle: magazine.title, title: 'Un roman discret', author: '', level: 'B1', pages: [4], wordCount: 40, readMinutes: 3, textSource: 'ocr' }] })
    const user = userEvent.setup()
    open(`/library/magazines/${MAG}-a1`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Le retour des salles' })).toBeVisible()
    expect(screen.getByRole('region', { name: '第 2 页' })).toHaveTextContent('Un deuxième paragraphe inventé.')
    expect(document.querySelector('[data-reading-number="2"]')).toHaveTextContent('Un troisième paragraphe inventé.')
    expect(screen.getByText(/CINÉMA · 约 3 分钟 · 40 词 · B2 · 识别文字/u)).toBeVisible()
    expect(screen.getByText(/文字由这台 Mac 识别/u)).toBeVisible()
    expect(screen.queryByRole('button', { name: /对照原刊页/u })).not.toBeInTheDocument()
    expect(document.querySelector('img')).toBeNull()
    await user.click(screen.getByRole('button', { name: '出题练习' }))
    expect(JSON.parse(screen.getByRole('region', { name: '出题练习' }).textContent)).toEqual({ kind: 'magazine', id: `${MAG}-a1` })
    await user.click(screen.getByRole('button', { name: '本期目录' }))
    const contents = screen.getByRole('navigation', { name: '本期目录' })
    expect(await within(contents).findByRole('link', { name: /Un roman discret/u })).toHaveAttribute('href', `/library/magazines/${MAG}-a2`)
    expect(within(contents).getByRole('link', { name: /Le retour des salles/u })).toHaveAttribute('aria-current', 'page')
  })
  it('explains an article that cannot be read and offers the way back to 电影手册', async () => {
    vi.spyOn(uploadedBooksApi, 'article').mockRejectedValue(new Error('没有找到这篇杂志文章。'))
    open(`/library/magazines/${MAG}-a9`)
    expect(await screen.findByRole('alert')).toHaveTextContent('没有找到这篇杂志文章。')
    expect(screen.getByRole('link', { name: '回到电影手册' })).toHaveAttribute('href', '/library/cahiers')
  })
})
