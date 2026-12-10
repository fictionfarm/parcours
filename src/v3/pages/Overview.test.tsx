import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordsContext } from '../learn/recordsContext'
import type { ConjugationRecord, LearnRecords, ReadingRecord, ShadowRecord } from '../learn/types'
import { MeArchivePage as MePage } from './Me'
import { TodayPage } from './Today'
import { listeningApi } from '../api'
import { TodayPlanContext, calculateTodayPlan } from '../learn/useTodayPlan'
import { fixtureBooks } from '../../learn/mainlineFixture'
import { makeSession } from '../../learn/coreSession.mjs'
import { candidatesFor } from '../learn/mainline'
import { unitExerciseSet } from '../../learn/unitExercises.mjs'

const at = (day: number) => new Date(2026, 9, day, 10).toISOString()
const shadow: ShadowRecord = { kind: 'shadow', at: at(20), textId: 'f-01', sentences: 7, seconds: 90, sessionId: 'f-today-test' }
const reading: ReadingRecord = { kind: 'section', source: 'literature', docId: 'daudet-chevre', from: 1, to: 8, words: 420, seconds: 80, lookups: 3, sessionId: 'reading', at: at(20) }
const conjugation = (day: number): ConjugationRecord => ({
  kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true, ms: 2000, at: at(day), sessionId: 'fluency',
})

const originalResizeObserver = globalThis.ResizeObserver
beforeEach(() => {
  globalThis.ResizeObserver = class { constructor(private callback: ResizeObserverCallback) {} observe() { this.callback([{ contentRect: { height: 640 } } as ResizeObserverEntry], this) } unobserve() {} disconnect() {} }
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 20, 12))
  vi.spyOn(listeningApi, 'next').mockRejectedValue(new Error('RFI 暂时连不上，今天先精读。'))
  vi.spyOn(listeningApi, 'preview').mockRejectedValue(new Error('offline'))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); globalThis.ResizeObserver = originalResizeObserver })

function open(page: 'today' | 'me', changes: Partial<LearnRecords> = {}) {
  const records: LearnRecords = { directory: '/tmp/test', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], ...changes }
  const books = fixtureBooks()
  const initial = calculateTodayPlan(records, '2026-10-20', books)
  const current = initial.position.current!
  records.mainline ??= [makeSession({ current, records, today: '2026-10-20', at: at(20), candidates: candidatesFor(current, records, '2026-10-20') })!]
  const plan = { ...calculateTodayPlan(records, '2026-10-20', books), books }
  render(<MemoryRouter><TodayPlanContext.Provider value={plan}><RecordsContext.Provider value={{
    records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn(), reload: vi.fn(),
  }}>{page === 'today' ? <TodayPage /> : <MePage />}</RecordsContext.Provider></TodayPlanContext.Provider></MemoryRouter>)
}

describe('today core tasks', () => {
  const track = () => within(screen.getByRole('region', { name: '核心一局四条线' })).getByRole('tablist', { name: '四条线' })
  const panel = () => within(screen.getByRole('region', { name: '核心一局四条线' })).getByRole('tabpanel')
  it.each([15, 25, 35] as const)('shows four lines with three open and ignores legacy %i minutes', (dailyMinutes) => {
    open('today', { settings: { dailyMinutes } })
    expect(screen.getByRole('heading', { name: '今天' })).toBeInTheDocument()
    // No day of study in these records: the first day's card stands in front, with one primary action; the lines are behind it.
    expect(document.querySelectorAll('button.primary')).toHaveLength(1)
    fireEvent.click(within(screen.getByRole('region', { name: '第一天' })).getByRole('button', { name: '看四条线' }))
    const tabs = within(track()).getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs.map((tab) => tab.querySelector('.v8-stop-name')?.firstChild?.textContent)).toEqual(['输入', '语言聚焦', '输出', '流利度'])
    expect(tabs.filter((tab) => tab.textContent?.includes('已完成'))).toHaveLength(0)
    expect(document.querySelectorAll('button.primary')).toHaveLength(1)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(panel()).toHaveTextContent('p.2、p.3')
    fireEvent.click(tabs[2]); expect(panel()).toHaveTextContent('写 40 词')
    fireEvent.click(tabs[3]); expect(panel()).toHaveTextContent('变位速答 10 题')
    expect(screen.queryByText(/分钟/)).not.toBeInTheDocument()
    expect(listeningApi.next).not.toHaveBeenCalled()
  })
  it('does not count unrelated old practice as any core task', () => {
    open('today', { fluency: [shadow, conjugation(20)], reading: [reading] })
    expect(screen.getByRole('heading', { name: '今天' })).toBeInTheDocument()
    const tabs = within(track()).getAllByRole('tab')
    expect(tabs.filter((tab) => tab.textContent?.includes('已完成'))).toHaveLength(0)
    const locked = tabs.filter((tab) => tab.textContent?.includes('锁住'))
    expect(locked).toHaveLength(1)
    expect(locked[0]).toHaveTextContent('输出')
    expect(locked[0]).toHaveTextContent('0 / 5')
    fireEvent.click(locked[0])
    expect(within(panel()).getByRole('link', { name: '继续输入' })).toHaveAttribute('href', '/library/textbooks/latelier-a1/2?from=today')
  })
})

