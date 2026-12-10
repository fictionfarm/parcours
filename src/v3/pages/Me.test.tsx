import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { examsApi, wordsApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords } from '../learn/types'
import { localDate } from '../learn/schedule'
import { MeArchivePage as MePage, MePage as MeProgressPage } from './Me'
import { BANK } from '../learn/bank'

const original = globalThis.ResizeObserver
beforeEach(() => {
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams: [], results: {} })
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(element: Element) {
      if (element.classList.contains('paged5-body')) this.callback([{ contentRect: { height: 260 } } as ResizeObserverEntry], this)
    }
    unobserve() {} disconnect() {}
  }
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = original })
function view(records: LearnRecords) {
  const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  return <MemoryRouter><RecordsContext.Provider value={state}><MePage /></RecordsContext.Provider></MemoryRouter>
}

it('lists all 14 daily fluency records in one scrolling list, newest first, and keeps them on refresh', async () => {
  const records = emptyRecords()
  records.fluency = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(); date.setDate(date.getDate() - index)
    return { kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true, ms: 2000, at: date.toISOString(), sessionId: `authored-${index}` }
  })
  const user = userEvent.setup(), { rerender } = render(view(records))
  await screen.findByRole('tablist', { name: '记录分类' })
  await user.click(screen.getByRole('tab', { name: '说' }))
  const list = screen.getByRole('list', { name: '变位速答记录' })
  expect(screen.queryByRole('navigation', { name: '变位速答记录分页' })).not.toBeInTheDocument()
  const dates = () => within(screen.getByRole('list', { name: '变位速答记录' })).getAllByRole('listitem').map((row) => row.textContent.slice(0, 10))
  expect(within(list).getAllByRole('listitem')).toHaveLength(14)
  expect(dates()).toEqual(records.fluency.map((record) => localDate(record.at)))
  rerender(view(structuredClone(records)))
  expect(screen.getByRole('tab', { name: '说' })).toHaveAttribute('aria-selected', 'true')
  expect(dates()).toEqual(records.fluency.map((record) => localDate(record.at)))
})

it('moves between record categories with the arrow keys along the tabs', async () => {
  const user = userEvent.setup()
  render(view(emptyRecords()))
  await screen.findByRole('tablist', { name: '记录分类' })
  expect(screen.getByRole('tablist', { name: '记录分类' })).not.toHaveAttribute('aria-orientation', 'vertical')
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['全部', '听', '说', '读', '写', '错题', '取舍'])
  screen.getByRole('tab', { name: '全部' }).focus()
  await user.keyboard('{ArrowRight}')
  expect(screen.getByRole('tab', { name: '听' })).toHaveFocus()
  expect(screen.getByRole('tab', { name: '听' })).toHaveAttribute('aria-selected', 'true')
  await user.keyboard('{ArrowLeft}{ArrowLeft}')
  expect(screen.getByRole('tab', { name: '取舍' })).toHaveAttribute('aria-selected', 'true')
  await user.keyboard('{Home}')
  expect(screen.getByRole('tab', { name: '全部' })).toHaveFocus()
})

it('retains exact daily fluency, listening and speaking summaries behind their keyboard tabs', async () => {
  const records = emptyRecords(), at = new Date().toISOString()
  records.fluency = [
    { kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true, ms: 2000, at, sessionId: 'authored' },
    { kind: 'reread', textId: 'f-01', seconds: 30, words: 71, rep: 1, at, sessionId: 'authored-reading' },
  ]
  records.listening = [{ at, kind: 'blind', sourceId: 'authored', episodeId: 'authored', title: 'Une lampe inventée', correct: 4, total: 5, seconds: 20, replayed: true, sessionId: 'authored-listening' }]
  records.speaking = [{ at, kind: 'debate', documentId: 'authored', seconds: 20, transcript: 'La lampe est bleue.', recognized: 'ok', structure: null, followUps: [], sessionId: 'authored-speaking' }]
  const user = userEvent.setup()
  render(view(records))
  await screen.findByRole('tablist', { name: '记录分类' })
  await user.click(screen.getByRole('tab', { name: '说' }))
  expect(screen.getByRole('tab', { name: '说' })).toHaveFocus()
  expect(screen.getByText('1 题 · 100% · 平均 2.0 秒')).toBeVisible()
  expect(screen.getByText('每分钟 142 词')).toBeVisible()
  // 流利度 is under 说 now: the speaking summary is on the same tab.
  expect(screen.getByText('「基本对」的比例：100%（1 次已评价）')).toBeVisible()
  await user.keyboard('{ArrowLeft}')
  expect(screen.getByText('5 题 · 正确率 80%')).toBeVisible()
  expect(screen.getByText('Une lampe inventée')).toBeVisible()
})

it('opens 错题 from the address and redoes them with a way back to 我的', () => {
  const records = emptyRecords()
  records.attempts.push({ at: new Date().toISOString(), itemId: BANK[0].id, sessionId: 'authored', kind: 'first', answer: 'x', correct: false, ms: 100 })
  const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  render(<MemoryRouter initialEntries={[`/me?tab=${encodeURIComponent('错题')}`]}><RecordsContext.Provider value={state}><MePage /></RecordsContext.Provider></MemoryRouter>)
  expect(screen.getByRole('tab', { name: '错题' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('link', { name: '重做这些题' })).toHaveAttribute('href', '/session?source=mistakes&from=me')
})

function Landed() { const { pathname, search } = useLocation(); return <p data-testid="at">{pathname}{search}</p> }
it.each([['词汇', '/words'], ['例句', '/examples'], ['错题', `/me/archive?tab=${encodeURIComponent('错题')}`]])('an old 我的 address ?tab=%s opens %s', (tab, path) => {
  render(<MemoryRouter initialEntries={[`/me?tab=${encodeURIComponent(tab)}`]}><Routes>
    <Route path="/me" element={<MeProgressPage />} /><Route path="*" element={<Landed />} />
  </Routes></MemoryRouter>)
  expect(screen.getByTestId('at')).toHaveTextContent(path)
})
