import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { exportBackup } from '@/db/backup'
import { createPlan } from '@/db/seed'
import { latestPayloadTimestamp, mergeBackups } from '@/sync/protocol'
import { OFFLINE_GRAMMAR_QUESTIONS } from '@/data/offlineGrammarQuestions'
import { endPracticeProgress, flushPracticeDraftWrites, practiceContextKey, readPracticeProgress, restorePracticeProgress, savePracticeProgress } from './practicePersistence'
import { hasPracticeWork } from './practiceResponses'
import type { ExerciseSet } from '@/types/domain'
const context = practiceContextKey('grammar-week-3', 'task-w3-grammar', [])
const set: ExerciseSet = { id: 'persist-set', unitId: 'grammar-week-3', title: '旧题组', instructions: '作答', level: 'A1', questions: OFFLINE_GRAMMAR_QUESTIONS.slice(0, 3), generator: 'deepseek', createdAt: '2026-09-05T00:00:00.000Z' }
afterEach(async () => { await flushPracticeDraftWrites(); await Promise.all([db.exerciseSets.clear(), db.exerciseAttempts.clear(), db.sessions.clear(), db.settings.clear(), db.tasks.clear(), db.portfolioSlots.clear()]) })
it('migrates a same-archive session draft and keeps it across transient-storage loss', async () => {
  await db.exerciseSets.add(set)
  const legacy = { set, index: 1, answer: 'brouillon', outcomes: [true], revealed: false, elapsedSeconds: 37 }
  expect((await restorePracticeProgress(set.unitId, 'task-w3-grammar', context, legacy))?.draft).toMatchObject({ index: 1, answer: 'brouillon', elapsedSeconds: 37 })
  expect((await restorePracticeProgress(set.unitId, 'task-w3-grammar', context))?.draft).toMatchObject({ index: 1, answer: 'brouillon', outcomes: [true] })
  expect((await db.exerciseSets.get(set.id))?.draft).not.toHaveProperty('set')
})
it('rebuilds legacy progress from actual committed attempts without inventing an unsubmitted answer', async () => {
  await db.exerciseSets.add(set)
  await db.exerciseAttempts.add({ id: 'old-attempt', setId: set.id, questionId: set.questions[0].id, sessionId: 'old-session', answer: 'ancien', correct: false, score: 0, feedback: 'À revoir', attemptedAt: set.createdAt })
  const restored = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(restored?.draft).toMatchObject({ index: 0, answer: 'ancien', outcomes: [false], revealed: true })
  expect(await db.exerciseAttempts.count()).toBe(1)
})

it('reads rebuilt progress without writing the archive, and restore persists the same result', async () => {
  await db.exerciseSets.add(set)
  await db.exerciseAttempts.add({ id: 'read-attempt', setId: set.id, questionId: set.questions[0].id, sessionId: 'read-session', answer: 'ancien', correct: false, score: 0, feedback: 'À revoir', attemptedAt: set.createdAt })
  const before = { sets: await db.exerciseSets.toArray(), attempts: await db.exerciseAttempts.toArray(), sessions: await db.sessions.toArray() }
  const read = await readPracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(read?.draft).toMatchObject({ index: 0, answer: 'ancien', outcomes: [false], revealed: true })
  expect({ sets: await db.exerciseSets.toArray(), attempts: await db.exerciseAttempts.toArray(), sessions: await db.sessions.toArray() }).toEqual(before)
  const restored = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(restored?.draft).toMatchObject({ index: read!.draft.index, answer: read!.draft.answer, revealed: read!.draft.revealed })
  expect((await db.exerciseSets.get(set.id))?.draft).toEqual(restored?.draft)
})

it.each(['completed', 'dismissed', 'completed-session'] as const)('does not revive an older active set beyond a newer %s barrier', async (state) => {
  await db.exerciseSets.bulkAdd([
    { ...set, id: 'older', taskId: 'task-w3-grammar', practiceState: 'active', createdAt: '2026-09-04T00:00:00.000Z' },
    { ...set, taskId: 'task-w3-grammar', ...(state === 'completed-session' ? {} : { practiceState: state }) },
  ])
  if (state === 'completed-session') await db.sessions.add({ id: 'finished', sourceId: set.id, kind: 'practice', status: 'completed', activeSeconds: 12, startedAt: set.createdAt, lastActiveAt: set.createdAt })
  const before = await db.exerciseSets.toArray()
  expect(await readPracticeProgress(set.unitId, 'task-w3-grammar', context)).toBeUndefined()
  expect(await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)).toBeUndefined()
  expect(await db.exerciseSets.toArray()).toEqual(before)
})

