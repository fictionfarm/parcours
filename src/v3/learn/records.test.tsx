import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecordsProvider } from './records'
import { useRecords } from './recordsContext'
import { learnApi, mainlineApi } from '../api'
import { emptyRecords } from '@/learn/mainlineFixture'
import type { ReadingInput, ReadingRecord } from './types'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const reading: ReadingInput = { kind: 'free', source: 'literature', docId: 'conte-invente', from: 1, to: 3, words: 120, seconds: 90, lookups: 2, sessionId: 'lecture-libre-1' }

async function mounted() {
  vi.spyOn(learnApi, 'records').mockResolvedValue(emptyRecords())
  const hook = renderHook(useRecords, { wrapper: RecordsProvider })
  await waitFor(() => expect(hook.result.current.records).toBeDefined())
  return hook
}

it('retries a failed free-reading write during flush, so the quit save can succeed', async () => {
  const saved: ReadingRecord = { ...reading, at: new Date().toISOString() }
  const add = vi.spyOn(learnApi, 'addReading').mockRejectedValueOnce(new Error('写入失败')).mockResolvedValue(saved)
  const sync = vi.spyOn(mainlineApi, 'sync')
  const { result } = await mounted()

  await act(async () => { await expect(result.current.recordReading(reading)).rejects.toThrow('写入失败') })
  await waitFor(() => expect(result.current.readingSaveError).toBe('写入失败'))

  // No reader page is registered any more (beforeFlush is empty): flush itself must retry.
  await act(async () => { expect(await result.current.flush()).toBe(true) })
  expect(add).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(result.current.records?.reading).toEqual([saved]))
  expect(result.current.readingSaveError).toBeUndefined()
  expect(sync).not.toHaveBeenCalled()
})

it('re-runs a failed mainline sync during flush', async () => {
  const sync = vi.spyOn(mainlineApi, 'sync').mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue({})
  const { result } = await mounted()

  await act(async () => { await result.current.syncMainline?.() })
  await waitFor(() => expect(result.current.mainlineSaveError).toBeDefined())

  await act(async () => { expect(await result.current.flush()).toBe(true) })
  expect(sync).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(result.current.mainlineSaveError).toBeUndefined())
})

it('still reports failure when the retried writes fail again', async () => {
  vi.spyOn(learnApi, 'addReading').mockRejectedValue(new Error('写入失败'))
  vi.spyOn(mainlineApi, 'sync').mockRejectedValue(new Error('网络中断'))
  const { result } = await mounted()

  await act(async () => { await expect(result.current.recordReading(reading)).rejects.toThrow('写入失败') })
  await act(async () => { await result.current.syncMainline?.() })
  await act(async () => { expect(await result.current.flush()).toBe(false) })
})

it('does not call the mainline sync during flush when nothing failed', async () => {
  const sync = vi.spyOn(mainlineApi, 'sync')
  const add = vi.spyOn(learnApi, 'addReading')
  const { result } = await mounted()
  await act(async () => { expect(await result.current.flush()).toBe(true) })
  expect(sync).not.toHaveBeenCalled()
  expect(add).not.toHaveBeenCalled()
})

it('keeps a failed answer queued with its own id, says so, and sends the same id again', async () => {
  const saved = { itemId: 'g1-001', answer: 'x', correct: true, ms: 10, kind: 'first' as const, sessionId: 's1', at: new Date().toISOString() }
  const add = vi.spyOn(learnApi, 'addAttempt').mockRejectedValueOnce(new Error('本机服务没有响应，请稍后再试。')).mockResolvedValue(saved)
  const { result } = await mounted()
  await act(async () => { await expect(result.current.recordAttempt({ itemId: 'g1-001', answer: 'x', correct: true, ms: 10, kind: 'first', sessionId: 's1' })).rejects.toThrow('没有响应') })
  await waitFor(() => expect(result.current.unsavedRecords).toBe(1))
  expect(JSON.parse(localStorage.getItem('parcours:learn-outbox') ?? '[]')).toHaveLength(1)
  await act(async () => { expect(await result.current.flush()).toBe(true) })
  const ids = add.mock.calls.map(([attempt]) => (attempt as { clientId?: string }).clientId)
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBeTruthy()
  expect(ids[1]).toBe(ids[0])
  await waitFor(() => expect(result.current.unsavedRecords).toBe(0))
  expect(result.current.records?.attempts).toEqual([saved])
  expect(localStorage.getItem('parcours:learn-outbox')).toBeNull()
})

it('keeps the records it shows when a later refresh fails (503 while a backup is written)', async () => {
  const { result } = await mounted()
  vi.spyOn(learnApi, 'records').mockRejectedValue(new Error('正在导出备份，请稍候。'))
  act(() => { result.current.reload() })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(result.current.error).toBeUndefined()
  expect(result.current.records).toBeDefined()
})

