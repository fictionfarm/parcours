import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams, useSearchParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, libraryApi } from '../api'
import { ReaderPage } from './Reader'
import { catalogApi, type CahiersIssue } from '../learn/catalog'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords } from '../learn/types'

beforeEach(() => { HTMLElement.prototype.scrollTo = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function open() {
  render(<MemoryRouter initialEntries={['/library/cahiers']}><Routes><Route path="/library/cahiers" element={<ReaderPage />} /></Routes></MemoryRouter>)
}

it('shows a calm empty state with the way to Settings when the issues were never gathered', async () => {
  vi.spyOn(libraryApi, 'cahiersDaily').mockRejectedValue(new ApiError('每日电影手册精读尚未配置。', 409))
  open()
  const status = await screen.findByRole('status')
  expect(status).toHaveTextContent('还没整理过电影手册')
  expect(screen.getByRole('link', { name: '去整理' })).toHaveAttribute('href', '#/settings')
  expect(screen.queryByText('每日电影手册精读尚未配置。')).toBeNull()
  expect(document.querySelector('.error3')).toBeNull()
  expect(screen.queryByText('正在打开文章…')).toBeNull()
})

it('still shows a real failure as an error', async () => {
  vi.spyOn(libraryApi, 'cahiersDaily').mockRejectedValue(new ApiError('服务发生未知错误。', 500))
  open()
  const message = await screen.findByText('服务发生未知错误。')
  expect(message).toHaveClass('error3')
  expect(screen.queryByRole('link', { name: '去整理' })).toBeNull()
})

describe('本期目录 with imported issues', () => {
  const daily = { issue: { id: 'inv-9', title: 'Cahiers inventés', number: '9', documentId: 'inv-9' },
    article: { id: 'inv-9-a1', issueId: 'inv-9', title: 'Un plan inventé', author: '', level: 'B2', pages: [1], readMinutes: 2, wordCount: 10, cadenceDays: 1, focusZh: '', questionZh: '', section: '',
      spreads: [{ page: 1, text: 'Un paragraphe inventé.', wordCount: 3 }] }, originalUrl: '', sequence: { index: 1, total: 1 } }
  const issues: CahiersIssue[] = [
    { id: 'inv-9', title: 'Cahiers inventés · Mars', number: '9', source: 'bundled', articles: [{ id: 'inv-9-a1', title: 'Un plan inventé', author: 'Nom Inventé', pages: [1], readMinutes: 2 }] },
    { id: 'book-1111111111111111', title: 'Revue inventée · Avril', number: '10', source: 'imported', articles: [{ id: 'book-1111111111111111-a1', title: 'Une salle inventée', author: '', pages: [3], readMinutes: 4 }] },
  ]
  const records: LearnRecords = { directory: '/tmp/reader-test', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }
  const context: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn().mockResolvedValue(undefined), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  const show = (url: string) => render(<MemoryRouter initialEntries={[url]}><RecordsContext.Provider value={context}><Routes>
    <Route path="/library/cahiers" element={<ReaderPage />} /><Route path="/library/cahiers/:articleId" element={<ReaderPage />} />
    <Route path="/library/magazines/:articleId" element={<Imported />} />
  </Routes></RecordsContext.Provider></MemoryRouter>)
  function Imported() {
    const { articleId } = useParams(), [params] = useSearchParams()
    return <h1>导入文章 {articleId} {params.get('issue')}</h1>
  }
  it('lists imported issues in the picker and links their articles to the imported reader', async () => {
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    const fetchIssues = vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue(issues)
    const user = userEvent.setup()
    show('/library/cahiers')
    await screen.findByRole('heading', { level: 1, name: 'Un plan inventé' })
    await user.click(screen.getByRole('button', { name: '本期目录' }))
    const nav = screen.getByRole('navigation', { name: '本期目录' })
    expect(await within(nav).findByRole('link', { name: /Un plan inventé/u })).toHaveAttribute('href', '/library/cahiers/inv-9-a1')
    expect(within(nav).getByRole('link', { name: /Un plan inventé/u })).toHaveTextContent('Nom Inventé · p. 1 · 2 分钟')
    const picker = within(nav).getByRole('combobox', { name: '选择期数' })
    expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Cahiers inventés · Mars · N° 9', 'Revue inventée · Avril · N° 10 · 导入'])
    await user.selectOptions(picker, 'book-1111111111111111')
    expect(within(nav).getByRole('link', { name: /Une salle inventée/u })).toHaveAttribute('href', '/library/magazines/book-1111111111111111-a1')
    expect(fetchIssues).toHaveBeenCalledTimes(1)
  })
  it('opens with ?issue= keeping the article read last when it is one of that issue’s, with the contents shown', async () => {
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue(issues)
    show('/library/cahiers?issue=inv-9')
    expect(await screen.findByRole('heading', { level: 1, name: 'Un plan inventé' })).toBeVisible()
    const nav = screen.getByRole('navigation', { name: '本期目录' })
    expect(within(nav).getByRole('combobox', { name: '选择期数' })).toHaveValue('inv-9')
    expect(within(nav).getByRole('link', { name: /Un plan inventé/u })).toHaveAttribute('aria-current', 'page')
  })
  it('opens with ?issue= of an imported issue at that issue’s first article, not the one read last', async () => {
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue(issues)
    show('/library/cahiers?issue=book-1111111111111111')
    expect(await screen.findByRole('heading', { level: 1, name: '导入文章 book-1111111111111111-a1 book-1111111111111111' })).toBeVisible()
    expect(screen.queryByText('Un paragraphe inventé.')).toBeNull()
  })
  it('opens with ?issue= of another bundled issue at its first article', async () => {
    const other: CahiersIssue = { id: 'inv-10', title: 'Cahiers inventés · Avril', number: '10', source: 'bundled', articles: [{ id: 'inv-10-a1', title: 'Un autre plan', author: '', pages: [2], readMinutes: 3 }] }
    const second = { ...daily, issue: { ...daily.issue, id: 'inv-10', number: '10' }, article: { ...daily.article, id: 'inv-10-a1', issueId: 'inv-10', title: 'Un autre plan' } }
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    const article = vi.spyOn(libraryApi, 'cahiersArticle').mockResolvedValue(second as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue([...issues, other])
    show('/library/cahiers?issue=inv-10')
    expect(await screen.findByRole('heading', { level: 1, name: 'Un autre plan' })).toBeVisible()
    expect(article).toHaveBeenCalledWith('inv-10-a1')
    expect(screen.queryByRole('heading', { level: 1, name: 'Un plan inventé' })).toBeNull()
    expect(within(screen.getByRole('navigation', { name: '本期目录' })).getByRole('combobox', { name: '选择期数' })).toHaveValue('inv-10')
  })
  // 12-05: an imported issue marked as repeating a bundled one is not in the picker.
  it('opens with ?issue= of a duplicate imported issue at the bundled issue it repeats, with the contents shown', async () => {
    const other: CahiersIssue = { id: 'inv-10', title: 'Cahiers inventés · Avril', number: '10', source: 'bundled', articles: [{ id: 'inv-10-a1', title: 'Un autre plan', author: '', pages: [2], readMinutes: 3 }] }
    const second = { ...daily, issue: { ...daily.issue, id: 'inv-10', number: '10' }, article: { ...daily.article, id: 'inv-10-a1', issueId: 'inv-10', title: 'Un autre plan' } }
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    const article = vi.spyOn(libraryApi, 'cahiersArticle').mockResolvedValue(second as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue([...issues, other])
    const get = vi.spyOn(catalogApi, 'get').mockResolvedValue({ item: { id: 'book-2222222222222222', duplicateOf: { id: 'inv-10', number: '10' } } } as never)
    show('/library/cahiers?issue=book-2222222222222222')
    expect(await screen.findByRole('heading', { level: 1, name: 'Un autre plan' })).toBeVisible()
    expect(get).toHaveBeenCalledWith('book-2222222222222222')
    expect(article).toHaveBeenCalledWith('inv-10-a1')
    const nav = screen.getByRole('navigation', { name: '本期目录' })
    expect(within(nav).getByRole('combobox', { name: '选择期数' })).toHaveValue('inv-10')
    expect(within(nav).getByRole('link', { name: /Un autre plan/u })).toHaveAttribute('aria-current', 'page')
  })
  it('labels an issue without a number by its month and year, never by its place', async () => {
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockResolvedValue([...issues, { id: 'book-2222222222222222', title: 'Cahiers du cinéma · Mai 2026', source: 'imported', articles: [] }])
    show('/library/cahiers?issue=inv-9')
    const picker = await screen.findByRole('combobox', { name: '选择期数' })
    expect(within(picker).getAllByRole('option').at(-1)).toHaveTextContent(/^Mai 2026 · 导入$/u)
  })
  it('falls back to the bundled index when the issues list cannot be read', async () => {
    vi.spyOn(libraryApi, 'cahiersDaily').mockResolvedValue(daily as never)
    vi.spyOn(catalogApi, 'cahiersIssues').mockRejectedValue(new ApiError('没有这个接口。', 404))
    vi.spyOn(libraryApi, 'cahiersIndex').mockResolvedValue({ generatedAt: '', counts: { issues: 1, articles: 1, readingDays: 1 }, issues: [{ id: 'inv-9', documentId: 'inv-9', title: 'Cahiers inventés', number: '9', pageCount: 4, indexedThroughPage: 4,
      articles: [{ ...daily.article, level: 'B2', cadenceDays: 1 }] }] } as never)
    const user = userEvent.setup()
    show('/library/cahiers')
    await screen.findByRole('heading', { level: 1, name: 'Un plan inventé' })
    await user.click(screen.getByRole('button', { name: '本期目录' }))
    expect(await within(screen.getByRole('navigation', { name: '本期目录' })).findByRole('link', { name: /Un plan inventé/u })).toHaveAttribute('href', '/library/cahiers/inv-9-a1')
  })
})