it('does not turn an orphan attempt into answered progress or revive an empty question set', async () => {
  await db.exerciseSets.add(set)
  await db.exerciseAttempts.add({ id: 'orphan', setId: set.id, questionId: 'removed-question', sessionId: 'old-session', answer: 'ancien', correct: true, score: 1, feedback: '', attemptedAt: set.createdAt })
  const read = await readPracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(read?.draft).toMatchObject({ index: 0, answer: '', outcomes: [], revealed: false })
  expect(hasPracticeWork(read!.draft)).toBe(false)
  expect((await db.exerciseSets.get(set.id))?.draft).toBeUndefined()
  await db.exerciseSets.update(set.id, { questions: [] })
  expect(await readPracticeProgress(set.unitId, 'task-w3-grammar', context)).toBeUndefined()
  expect(await db.exerciseAttempts.count()).toBe(1)
})

it('returns the actual newest unbound candidate instead of searching behind it for a task-bound set', async () => {
  await db.exerciseSets.bulkAdd([
    { ...set, id: 'older-bound', taskId: 'task-w3-grammar', scope: 'unit', createdAt: '2026-09-04T00:00:00.000Z' },
    set,
  ])
  const read = await readPracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(read?.set.id).toBe(set.id)
  expect(read?.set.taskId).toBeUndefined()
  expect((await restorePracticeProgress(set.unitId, 'task-w3-grammar', context))?.set.id).toBe(set.id)
})

it('skips mismatched contexts and invalid drafts while keeping focused recovery separate', async () => {
  const draft = { version: 2 as const, contextKey: context, index: 0, answer: '', responses: {}, revealed: false, summary: false, elapsedSeconds: 0, updatedAt: set.createdAt }
  await db.exerciseSets.bulkAdd([
    { ...set, draft },
    { ...set, id: 'invalid-newer', createdAt: '2026-09-06T00:00:00.000Z', draft: { ...draft, index: set.questions.length } },
    { ...set, id: 'other-context', createdAt: '2026-09-07T00:00:00.000Z', draft: { ...draft, contextKey: practiceContextKey(set.unitId, 'other-task', []) } },
  ])
  expect((await readPracticeProgress(set.unitId, 'task-w3-grammar', context))?.set.id).toBe(set.id)
  expect(await readPracticeProgress(set.unitId, 'task-w3-grammar', practiceContextKey(set.unitId, 'task-w3-grammar', ['error-1']), undefined, true)).toBeUndefined()
  expect((await db.exerciseSets.get('invalid-newer'))?.draft?.index).toBe(set.questions.length)
})

it('reads pending V2 work despite a completed timing session without resolving or saving it', async () => {
  const draft = { version: 2 as const, contextKey: context, index: 1, answer: 'à vérifier', responses: {
    [set.questions[0].id]: { answer: 'à vérifier', status: 'pending' as const },
    [set.questions[1].id]: { answer: 'réponse', status: 'correct' as const },
  }, revealed: true, summary: true, elapsedSeconds: 13, updatedAt: set.createdAt }
  await db.exerciseSets.add({ ...set, draft })
  await db.sessions.add({ id: 'old-timer', sourceId: set.id, kind: 'practice', status: 'completed', activeSeconds: 13, startedAt: set.createdAt, lastActiveAt: set.createdAt })
  const before = await db.exerciseSets.toArray()
  const read = await readPracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(read?.draft).toMatchObject({ version: 2, summary: true, responses: draft.responses })
  expect(await db.exerciseSets.toArray()).toEqual(before)
  expect(await db.exerciseAttempts.count()).toBe(0)
})
it('does not cross task or focused-error contexts, and a dismissed set cannot be revived by a late write', async () => {
  await db.exerciseSets.add(set)
  const saved = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(saved).toBeDefined()
  expect(await restorePracticeProgress(set.unitId, 'other-task', practiceContextKey(set.unitId, 'other-task', []))).toBeUndefined()
  expect(await restorePracticeProgress(set.unitId, undefined, practiceContextKey(set.unitId, undefined, ['error-1']), undefined, true)).toBeUndefined()
  await endPracticeProgress(set.id, 'dismissed')
  await savePracticeProgress(set.id, saved!.draft)
  expect((await db.exerciseSets.get(set.id))?.draft).toBeUndefined()
  expect(await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)).toBeUndefined()
})
it('rejects the quit flush on a real database write failure and accepts a later retry', async () => {
  await db.exerciseSets.add(set)
  const saved = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  db.close({ disableAutoOpen: true })
  await expect(savePracticeProgress(set.id, { ...saved!.draft, answer: '最新答案' })).rejects.toThrow()
  await expect(flushPracticeDraftWrites()).rejects.toThrow()
  await db.open()
  await savePracticeProgress(set.id, { ...saved!.draft, answer: '最新答案' })
  await expect(flushPracticeDraftWrites()).resolves.toBeUndefined()
  expect((await db.exerciseSets.get(set.id))?.draft?.answer).toBe('最新答案')
})

