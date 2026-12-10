import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { makeSession } from '@/learn/coreSession.mjs'
import type * as Reading from '../learn/reading'
import type { LearnRecords } from '../learn/types'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { calculateTodayPlan, TodayPlanContext } from '../learn/useTodayPlan'
import { candidatesFor, taskUrl } from '../learn/mainline'
import { libraryApi, wordsApi, frhelperApi } from '../api'
import { PlayerProvider } from '../shell/PlayerProvider'
import { RetellPage } from './Retell'
import { LiteratureReaderPage } from './LiteratureReader'
import { ReaderPage } from './Reader'
import { WordsPage } from './Words'
import { PracticePage } from './Practice'

vi.mock('../learn/reading', async (original) => ({
  ...await original<typeof Reading>(),
  LITERATURE: [{ id: 'invented-11d', title: 'Le jardin carré', author: '自编', level: 'A1', ladder: 1,
    paragraphs: Array.from({ length: 20 }, (_, i) => `Au jardin, Nora compte ${i + 1} fleurs bleues.`) }],
}))
vi.mock('../reading/useFreeReading', () => ({ useFreeReading: vi.fn() }))
const book = fixtureBook('latelier-a1', ['0'])
const at = '2026-11-07T12:00:00Z'
const scrollIntoView = vi.fn(), play = vi.fn<() => Promise<void>>()
const context = (records: LearnRecords): RecordsState => ({ records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(),
  recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(),
  flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() })
function content(path: string, records = emptyRecords(), ready = true) {
  return <MemoryRouter initialEntries={[path]}><RecordsContext.Provider value={context(records)}>
    <TodayPlanContext.Provider value={{ ...calculateTodayPlan(records, '2026-11-07', [book]), books: [book], ready }}>
      <PlayerProvider><Routes>
        <Route path="/retell" element={<RetellPage />} /><Route path="/library/literature/:id" element={<LiteratureReaderPage />} />
        <Route path="/library/cahiers/:articleId" element={<ReaderPage />} /><Route path="/words" element={<WordsPage />} />
        <Route path="/practice" element={<PracticePage />} />
      </Routes></PlayerProvider>
    </TodayPlanContext.Provider>
  </RecordsContext.Provider></MemoryRouter>
}
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = scrollIntoView.mockClear()
  HTMLElement.prototype.scrollTo = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play.mockReset().mockResolvedValue(undefined))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function readingRecords() {
  const records = emptyRecords()
  records.reading.push({ kind: 'free', source: 'literature', docId: 'invented-11d', from: 1, to: 12, words: 100, seconds: 90, lookups: 0, at, sessionId: 'read' })
  return records
}

