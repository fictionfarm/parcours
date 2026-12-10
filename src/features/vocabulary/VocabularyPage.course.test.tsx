import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { createPlan } from '@/db/seed'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { collectMaterialPhrase, flushMaterialStudyWrites } from '@/lib/materialStudy'
import { legacyMaterialFixture as lesson } from '@/test/legacyMaterialFixture'
import { useSessionState, isStringRecord } from '@/legacy/useArchiveWindowState'

beforeEach(async () => { await createPlan('2026-09-05', db, { currentLevel: 'B1' }) })
afterEach(async () => { cleanup(); await flushMaterialStudyWrites(); await db.delete(); await db.open(); sessionStorage.clear() })

it('keeps a collected entry and its actual source provenance in the backup', async () => {
  await collectMaterialPhrase(lesson, lesson.phrases[0].id)
  await flushMaterialStudyWrites()
  const [entry] = await db.vocabulary.toArray()
  expect(entry.sourceContext).toContain(lesson.blocks[0].text)
  const backup = await exportBackup()
  expect(() => validateBackup(backup)).not.toThrow()
  await importBackup(backup)
  expect(await db.vocabulary.get(entry.id)).toEqual(entry)
})

it('preserves a source draft across navigation', () => {
  const key = 'parcours.vocabulary.ui.1.week=21&task=task-w21-vocabulary.draft'
  const first = renderHook(() => useSessionState<Record<string, string>>(key, {}, isStringRecord))
  const draft = { term: 'Soudain', meaning: '突然', sourceContext: 'Soudain, il a plu.' }
  act(() => first.result.current[1](draft))
  first.unmount()
  const second = renderHook(() => useSessionState<Record<string, string>>(key, {}, isStringRecord))
  expect(second.result.current[0]).toEqual(draft)
})

it('keeps a wrong first recall exportable even when the optional personal example is blank', async () => {
  await collectMaterialPhrase(lesson, lesson.phrases[0].id)
  const [entry] = await db.vocabulary.toArray()
  await db.vocabulary.update(entry.id, { personalExample: '' })
  const stamp = new Date().toISOString()
  await db.sessions.put({ id: 'old-recall-session', kind: 'reading', taskId: 'task-w21-vocabulary', startedAt: stamp, lastActiveAt: stamp, endedAt: stamp, activeSeconds: 1, status: 'completed' })
  await db.vocabularyReviews.put({ id: 'old-recall', entryId: entry.id, sessionId: 'old-recall-session', epoch: 1, checkpointIndex: 0, attemptedAt: stamp, recallRate: 0, passed: false })
  const backup = await exportBackup()
  expect(() => validateBackup(backup)).not.toThrow()
  expect(backup.data.vocabularyReviews[0].sessionId).toBe('old-recall-session')
  await importBackup(backup)
  expect(await db.vocabularyReviews.get('old-recall')).toMatchObject({ passed: false, sessionId: 'old-recall-session' })
  expect((await db.vocabulary.get(entry.id))?.personalExample).toBe('')
})
