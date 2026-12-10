import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { createPlan } from '@/db/seed'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { useCourseContinuation } from '@/legacy/useArchiveContinuation'

beforeEach(async () => { await createPlan('2026-09-05', db, { currentLevel: 'A1' }) })
afterEach(async () => { cleanup(); await db.delete(); await db.open() })
async function savedListening() {
  const stamp = new Date().toISOString()
  await db.tasks.update('task-w3-grammar', { status: 'completed', completedAt: stamp })
  await db.tasks.update('task-w3-input', { status: 'completed', completedAt: stamp })
  await db.sessions.put({ id: 'old-listening', kind: 'listening', taskId: 'task-w3-input', unitId: 'grammar-week-3', sourceId: 'lesson-listening-3', startedAt: stamp, lastActiveAt: stamp, endedAt: stamp, activeSeconds: 86, status: 'completed', score: 1 })
}

it('keeps saved lesson completion and its task binding exportable', async () => {
  await savedListening()
  const awaitedBackup = await exportBackup()
  expect(() => validateBackup(awaitedBackup)).not.toThrow()
  await importBackup(awaitedBackup)
  expect(await db.tasks.get('task-w3-input')).toMatchObject({ status: 'completed' })
  expect(await db.sessions.toArray()).toEqual([expect.objectContaining({ kind: 'listening', taskId: 'task-w3-input', unitId: 'grammar-week-3', status: 'completed', score: 1 })])
})

it('reads saved completion after re-entry without replacing or duplicating the record', async () => {
  await savedListening()
  const savedTask = await db.tasks.get('task-w3-input'), savedSessions = await db.sessions.toArray()
  db.close(); await db.open()
  const hook = renderHook(() => useCourseContinuation({ enabled: true, taskId: 'task-w3-input', weekIds: [3] }))
  await waitFor(() => expect(hook.result.current?.to).toBe('/vocabulary?week=3&task=task-w3-vocabulary'))
  hook.unmount()
  expect(await db.tasks.get('task-w3-input')).toEqual(savedTask)
  expect(await db.sessions.toArray()).toEqual(savedSessions)
})

it('does not borrow another completed task when the requested task is missing or in another week', async () => {
  await savedListening()
  await db.tasks.update('task-w4-input', { status: 'completed', completedAt: new Date().toISOString() })
  for (const taskId of ['missing-input', 'task-w4-input']) {
    const hook = renderHook(() => useCourseContinuation({ enabled: true, taskId, weekIds: [3] }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(hook.result.current).toBeUndefined()
    hook.unmount()
  }
  expect(await db.sessions.count()).toBe(1)
})
