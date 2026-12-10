import { act, cleanup, configure, fireEvent, getConfig, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import authored from '../../../tests/fixtures/chunks.json'
import { validateTextbookChunks } from '@/learn/chunks.mjs'
import { emptyRecords } from '../../learn/mainlineFixture'
import { RecordsContext } from '../learn/recordsContext'
import { ChunkRecall } from './ChunkRecall'
import type { ChunkRecord, FluencyInput, LearnRecords } from '../learn/types'
import type { CoreTask } from '@/learn/coreSession.mjs'

const chunks = validateTextbookChunks(authored, { bookId: 'latelier-a1', level: 'A1', units: [{ unit: '0', startPage: 2, endPage: 3 }] })
const scope = { bookId: 'latelier-a1', unit: '0', level: 'A1' as const }
const original = getConfig()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] })
  configure({ asyncWrapper: async (callback) => { let value: unknown; await act(async () => { value = await callback() }); return value } })
})
afterEach(() => { cleanup(); configure(original); vi.useRealTimers(); vi.restoreAllMocks() })
function open({ save = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined), records = emptyRecords(), task, size = 3 }: {
  save?: ReturnType<typeof vi.fn<(record: FluencyInput) => Promise<void>>>; records?: LearnRecords; task?: CoreTask; size?: number
} = {}) {
  render(<MemoryRouter><RecordsContext.Provider value={{ records, recordFluency: save, recordAttempt: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), recordMaterialAttempt: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn(), reload: vi.fn() }}>
    <ChunkRecall records={records} chunks={chunks.slice(0, size)} scope={scope} task={task} context={task ? { sourceRef: task.sourceRef, activityId: task.activityId } : {}} />
  </RecordsContext.Provider></MemoryRouter>)
  return { save, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) }
}
describe('chunk cards: DOM simulation, not Chromium acceptance', () => {
  it('shows an inline empty-answer error and consumes each advance Enter across five cards', async () => {
    const { save, user } = open({ size: 5 })
    const invalid = vi.fn()
    document.addEventListener('invalid', invalid, true)
    try {
      await user.keyboard('   {Enter}')
      expect(screen.getByText('先写出答案')).toBeVisible()
      expect(screen.getByRole('textbox')).toHaveAccessibleDescription('先写出答案')
      expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
      expect(save).not.toHaveBeenCalled()
      await user.clear(screen.getByRole('textbox'))
      for (let i = 0; i < 5; i++) {
        const input = screen.getByRole('textbox')
        expect(input).toHaveFocus()
        expect(input).not.toHaveAttribute('required')
        expect(input.matches(':invalid')).toBe(false)
        expect(screen.getByLabelText('首字母提示')).toBeVisible()
        await user.keyboard(chunks[i].fr + '{Enter}')
        expect(save).toHaveBeenCalledTimes(i + 1)
        await user.keyboard('{Enter}')
        if (i < 4) {
          expect(screen.getByRole('textbox')).toHaveValue('')
          // Holding the same key must neither submit nor mark the next card as empty.
          fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', repeat: true })
          expect(screen.queryByText('先写出答案')).toBeNull()
          expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
        }
        expect(save).toHaveBeenCalledTimes(i + 1)
      }
      expect(invalid).not.toHaveBeenCalled()
      expect(screen.queryByLabelText('首字母提示')).toBeNull()
    } finally { document.removeEventListener('invalid', invalid, true) }
  })
  it('completes remembered, slow and wrong cards by keyboard, requires accurate retries, and summarizes only first answers', async () => {
    const { save, user } = open()
    const input = () => screen.getByRole('textbox')
    expect(input()).toHaveFocus()
    expect(screen.getByText('_____, Nora ouvre la porte.')).toBeInTheDocument()
    expect(screen.queryByText(chunks[0].fr)).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTime(1000))
    await user.keyboard(chunks[0].fr + '{Enter}')
    expect(screen.getByText('想起来了')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下一张' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(input()).toHaveFocus()
    await act(() => vi.advanceTimersByTime(6000))
    await user.keyboard(chunks[1].fr + '{Enter}')
    expect(screen.getByText('慢了')).toBeInTheDocument()
    expect(input()).toHaveAccessibleName('再打一遍法语语块')
    await user.keyboard("Pres d'ici{Enter}")
    expect(screen.getByText('变音符号不对，请再打一遍。')).toBeInTheDocument()
    expect(input()).toHaveFocus()
    await user.keyboard(chunks[1].fr + '{Enter}')
    expect(input()).toHaveAccessibleName('写出法语语块')
    await act(() => vi.advanceTimersByTime(3000))
    await user.keyboard('erreur{Enter}')
    expect(screen.getByText('没想起')).toBeInTheDocument()
    expect(screen.getByText(chunks[2].fr)).toBeVisible()
    await user.keyboard(chunks[2].fr + '{Enter}')
    expect(screen.getByRole('heading', { name: '语块回想小结' })).toBeInTheDocument()
    expect(screen.getByText('想起来了 1 个 · 慢了 1 个 · 没想起 1 个')).toBeInTheDocument()
    expect(screen.getByText('中位用时 3.0 秒')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '回到练习' })).toHaveFocus()
    const saved = save.mock.calls.map(([r]) => r as ChunkRecord)
    expect(saved.map((r) => [r.right, r.inTime, r.retry])).toEqual([[true, true, false], [true, false, false], [false, true, true], [true, true, true], [false, true, false], [true, true, true]])
  })
  it('free practice: another round is the default button while something is left to recall, and leaving is the second choice', async () => {
    const save = vi.fn<(record: FluencyInput) => Promise<void>>().mockResolvedValue(undefined), again = vi.fn()
    const records = emptyRecords()
    render(<MemoryRouter><RecordsContext.Provider value={{ records, recordFluency: save, recordAttempt: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), recordMaterialAttempt: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn(), reload: vi.fn() }}>
      <ChunkRecall records={records} chunks={chunks.slice(0, 1)} scope={scope} onAgain={again} />
    </RecordsContext.Provider></MemoryRouter>)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.keyboard(chunks[0].fr + '{Enter}')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('heading', { name: '语块回想小结' })).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '再来一轮' })
    expect(button).toHaveClass('primary'); expect(button).toHaveFocus()
    expect(screen.getByRole('link', { name: '回到练习' })).not.toHaveClass('primary')
    await user.click(button)
    expect(again).toHaveBeenCalledTimes(1)
  })
  it('accepts the full framed sentence on a retry and marks the part to type in the feedback', async () => {
    const { save, user } = open({ size: 1 })
    await user.keyboard('erreur{Enter}')
    expect(screen.getByText('没想起')).toBeInTheDocument()
    expect(screen.getByText(chunks[0].fr, { selector: 'mark' })).toBeVisible()
    expect(screen.getByText('要打的是标出的部分，整句也算对。')).toBeVisible()
    await user.keyboard('Avec le sourire, Nora ouvre la porte.{Enter}')
    expect(screen.getByRole('heading', { name: '语块回想小结' })).toBeInTheDocument()
    expect(save.mock.calls.map(([r]) => (r as ChunkRecord).right)).toEqual([false, true])
  })
  it('pauses actual visibility events, saves the frozen answer after a failure, and does not allow premature advance', async () => {
    const save = vi.fn<(record: FluencyInput) => Promise<void>>().mockRejectedValueOnce(new Error('磁盘不可写')).mockResolvedValue(undefined)
    const { user } = open({ save, size: 1 })
    let hidden = false
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    await act(() => vi.advanceTimersByTime(1000))
    act(() => { hidden = true; document.dispatchEvent(new Event('visibilitychange')) })
    await act(() => vi.advanceTimersByTime(60000))
    act(() => { hidden = false; document.dispatchEvent(new Event('visibilitychange')) })
    await user.keyboard(chunks[0].fr + '{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('磁盘不可写')
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(save.mock.calls[0][0]).toMatchObject({ ms: 1000, inTime: true })
    await act(() => vi.advanceTimersByTime(10000))
    await user.click(screen.getByRole('button', { name: '重试保存' }))
    expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0])
    expect(save.mock.calls[0][0].clientId).toEqual(expect.any(String))
    expect(screen.getByRole('button', { name: '看小结' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('想起来了 1 个 · 慢了 0 个 · 没想起 0 个')).toBeInTheDocument()
  })
  it('resumes the pending retry after reload and skips previously completed cards', async () => {
    const task: CoreTask = { line: 'fluency', kind: 'conjugation', activityId: 'core:fluency', sourceRef: { kind: 'textbook', id: 'latelier-a1', unit: '0', label: '自编' }, pages: [], media: [], reviewIds: [], itemIds: [], chunkIds: chunks.slice(0, 2).map((c) => c.id) }
    const records = emptyRecords()
    records.fluency = chunks.slice(0, 2).map((c, i): ChunkRecord => ({ kind: 'chunk', chunkId: c.id, source: c.source, answer: i ? 'erreur' : c.fr, right: i === 0, inTime: true, retry: false, ms: 1000, limitMs: 6250, at: new Date().toISOString(), activityId: task.activityId, sessionId: task.activityId }))
    const { save, user } = open({ task, records, size: 2 })
    expect(screen.getByRole('textbox')).toHaveAccessibleName('再打一遍法语语块')
    await user.keyboard(chunks[1].fr + '{Enter}')
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0]).toMatchObject({ retry: true, chunkId: chunks[1].id, activityId: task.activityId })
    expect(screen.getByRole('heading', { name: '语块回想小结' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '回到今天' })).toHaveFocus()
  })
  it('shows an explanation instead of an empty round', () => {
    open({ size: 0 })
    expect(screen.getByText('当前单元和等级还没有可用的语块。')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

it('shows only this round’s due/new counts and textbook/unit provenance, stable after a save', async () => {
  const records = emptyRecords()
  records.fluency.push({ kind: 'chunk', chunkId: chunks[0].id, source: chunks[0].source, answer: chunks[0].fr, right: true, inTime: true, retry: false,
    ms: 1000, limitMs: 6250, at: '2020-01-01T12:00:00Z', sessionId: 'old' })
  const { user } = open({ records })
  // The round's counts sit in the rail beside the card.
  expect(document.querySelector('.v8-rail-note')).toHaveTextContent('第 1 / 3 个 · 到期 1 · 新 2')
  expect(screen.getByLabelText('语块出处')).toHaveTextContent("L'atelier A1 · 第 0 单元")
  expect(screen.getByLabelText('语块出处')).not.toHaveTextContent(/p\.|第.*页/)
  await user.keyboard(chunks[0].fr + '{Enter}')
  expect(screen.getByRole('button', { name: '下一张' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(document.querySelector('.v8-rail-note')).toHaveTextContent('第 2 / 3 个 · 到期 1 · 新 2')
})