it('waits for the today retell task, then freezes one matching title, material and audio', () => {
  const records = readingRecords(), plan = calculateTodayPlan(records, '2026-11-07', [book])
  const current = plan.model!.current!
  const session = makeSession({ current, records, today: '2026-11-07', at, candidates: candidatesFor(current, records, '2026-11-07') })!
  session.tasks[3] = { ...session.tasks[3], kind: 'retell', media: [{ id: 'audio-2', kind: 'audio', file: 'invented-two.wav', piste: 2, locations: [] }] }
  const path = taskUrl(session.tasks[3])
  const view = render(content(path, records, false))
  expect(screen.getByText('正在准备复述…')).toBeVisible()
  expect(screen.queryByText(/Le jardin carré/)).not.toBeInTheDocument()
  const loaded = { ...records, mainline: [session] }
  view.rerender(content(path, loaded))
  expect(screen.getByRole('combobox')).toHaveValue('textbook:audio-2')
  expect(screen.getByRole('combobox')).toBeDisabled()
  expect(screen.getAllByRole('heading', { name: 'Piste 2' })).toHaveLength(1)
  expect(screen.queryByText(/Le jardin carré/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '播放本单元音频' }))
  expect(document.querySelector('audio')?.src).toContain('invented-two.wav')
  expect(play).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: '开始三轮复述' }))
  expect(screen.getByLabelText('复述倒计时')).toHaveTextContent('4:00')
  expect(screen.getAllByText('Piste 2')).toHaveLength(1)
})
it('does not substitute literature for an unavailable today retell track', () => {
  render(content('/retell?activity=missing&book=latelier-a1&unit=0', readingRecords()))
  expect(screen.getByRole('alert')).toHaveTextContent('本单元音频暂时不可用')
  expect(screen.queryByRole('button', { name: '开始三轮复述' })).not.toBeInTheDocument()
})
it('resumes shelf reading at paragraph 12 with focus and announcement; keyboard can restart at 1', async () => {
  render(content('/library/literature/invented-11d', readingRecords()))
  const target = screen.getByRole('group', { name: '第 12 段' })
  expect(target).toHaveFocus()
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  expect(screen.getByRole('status')).toHaveTextContent('接着读第 12 段')
  const user = userEvent.setup(), restart = screen.getByRole('button', { name: '从头读' })
  restart.focus(); await user.keyboard('{Enter}')
  expect(screen.getByRole('group', { name: '第 1 段' })).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('从第 1 段开始读')
})
it('preserves explicit task paragraph positioning ahead of the shelf progress', () => {
  render(content('/library/literature/invented-11d?paragraph=3', readingRecords()))
  expect(screen.getByRole('group', { name: '第 4 段' })).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('接着读第 4 段')
})
it('keeps today section positioning ahead of saved shelf progress', () => {
  const records = readingRecords(), current = calculateTodayPlan(records, '2026-11-07', [book]).model!.current!
  const session = makeSession({ current, records, today: '2026-11-07', at, candidates: candidatesFor(current, records, '2026-11-07') })!
  session.tasks[0] = { ...session.tasks[0], kind: 'reading', itemId: 'invented-11d', from: 3, to: 5 }
  records.mainline!.push(session)
  render(content(`/library/literature/invented-11d?source=today&activity=${session.tasks[0].activityId}`, records))
  expect(screen.getByRole('group', { name: '今天从第 3 段开始' })).toBeInTheDocument()
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  expect(screen.queryByRole('button', { name: '从头读' })).not.toBeInTheDocument()
})
it('makes Cahiers toolbar layers exclusive and restores each trigger on Escape', async () => {
  vi.spyOn(libraryApi, 'cahiersArticle').mockResolvedValue({
    issue: { id: 'fixture-issue', documentId: 'fixture-issue', number: '11', title: 'Revue inventée' },
    article: { id: 'fixture-article', issueId: 'fixture-issue', title: 'Un cadre bleu', author: '自编', pages: [1], cadenceDays: 1, focusZh: '自编', questionZh: '自编', level: 'B1', wordCount: 8, readMinutes: 1, spreads: [{ page: 1, wordCount: 8, text: 'Nora filme un jardin. Le cadre reste bleu.' }] },
    originalUrl: '', sequence: { index: 1, total: 1 },
  })
  vi.spyOn(libraryApi, 'cahiersIndex').mockResolvedValue({ issues: [], generatedAt: at, counts: { issues: 0, articles: 0, readingDays: 0 } })
  render(content('/library/cahiers/fixture-article'))
  await screen.findByRole('heading', { name: 'Un cadre bleu' })
  const user = userEvent.setup(), contents = screen.getByRole('button', { name: '本期目录' }), more = screen.getByRole('button', { name: '更多' })
  contents.focus(); await user.keyboard('{Enter}')
  expect(screen.getByRole('navigation', { name: '本期目录' })).toBeVisible()
  more.focus(); await user.keyboard('{Enter}')
  expect(contents).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('navigation', { name: '本期目录' })).not.toBeInTheDocument()
  expect(screen.getByRole('group', { name: '更多工具' })).toBeVisible()
  await user.keyboard('{Escape}'); expect(more).toHaveFocus(); expect(more).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{Enter}')
  contents.focus(); await user.keyboard('{Enter}')
  expect(more).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{Escape}'); expect(contents).toHaveFocus(); expect(contents).toHaveAttribute('aria-expanded', 'false')
  more.focus(); await user.keyboard('{Enter}')
  screen.getByRole('button', { name: '对照原刊页' }).focus(); await user.keyboard('{Enter}')
  expect(screen.getByRole('img', { name: '原刊第 1 页' })).toBeVisible()
  expect(more).toHaveAttribute('aria-expanded', 'false'); expect(contents).toHaveAttribute('aria-expanded', 'false'); expect(more).toHaveFocus()
})
it('does not invent a practice origin on a direct vocabulary visit', async () => {
  render(content('/words'))
  await screen.findByText('0 个词条')
  expect(screen.queryByRole('link', { name: '返回练习' })).not.toBeInTheDocument()
})