it('shows a record once when the page sends it again and the queue sends it too', async () => {
  const add = vi.spyOn(learnApi, 'addAttempt')
  add.mockRejectedValueOnce(new Error('本机服务没有响应，请稍后再试。'))
    .mockImplementation((attempt) => Promise.resolve({ ...attempt, at: '2026-12-06T10:00:00.000Z' }))
  const { result } = await mounted()
  const attempt = { itemId: 'g1-001', answer: 'x', correct: true, ms: 10, kind: 'first' as const, sessionId: 's1', clientId: 'page-0001-abcd' }
  await act(async () => { await expect(result.current.recordAttempt(attempt)).rejects.toThrow() })
  // The queue sends it on its own first; the page still shows its error and the learner presses 重试保存.
  await act(async () => { await result.current.retryRecords?.() })
  expect(result.current.records?.attempts).toHaveLength(1)
  await act(async () => { await result.current.recordAttempt(attempt) })
  await act(async () => { await result.current.flush() })
  expect(result.current.records?.attempts).toHaveLength(1)
  // The page's 重试保存 after the queue saved it is answered with the stored row; nothing is written again.
  expect(add.mock.calls.map(([sent]) => (sent as { clientId?: string }).clientId)).toEqual(['page-0001-abcd', 'page-0001-abcd'])
})

it('sends nothing queued before the records name their folder, and never what was queued for another one', async () => {
  localStorage.setItem('parcours:learn-outbox', JSON.stringify([
    { id: 'before-restore-1', kind: 'attempt', payload: { itemId: 'g1-001' }, tries: 1, directory: '/profile/before' },
    { id: 'this-folder-01', kind: 'attempt', payload: { itemId: 'g1-002' }, tries: 1, directory: '/tmp/phase4-authored' },
  ]))
  let loaded!: (value: ReturnType<typeof emptyRecords>) => void
  vi.spyOn(learnApi, 'records').mockReturnValue(new Promise((resolve) => { loaded = resolve }))
  const add = vi.spyOn(learnApi, 'addAttempt').mockImplementation((attempt) => Promise.resolve({ ...attempt, at: '2026-12-06T10:00:00.000Z' }))
  const { result } = renderHook(useRecords, { wrapper: RecordsProvider })
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(add).not.toHaveBeenCalled()
  await act(() => { loaded(emptyRecords()); return Promise.resolve() })
  await waitFor(() => expect(add).toHaveBeenCalledOnce())
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'this-folder-01' }))
  expect(result.current.outboxState).toMatchObject({ foreign: 1 })
})

it('writes a section reading once when its page saves it again after a failure, even with a later time', async () => {
  const section: ReadingInput = { ...reading, kind: 'section', sessionId: 'lecture-section-1' }
  const sent: ReadingInput[] = []
  vi.spyOn(learnApi, 'addReading').mockImplementation((record) => {
    sent.push(record)
    return sent.length === 1 ? Promise.reject(new Error('磁盘暂时不可写。')) : Promise.resolve({ ...record, at: new Date().toISOString() })
  })
  const { result } = await mounted()
  await act(async () => { await expect(result.current.recordReading(section)).rejects.toThrow('磁盘暂时不可写') })
  // 重试保存阅读记录 in the reader builds the record again: the reading time has moved on.
  await act(async () => { await result.current.recordReading({ ...section, seconds: 95 }) })
  await act(async () => { expect(await result.current.flush()).toBe(true) })
  const ids = new Set(sent.map((record) => (record as { clientId?: string }).clientId))
  expect(ids.size).toBe(1)
  expect(sent).toHaveLength(2)
  expect(result.current.records?.reading).toHaveLength(1)
  expect(localStorage.getItem('parcours:learn-outbox')).toBeNull()
})

it('重试保存阅读进度 also sends a free reading held back by a head that failed too often', async () => {
  const add = vi.spyOn(learnApi, 'addAttempt').mockRejectedValue(new Error('本机服务没有响应，请稍后再试。'))
  const addReading = vi.spyOn(learnApi, 'addReading').mockRejectedValue(new Error('本机服务没有响应，请稍后再试。'))
  localStorage.setItem('parcours:learn-outbox', JSON.stringify([{ id: 'stuck-attempt-0001', kind: 'attempt', payload: { itemId: 'g1-001', answer: 'x', correct: true, ms: 10, kind: 'first', sessionId: 's1' }, tries: 20, directory: emptyRecords().directory }]))
  const { result } = await mounted()
  await act(async () => { await expect(result.current.recordReading(reading)).rejects.toThrow() })
  await waitFor(() => expect(result.current.readingSaveError).toBeDefined())
  add.mockClear(); addReading.mockReset().mockImplementation((record) => Promise.resolve({ ...record, at: new Date().toISOString() }))
  add.mockImplementation((attempt) => Promise.resolve({ ...attempt, at: new Date().toISOString() }))
  await act(async () => { await result.current.retryReading?.() })
  expect(add).toHaveBeenCalledOnce()
  expect(addReading).toHaveBeenCalledOnce()
  await waitFor(() => expect(result.current.readingSaveError).toBeUndefined())
})
