import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/db/db'
import { useAutomaticSession } from './learningSessions'

beforeEach(async () => {
  await db.open()
  await db.tasks.add({ id: 'retry-input', weekId: 3, category: 'input', title: '本课听读', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-05', status: 'planned', updatedAt: '2026-09-05T00:00:00Z' })
})
afterEach(async () => { cleanup(); vi.restoreAllMocks(); await db.delete(); await db.open() })

it.each(['session', 'task'] as const)('retries completion after a %s save failure without duplicate records', async (failure) => {
  const { result } = renderHook(() => useAutomaticSession({ active: true, kind: 'listening', taskId: 'retry-input', sourceId: 'lesson-listening-3' }))
  await waitFor(() => expect(result.current.sessionId).toBeDefined())
  if (failure === 'session') db.close({ disableAutoOpen: true })
  else vi.spyOn(db.tasks, 'where').mockImplementationOnce(() => { throw new Error('Injected task write failure') })

  await act(async () => { await expect(result.current.complete(1, true)).rejects.toThrow() })
  if (failure === 'session') await db.open()
  else expect((await db.sessions.toArray())[0].status).toBe('completed')

  await act(async () => { await expect(result.current.complete(1, true)).resolves.toBe(result.current.sessionId) })
  expect(await db.sessions.count()).toBe(1)
  expect((await db.sessions.toArray())[0]).toMatchObject({ status: 'completed', score: 1 })
  expect(await db.tasks.get('retry-input')).toMatchObject({ status: 'completed' })
  await expect(result.current.complete(1, true)).resolves.toBeUndefined()
})
