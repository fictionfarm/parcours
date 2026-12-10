import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RecordsProvider } from '../learn/records'
import { useRecords } from '../learn/recordsContext'
import { learnApi, materialApi, mainlineApi } from '../api'
import { emptyRecords } from '@/learn/mainlineFixture'
import type { MaterialAttempt } from './types'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('keeps material writes independent and retries a failed save during flush', async () => {
  vi.spyOn(learnApi, 'records').mockResolvedValue(emptyRecords())
  const sync = vi.spyOn(mainlineApi, 'sync')
  const input = { groupId: 'group', questionId: 'question', sessionId: 'session', answer: '0' }
  const saved: MaterialAttempt = { ...input, id: 'session:question', at: new Date().toISOString(), questionType: 'comprehension',
    material: { kind: 'literature', id: 'invented', label: '自编文本', range: { unit: 'paragraph', from: 1, to: 2 } }, level: 'A1', accuracy: 'original', grading: 'auto', correct: true }
  const submit = vi.spyOn(materialApi, 'submit').mockRejectedValueOnce(new Error('写入失败')).mockResolvedValue(saved)
  const { result } = renderHook(useRecords, { wrapper: RecordsProvider })
  await waitFor(() => expect(result.current.records).toBeDefined())
  await act(async () => { await expect(result.current.recordMaterialAttempt(input)).rejects.toThrow('写入失败') })
  await act(async () => { expect(await result.current.flush()).toBe(true) })
  await waitFor(() => expect(result.current.records?.materialAttempts).toEqual([saved]))
  expect(submit).toHaveBeenCalledTimes(2)
  expect(sync).not.toHaveBeenCalled()
})
