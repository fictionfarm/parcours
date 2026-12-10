import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnRecords, SpeakingRecord, WritingRecord } from '../learn/types'
import { speakingPair, writingPair } from '../learn/progressPairs'
import { MeProgress } from './MeOverview'

// 我的 › 对比: writing and speaking side by side. Every text here is authored for the test.
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const structure = { problematique: true, arguments: 1, exemples: true, connecteurs: [], conclusion: true, adviceZh: '' }
const piece = (at: string, sujetId: string, text: string, corrections: number): WritingRecord => ({ at, kind: 'piece', mode: 'daily', sujetId, text, words: 30, seconds: 60,
  provider: 'codex', structure, sessionId: `w-${at}`,
  corrections: Array.from({ length: corrections }, () => ({ original: 'a', corrected: 'b', type: 'grammaire' as const, explanationZh: '', accepted: true })) })
const debate = (at: string, transcript: string, seconds: number, argumentsCount: number | null): SpeakingRecord => ({ at, kind: 'debate', documentId: 'd-01', seconds, transcript, recognized: 'ok',
  structure: argumentsCount === null ? null : { position: true, positionFr: '', arguments: Array.from({ length: argumentsCount }, () => ({ summaryZh: '', evidenceFr: '', hasExample: false })), conclusion: argumentsCount > 1, connecteurs: [], adviceZh: '' },
  followUps: [], sessionId: `s-${at}` })

function open(records: LearnRecords) {
  const state: RecordsState = { records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  return render(<MemoryRouter><RecordsContext.Provider value={state}><MeProgress /></RecordsContext.Provider></MemoryRouter>)
}

it('puts a piece from a month ago beside the latest one on the same kind of subject, with their corrections', () => {
  const records = emptyRecords()
  records.writing = [piece(ago(45), 'w-01', 'Texte inventé du début.', 6), piece(ago(33), 'w-02', 'Texte inventé un mois avant.', 5),
    piece(ago(2), 'mainline-x-1-write', 'Un autre genre de sujet.', 0), piece(ago(1), 'w-03', 'Texte inventé de maintenant.', 2)]
  open(records)
  expect(screen.getByRole('heading', { name: '一个月前 → 现在' })).toBeInTheDocument()
  const then = screen.getByRole('figure', { name: '一个月前' }), now = screen.getByRole('figure', { name: '现在' })
  expect(then).toHaveTextContent('Texte inventé un mois avant.')
  expect(then).toHaveTextContent('纠正 5 处')
  expect(now).toHaveTextContent('Texte inventé de maintenant.')
  expect(now).toHaveTextContent('纠正 2 处')
  // What was corrected is marked where it stands in the piece; the latest one opens with its corrections.
  expect(within(screen.getByRole('region', { name: '前后产出对照' })).getByRole('link', { name: '看批改 ›' })).toHaveAttribute('href', `/writing?piece=${encodeURIComponent(`w-${records.writing[3].at}`)}`)
  expect(screen.getByText('每百词纠正 16.7 → 6.7')).toBeInTheDocument()
})

it('compares two debates by transcript, length and structure check, and says so briefly when there is too little', async () => {
  const records = emptyRecords()
  records.speaking = [debate(ago(5), 'Je pense que oui, inventé.', 62, 1), debate(ago(0.5), 'Transcription inventée plus longue.', 95, 2)]
  open(records)
  expect(screen.getByRole('heading', { name: '第一周 → 现在' })).toBeInTheDocument()
  // With no pair of pieces to show, the panel opens on speaking; writing says so briefly when chosen.
  expect(screen.getByRole('radio', { name: '口语' })).toBeChecked()
  expect(screen.getByRole('figure', { name: '第一周' })).toHaveTextContent('1:02 · 立场✓ · 论点 1 · 结论✗')
  expect(screen.getByRole('figure', { name: '现在' })).toHaveTextContent('Transcription inventée plus longue.')
  expect(screen.getByRole('figure', { name: '现在' })).toHaveTextContent('1:35 · 立场✓ · 论点 2 · 结论✓')
  await userEvent.setup().click(screen.getByRole('radio', { name: '写作' }))
  expect(screen.getByText('同类题目还不到两篇')).toBeInTheDocument()
  expect(screen.queryByRole('figure')).toBeNull()
})

it('pairs nothing from one record, or from records all newer than a month when a month has passed', () => {
  const then = { monthOld: true, first: Date.now() - 60 * DAY, now: Date.now() }
  expect(writingPair([piece(ago(2), 'w-01', 'x', 0)], then)).toBeUndefined()
  expect(writingPair([piece(ago(10), 'w-01', 'x', 0), piece(ago(2), 'w-02', 'y', 0)], then)).toBeUndefined()
  expect(speakingPair([debate(ago(1), 'x', 10, null)], { monthOld: false, first: Date.now() - DAY, now: Date.now() })).toBeUndefined()
  const recent = emptyRecords()
  recent.speaking = [debate(ago(1), 'x', 10, null)]
  open(recent)
  expect(screen.queryByRole('figure')).toBeNull()
})

it('shows lookups as raw counts so one lookup in many words never reads as 0', () => {
  const records = emptyRecords()
  const read = (at: string, words: number, lookups: number) => ({ at, docId: 'authored', paragraph: 0, paragraphs: 1, words, lookups, seconds: 60, sessionId: `r-${at}` }) as unknown as LearnRecords['reading'][number]
  records.reading = [read(ago(40), 1200, 6), read(ago(1), 2534, 1)]
  open(records)
  const row = screen.getByRole('rowheader', { name: '阅读查词密度' }).closest('tr')!
  expect(row).toHaveTextContent('6 次 / 1200 词')
  expect(row).toHaveTextContent('1 次 / 2534 词')
  expect(screen.queryByText(/每千词查词|每百词查词/)).not.toBeInTheDocument()
})

it('opens the latest day that has records, lists what was done, and says so for a past day without any', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 10, 12))
  try {
    const records = emptyRecords()
    records.reading = [{ at: new Date(2026, 11, 8, 9).toISOString(), kind: 'section', source: 'literature', docId: 'authored', from: 1, to: 4, words: 300, seconds: 60, lookups: 2, sessionId: 'r' }]
    open(records)
    const month = screen.getByRole('group', { name: '12 月打卡月历' })
    expect(within(month).getByRole('button', { name: '12 月 8 日' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: '12 月 8 日的记录' })).toHaveTextContent('第 1–4 段 · 300 词 · 查词 2 次')
    // A kind with nothing that day has no line: only 阅读 is listed.
    expect(within(screen.getByRole('region', { name: '12 月 8 日的记录' })).getAllByRole('listitem')).toHaveLength(1)
    await userEvent.setup().click(within(month).getByRole('button', { name: '12 月 9 日，没有记录' }))
    expect(screen.getByRole('region', { name: '12 月 9 日的记录' })).toHaveTextContent('12 月 9 日没有学习记录')
    // Days still to come are not buttons.
    expect(within(month).queryByRole('button', { name: /^12 月 11 日/ })).toBeNull()
    expect(within(month).getByText('11')).toHaveAttribute('aria-disabled', 'true')
  } finally { vi.useRealTimers() }
})