describe('my fluency records', () => {
  it('includes unit-exercise mistakes in the existing review history', () => {
    const item = unitExerciseSet('latelier-a1', '0', 'A1')[0]
    open('me', { attempts: [{ at: at(20), itemId: item.id, sourceRef: item.sourceRef, sessionId: 'exercise', answer: 'erreur', correct: false, kind: 'first', ms: 100 }] })
    fireEvent.click(screen.getByRole('tab', { name: '错题' }))
    const heading = screen.getByRole('heading', { name: '最近答错的语法题' })
    expect(heading.closest('section')).toHaveTextContent(item.answer)
    expect(screen.getByRole('link', { name: '重做这些题' })).toBeVisible()
  })
  it('lists only practiced days within the last fourteen calendar days', () => {
    open('me', { fluency: [conjugation(20), conjugation(7), conjugation(6), shadow] })
    fireEvent.click(screen.getByRole('tab', { name: '说' }))
    const list = screen.getByText('最近 14 天的变位速答').nextElementSibling as HTMLElement
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(list).toHaveTextContent('2026-10-20')
    expect(list).toHaveTextContent('2026-10-07')
    expect(list).not.toHaveTextContent('2026-10-06')
    expect(list).not.toHaveTextContent('0 题')
  })

  it('shows the empty message when there are no recent conjugations', () => {
    open('me', { fluency: [conjugation(6), shadow] })
    fireEvent.click(screen.getByRole('tab', { name: '说' }))
    expect(screen.getByText('最近 14 天还没有做变位速答。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '读' }))
    expect(screen.getByText('最近 14 天还没有阅读记录。')).toBeInTheDocument()
  })

  it('separates grammar and fluency mistakes, and shows reading progress and daily lookup density', () => {
    open('me', { fluency: [{ ...conjugation(20), correct: false }], reading: [reading] })
    // 语法 by day sits beside the missed questions, under 错题.
    fireEvent.click(screen.getByRole('tab', { name: '错题' }))
    expect(screen.getByRole('heading', { name: '语法与变位 · 每天' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '最近答错的语法题' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '说' }))
    const mistakes = document.querySelector('.conjugation3-missed')!.parentElement as HTMLElement
    expect(mistakes.closest('section')!.querySelector('header')).toContainElement(screen.getByRole('link', { name: '专门练这些' }))
    expect(mistakes).toHaveTextContent('nous · aller · 现在时')
    expect(mistakes).toHaveTextContent('nous allons')
    expect(screen.getByRole('link', { name: '专门练这些' })).toHaveAttribute('href', '/fluency?mode=conjugation&focus=missed')
    fireEvent.click(screen.getByRole('tab', { name: '读' }))
    expect(screen.getByText(/读到第 8 段/)).toBeInTheDocument()
    expect(screen.getByText('查词 3 次 / 420 词')).toBeInTheDocument()
  })
})
