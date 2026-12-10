import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { examsApi, wordsApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { calculateTodayPlan, TodayPlanContext, type TodayPlan } from '../learn/useTodayPlan'
import type { ImportedReadingText, LibraryBookTitle } from '../learn/reading'
import type { LearnRecords, ReadingRecord } from '../learn/types'
import { MeArchivePage as MePage } from './Me'

// 我的 › 阅读 with imported books (authored ids and titles): organised, unorganised and deleted.
const ORGANISED = 'book-1111111111111111', UNORGANISED = 'book-2222222222222222', GONE = 'book-9999999999999999'
const organised: ImportedReadingText = { id: ORGANISED, title: 'Un roman inventé', author: '', level: 'B1', textSource: 'text', processedAt: '2026-11-26T08:00:00.000Z', paragraphCount: 20, chapters: [] }
beforeEach(() => {
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams: [], results: {} })
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function view(records: LearnRecords, libraryBooks?: LibraryBookTitle[]) {
  const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  const plan: TodayPlan = { ...calculateTodayPlan(records, '2026-11-26'), books: [], importedLiterature: [organised], libraryBooks }
  return <MemoryRouter><RecordsContext.Provider value={state}><TodayPlanContext.Provider value={plan}><MePage /></TodayPlanContext.Provider></RecordsContext.Provider></MemoryRouter>
}
const row = (text: string) => screen.getByText(text).closest('li')!
function reading() {
  const records = emptyRecords()
  const at = new Date().toISOString()
  records.reading.push(...[[ORGANISED, 5], [UNORGANISED, 3], [GONE, 4]].map(([docId, to]) => ({ docId, from: 1, to, words: 40, lookups: 1, at }) as ReadingRecord))
  return records
}

it('shows an unorganised book under its own title and only a book missing from 书库 as « 已删除的书 »', async () => {
  const user = userEvent.setup()
  render(view(reading(), [{ id: ORGANISED, title: organised.title }, { id: UNORGANISED, title: 'Un brouillon inventé' }]))
  await user.click(screen.getByRole('tab', { name: '读' }))
  expect(within(row('Un roman inventé')).getByText('读到第 5 段 / 共 20 段')).toBeInTheDocument()
  expect(within(row('Un brouillon inventé')).getByText('读到第 3 段')).toBeInTheDocument()
  expect(screen.getAllByText('已删除的书')).toHaveLength(1)
  expect(within(row('已删除的书')).getByText('读到第 4 段')).toBeInTheDocument()
})

it('calls nothing deleted before 书库 has been read', async () => {
  const user = userEvent.setup()
  render(view(reading()))
  await user.click(screen.getByRole('tab', { name: '读' }))
  expect(screen.queryByText('已删除的书')).not.toBeInTheDocument()
  expect(screen.getAllByText('导入的书')).toHaveLength(2)
})