it('marks a day with only a ladder task or a wrong answer as studied, and switching month shows a day of that month', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 10, 12))
  try {
    const user = userEvent.setup()
    const records = emptyRecords()
    records.tasks = [{ type: 'completed', taskId: 't', ladderId: 'A2-1', rung: 2, at: new Date(2026, 11, 9, 9).toISOString(), method: 'ai', score: 8, total: 10 }] as LearnRecords['tasks']
    records.attempts = [{ at: new Date(2026, 10, 20, 9).toISOString(), itemId: 'x', answer: 'y', correct: false, ms: 900, kind: 'first', sessionId: 's' }]
    open(records)
    const month = screen.getByRole('group', { name: '12 月打卡月历' })
    const ninth = within(month).getByRole('button', { name: '12 月 9 日' })
    expect(ninth).toHaveAttribute('aria-pressed', 'true')
    expect(ninth).toHaveAttribute('data-level', 'studied')
    expect(screen.getByRole('region', { name: '12 月 9 日的记录' })).toHaveTextContent('通过第 2 级')
    await user.click(screen.getByRole('button', { name: '上个月' }))
    const november = screen.getByRole('group', { name: '11 月打卡月历' })
    expect(within(november).getByRole('button', { name: '11 月 20 日' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('region', { name: '11 月 20 日的记录' })).toHaveTextContent('完成 1 题（对 0 题 · 0%）')
    await user.click(screen.getByRole('button', { name: '上个月' }))
    expect(screen.getByRole('region', { name: '10 月 31 日的记录' })).toHaveTextContent('10 月 31 日没有学习记录')
  } finally { vi.useRealTimers() }
})
