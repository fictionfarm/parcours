import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { createPlan } from '@/db/seed'
import { practiceContextKey } from '@/lib/practicePersistence'
import { PracticeGenerationManager, type PracticeGenerationRequest } from './practiceGeneration'
import type { ExerciseSet } from '@/types/domain'

const contextKey = practiceContextKey('grammar-week-3', undefined, [])
const request: PracticeGenerationRequest = { contextKey, unitId: 'grammar-week-3', scope: 'unit', count: 6,
  mode: 'ai', sourceText: 'Un texte choisi.', focusErrorIds: [], includeNotDue: false, reasoningEffort: 'high' }
const now = '2026-09-13T00:00:00.000Z'
const candidate: ExerciseSet = { id: 'durable-candidate', unitId: request.unitId, scope: 'unit', title: 'Fixture', instructions: 'Remplissez.',
  level: 'A1', generator: 'codex', model: 'gpt-6-astra', createdAt: now, updatedAt: now, practiceState: 'active',
  questions: Array.from({ length: 6 }, (_, index) => ({ id: `q${index}`, type: 'fill-blank', prompt: `Phrase ${index} : Je ___ ici.`,
    answer: 'suis', acceptableAnswers: [], options: [], explanation: '现在时。', difficulty: 1, conceptKey: 'être', qualityStatus: 'validated' })),
  draft: { version: 1, contextKey, index: 0, answer: '', outcomes: [], revealed: false, elapsedSeconds: 0, updatedAt: now },
}
let database: ParcoursDatabase
let manager: PracticeGenerationManager
beforeEach(() => { database = new ParcoursDatabase(`generation-${crypto.randomUUID()}`); manager = new PracticeGenerationManager(database) })
afterEach(async () => { vi.restoreAllMocks(); await manager.interrupt(); await database.delete() })

it('deduplicates a running context and preserves the selected request despite caller changes', async () => {
  let finish!: (value: { set: ExerciseSet; sourceNotice: string }) => void
  const producer = vi.fn(() => new Promise<{ set: ExerciseSet; sourceNotice: string }>((resolve) => { finish = resolve }))
  const choice = structuredClone(request)
  const running = manager.start(choice, producer)
  await vi.waitFor(() => expect(producer).toHaveBeenCalledOnce())
  choice.sourceText = 'changed'; choice.reasoningEffort = 'ultra'
  await manager.start(choice, producer)
  expect(manager.snapshot(contextKey)?.request).toEqual(request)
  finish({ set: candidate, sourceNotice: '' })
  await running
  expect(producer).toHaveBeenCalledOnce()
  expect(await database.exerciseSets.count()).toBe(1)
  expect(manager.snapshot(contextKey)?.status).toBe('saved')
})

it.each(['cancel', 'interrupt'] as const)('can %s without waiting for a model and rejects its late result', async (action) => {
  let finish!: (value: { set: ExerciseSet; sourceNotice: string }) => void
  let signal!: AbortSignal
  const producer = vi.fn((received: AbortSignal) => { signal = received; return new Promise<{ set: ExerciseSet; sourceNotice: string }>((resolve) => { finish = resolve }) })
  const running = manager.start(request, producer)
  await vi.waitFor(() => expect(producer).toHaveBeenCalledOnce())
  if (action === 'cancel') await manager.cancel(contextKey)
  else await manager.interrupt()
  expect(signal.aborted).toBe(true)
  const cold = new PracticeGenerationManager(database)
  expect((await cold.load(contextKey))?.status).toBe(action === 'cancel' ? 'cancelled' : 'interrupted')
  finish({ set: candidate, sourceNotice: '' })
  await running
  expect(await database.exerciseSets.count()).toBe(0)
  expect(producer).toHaveBeenCalledOnce()
})

it('treats a crashed running checkpoint as interrupted and only a fresh user start can call a producer', async () => {
  await database.preferences.put({ id: 'primary', updatedAt: now, practiceGenerations: [{ version: 1, id: 'old-job', request,
    status: 'running', message: '正在核对', createdAt: now, updatedAt: now }] })
  const producer = vi.fn(() => Promise.resolve({ set: candidate, sourceNotice: '' }))
  expect((await manager.load(contextKey))?.status).toBe('interrupted')
  expect(producer).not.toHaveBeenCalled()
  await manager.start(request, producer)
  expect(producer).toHaveBeenCalledOnce()
  expect(await database.exerciseSets.count()).toBe(1)
})

