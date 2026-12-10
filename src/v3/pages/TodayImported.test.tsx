import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { calculateTodayPlan } from '../learn/useTodayPlan'
import type { useTodayPagePlan } from '../learn/useTodayPagePlan'
import { importedReadingApi, type ImportedMagazineDaily, type ImportedReadingText } from '../learn/reading'
import type { ReadingRecord } from '../learn/types'
import { libraryApi, listeningApi } from '../api'
import { TodayPage } from './Today'

// 今天's rows beside the session, with 书库 imports. Every title here is authored for the test.
const state = vi.hoisted(() => ({ plan: {} as ReturnType<typeof useTodayPagePlan> }))
vi.mock('../examples/DailyExample', () => ({ DailyExample: () => null }))
vi.mock('../learn/useTodayPagePlan', () => ({ useTodayPagePlan: () => state.plan }))
vi.mock('../tasks/hooks', () => ({ useTasksOverview: () => ({ overview: undefined, error: undefined }) }))
const TODAY = '2026-10-29'
const article = 'book-2222222222222222-a1'
const daily: ImportedMagazineDaily = { date: TODAY, link: `/library/magazines/${article}`,
  issue: { id: 'book-2222222222222222', title: 'Revue inventée', number: '', documentId: 'book-2222222222222222', textSource: 'text' },
  article: { id: article, issueId: 'book-2222222222222222', title: 'Un article inventé', author: '', level: 'B1', pages: [2, 3], wordCount: 600, readMinutes: 4, paragraphs: [] } }
const novel: ImportedReadingText = { id: 'book-1111111111111111', title: 'Un roman inventé', author: '', level: 'B1', textSource: 'text', processedAt: '2026-11-26T08:00:00.000Z', paragraphCount: 40, chapters: [] }

function setup(reading: Partial<ReadingRecord>[] = [], importedLiterature?: ImportedReadingText[]) {
  const records = emptyRecords()
  records.reading.push(...reading.map((r) => ({ at: '2026-10-28T10:00:00Z', words: 10, lookups: 0, from: 1, ...r }) as ReadingRecord))
  state.plan = { ...calculateTodayPlan(records, TODAY, [fixtureBook()]), books: [fixtureBook()], busy: false, error: undefined, startExtra: vi.fn(), retry: vi.fn(), importedLiterature }
}
beforeEach(() => {
  vi.spyOn(listeningApi, 'catalogue').mockResolvedValue([])
  vi.spyOn(listeningApi, 'next').mockRejectedValue(new Error('offline'))
  vi.spyOn(listeningApi, 'preview').mockRejectedValue(new Error('offline'))
  vi.spyOn(libraryApi, 'cahiersDaily').mockRejectedValue(new Error('offline'))
  setup()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const open = () => render(<MemoryRouter><TodayPage /></MemoryRouter>)
const rows = () => within(screen.getByRole('navigation', { name: '今天还能做' })).getAllByRole('link').map((link) => link.querySelector('.v8-today-kind')!.textContent)

it('without an imported magazine the strip holds the book, the Cahiers and the radio', async () => {
  const magazine = vi.spyOn(importedReadingApi, 'magazineDaily').mockRejectedValue(new Error('书库里还没有整理好的杂志文章。'))
  open()
  await waitFor(() => expect(magazine).toHaveBeenCalledWith(TODAY, true))
  expect(rows()).toEqual(['读书 · 文学', '今天的一篇 · 电影手册', '今日电台 · 盲听'])
})

it('shows the day’s imported article under the magazine’s own title, in the place of the Cahiers', async () => {
  vi.spyOn(importedReadingApi, 'magazineDaily').mockResolvedValue(daily)
  open()
  const link = await screen.findByRole('link', { name: /Un article inventé/u })
  expect(link).toHaveAttribute('href', `/library/magazines/${article}`)
  expect(within(link).getByText('Revue inventée', { selector: '.v8-today-kind span' })).toBeInTheDocument()
  expect(rows()).toEqual(['读书 · 文学', '今天的一篇 · Revue inventée', '今日电台 · 盲听'])
})

it('leaves out a magazine article the learner withdrew', async () => {
  const magazine = vi.spyOn(importedReadingApi, 'magazineDaily').mockResolvedValue(daily)
  state.plan.records!.pruning = [{ id: 'd1', listId: 'l1', candidateId: 'c1', object: { kind: 'magazine', id: article }, action: 'withdraw', reason: '', at: '2026-10-28T10:00:00Z', executor: 'learner' }]
  open()
  await waitFor(() => expect(magazine).toHaveBeenCalled())
  await Promise.resolve()
  expect(screen.queryByRole('link', { name: /Un article inventé/u })).not.toBeInTheDocument()
  expect(rows()).toEqual(['读书 · 文学', '今天的一篇 · 电影手册', '今日电台 · 盲听'])
})

it('the book item follows the latest book read, an organised import included', () => {
  vi.spyOn(importedReadingApi, 'magazineDaily').mockRejectedValue(new Error('none'))
  setup([{ docId: novel.id, to: 10, at: '2026-10-28T12:00:00Z' }, { docId: 'daudet-chevre', to: 5, at: '2026-10-27T12:00:00Z' }], [novel])
  open()
  const books = screen.getByRole('link', { name: /继续阅读/u })
  expect(books).toHaveAttribute('href', `/library/literature/${novel.id}?paragraph=9&from=today`)
  expect(within(books).getByText(/第 10 \/ 40 段/u)).toBeInTheDocument()
  expect(within(books).getAllByText(/自己导入/u).length).toBeGreaterThan(0)
})