it('preserves current progress and completion when merging an unchanged stale mirror, with top-level modification times', async () => {
  await createPlan('2026-09-05', db, { currentLevel: 'A1' })
  await db.exerciseSets.add(set)
  const base = await exportBackup()
  const restored = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  const draft = { ...restored!.draft, answer: 'nouvelle réponse', updatedAt: new Date(Date.parse(latestPayloadTimestamp(base)) + 1_000).toISOString() }
  await savePracticeProgress(set.id, draft)
  const local = await exportBackup()
  expect(local.data.exerciseSets[0].updatedAt).toBe(draft.updatedAt)
  expect(latestPayloadTimestamp(local)).toBe(draft.updatedAt)
  const progressMerge = mergeBackups(base, local, structuredClone(base))
  expect(progressMerge.conflicts).toEqual([])
  expect(progressMerge.payload.data.exerciseSets[0].draft?.answer).toBe('nouvelle réponse')
  await endPracticeProgress(set.id, 'completed')
  const completed = await exportBackup()
  expect(completed.data.exerciseSets[0].updatedAt).toBeDefined()
  const finalMerge = mergeBackups(local, completed, structuredClone(local))
  expect(finalMerge.conflicts).toEqual([])
  expect(finalMerge.payload.data.exerciseSets[0].practiceState).toBe('completed')
  expect(finalMerge.payload.data.exerciseSets[0].draft).toBeUndefined()
  const concurrent = structuredClone(local)
  concurrent.data.exerciseSets[0].draft!.answer = 'autre réponse'
  // A genuine concurrent edit remains explicit; timestamp does not discard either side silently.
  expect(mergeBackups(base, local, concurrent).conflicts).toEqual([{ collection: 'exerciseSets', id: set.id }])
})

it('round-trips pending and noncontiguous resolved answers through quit flush, backup import and stale-mirror merge', async () => {
  const { importBackup, validateBackup } = await import('@/db/backup')
  const { exerciseAnswerBinding } = await import('./practiceResponses')
  await createPlan('2026-09-05', db, { currentLevel: 'A1' })
  await db.exerciseSets.add(set)
  const stale = await exportBackup()
  const draft = { version: 2 as const, contextKey: context, index: 2, answer: 'encore à vérifier', responses: {
    [set.questions[0].id]: { answer: 'variante possible', status: 'pending' as const },
    [set.questions[1].id]: { answer: set.questions[1].answer, status: 'correct' as const },
    [set.questions[2].id]: { answer: 'encore à vérifier', status: 'pending' as const, grading: { method: 'deepseek' as const, questionId: set.questions[2].id, questionFingerprint: exerciseAnswerBinding(set.questions[2]), userAnswer: 'encore à vérifier', verdict: 'correct' as const, explanation: '这份答案符合本题要求。', correction: null, model: 'deepseek-v4-pro', reviewedAt: '2026-09-05T18:00:00.000Z' } },
  }, revealed: true, summary: true, elapsedSeconds: 23, updatedAt: '2026-09-05T18:00:00.000Z' }
  await savePracticeProgress(set.id, draft)
  await flushPracticeDraftWrites()
  const backup = validateBackup(await exportBackup())
  expect(backup.data.exerciseSets[0].draft).toEqual(draft)
  const merged = mergeBackups(stale, backup, structuredClone(stale))
  expect(merged.conflicts).toEqual([])
  await importBackup(merged.payload)
  sessionStorage.clear(); db.close(); await db.open()
  await db.sessions.add({ id: 'old-timing', sourceId: set.id, kind: 'practice', status: 'completed', startedAt: set.createdAt, lastActiveAt: set.createdAt, activeSeconds: 0 })
  const restored = await restorePracticeProgress(set.unitId, 'task-w3-grammar', context)
  expect(restored?.draft).toEqual(draft)
  expect(await db.exerciseAttempts.count()).toBe(0)
})