it('round-trips a failed complete-set save through the existing backup and retries after a cold start without generation', async () => {
  await createPlan('2026-09-05', database)
  const add = vi.spyOn(database.exerciseSets, 'add').mockRejectedValueOnce(new Error('disk write failed'))
  const producer = vi.fn(() => Promise.resolve({ set: candidate, sourceNotice: '审核已完成。' }))
  await manager.start(request, producer)
  expect(manager.snapshot(contextKey)).toMatchObject({ status: 'save-failed', durable: true, candidate })
  expect(await database.exerciseSets.count()).toBe(0)
  const backup = await exportBackup(database)
  expect(backup.data.preferences[0].practiceGenerations?.[0].candidate).toEqual(candidate)
  add.mockRestore()
  await importBackup(backup, database)
  const cold = new PracticeGenerationManager(database)
  expect((await cold.load(contextKey))?.status).toBe('save-failed')
  await cold.retry(contextKey)
  await cold.retry(contextKey)
  expect(await database.exerciseSets.toArray()).toEqual([candidate])
  expect(producer).toHaveBeenCalledOnce()
  expect(cold.snapshot(contextKey)?.status).toBe('saved')
  const invalid = structuredClone(backup)
  invalid.data.preferences[0].practiceGenerations![0].request.count = 25
  expect(() => validateBackup(invalid)).toThrow()
})

it('does not insert an old candidate if the archive changes after its checkpoint but before the atomic commit', async () => {
  let replacement: Promise<unknown> | undefined
  const unsubscribe = manager.subscribe(() => {
    const snapshot = manager.snapshot(contextKey)
    if (snapshot?.status === 'saving' && snapshot.durable && snapshot.candidate && !replacement)
      replacement = database.preferences.clear()
  })
  await manager.start(request, () => Promise.resolve({ set: candidate, sourceNotice: '' }))
  unsubscribe()
  expect(replacement).toBeDefined()
  await replacement
  expect(await database.exerciseSets.count()).toBe(0)
  expect(await database.preferences.count()).toBe(0)
  expect(manager.snapshot(contextKey)).toMatchObject({ status: 'cancelled', durable: false })
})

it('reconciles a completed write with a stale checkpoint while preserving subsequent answers', async () => {
  await manager.start(request, () => Promise.resolve({ set: candidate, sourceNotice: '' }))
  const entry = (await database.preferences.get('primary'))!.practiceGenerations![0]
  await database.preferences.update('primary', { practiceGenerations: [{ ...entry, status: 'saving', candidate, resultSetId: undefined }] })
  const answered = { ...candidate, draft: { ...candidate.draft!, answer: 'my new answer' } }
  await database.exerciseSets.put(answered)
  const cold = new PracticeGenerationManager(database)
  expect((await cold.load(contextKey))?.status).toBe('saved')
  expect(await database.exerciseSets.get(candidate.id)).toEqual(answered)
})

it('never overwrites a different same-ID set while retrying a pending candidate', async () => {
  await database.exerciseSets.put({ ...candidate, title: 'Other preserved work' })
  await manager.start(request, () => Promise.resolve({ set: candidate, sourceNotice: '' }))
  expect(manager.snapshot(contextKey)?.message).toContain('同一题组编号已有不同内容')
  await manager.retry(contextKey)
  expect((await database.exerciseSets.get(candidate.id))?.title).toBe('Other preserved work')
})

it('does not call a model when its initial recovery checkpoint cannot be saved', async () => {
  const write = vi.spyOn(database.preferences, 'put').mockRejectedValue(new Error('unavailable'))
  const producer = vi.fn(() => Promise.resolve({ set: candidate, sourceNotice: '' }))
  await manager.start(request, producer)
  expect(producer).not.toHaveBeenCalled()
  expect(manager.snapshot(contextKey)?.durable).toBe(false)
  write.mockRestore()
  await manager.start(request, producer)
  expect(producer).toHaveBeenCalledOnce()
})
