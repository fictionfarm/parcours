import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { toLocalISODate } from '@/lib/dates'
import { useSessionState, isStringRecord } from '@/legacy/useArchiveWindowState'
import { reconcileVocabularyRecallErrors } from '@/legacy/vocabularyRecall'

afterEach(async () => { cleanup(); await db.delete(); await db.open(); sessionStorage.clear() })

it('restores a saved answer while preserving collection drafts and leaving course tasks unbound', async () => {
  const key = 'parcours.vocabulary.ui.1.review=due'
  const draft = { term: 'brouillon', meaning: '尚未保存的收藏草稿' }
  sessionStorage.setItem(`${key}.draft`, JSON.stringify(draft))
  sessionStorage.setItem(`${key}.answers`, JSON.stringify({ word: 'ouvrir son parapluie' }))
  sessionStorage.setItem('parcours.vocabulary.ui.1..draft', JSON.stringify(draft))
  const hook = renderHook(() => ({ draft: useSessionState<Record<string, string>>(`${key}.draft`, {}, isStringRecord), answers: useSessionState<Record<string, string>>(`${key}.answers`, {}, isStringRecord) }))
  expect(hook.result.current.answers[0].word).toBe('ouvrir son parapluie')
  expect(hook.result.current.draft[0]).toEqual(draft)
  act(() => hook.result.current.answers[1]({ word: 'ouvrir mon parapluie' }))
  hook.unmount()
  expect(sessionStorage.getItem(`${key}.draft`)).toBe(JSON.stringify(draft))
  expect(sessionStorage.getItem('parcours.vocabulary.ui.1..draft')).toBe(JSON.stringify(draft))
  expect(await db.sessions.count()).toBe(0)
  expect(await db.tasks.count()).toBe(0)
})

async function recallWithOldError(kind: 'matching' | 'changed-target' | 'pending-draft' | 'bilingual') {
  const { recordManualError } = await import('@/lib/learningEvidence')
  const { resolveErrorRetestContext } = await import('@/lib/errorRetestContext')
  const now = new Date().toISOString()
  const today = toLocalISODate()
  await db.tasks.add({ id: 'task-w3-vocabulary', weekId: 3, category: 'vocabulary', title: '词汇', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: today, status: 'planned', updatedAt: now })
  await db.vocabulary.add({
    id: 'word-cat', term: 'chat', meaning: kind === 'bilingual' ? 'chat：猫' : '猫', partOfSpeech: 'nom', genderOrConjugation: 'm.', fixedPreposition: '不适用', collocations: ['un animal', 'mon animal'], wordFamily: '不适用', antonymOrConfusable: '不适用', personalExample: 'Je vois un animal.', register: 'neutral', topic: 'animaux', level: 'A1', source: 'isolated test', captureMethod: 'manual', isWritingChunk: false, epoch: 1, epochStartedAt: today, checkpointIndex: 0, nextReviewDate: today, status: 'learning', createdAt: now, updatedAt: now,
  })
  await recordManualError({ id: 'old-error', original: 'oiseau', correction: kind === 'changed-target' ? 'chien' : 'chat', category: 'collocation', rule: '回忆所收录词条', newExample: 'Je vois un animal.', sourceType: 'vocabulary', sourceId: 'word-cat', sourceDetached: false, nextRetestDate: today, status: 'pending', createdAt: now, updatedAt: now })
  if (kind === 'pending-draft') {
    const entry = (await db.errors.get('old-error'))!
    const context = await resolveErrorRetestContext(entry)
    await db.errors.update(entry.id, { retestDraft: { version: 1, roundKey: context.roundKey, contextBinding: context.binding, answer: 'chien', status: 'pending', updatedAt: now } })
  }
  const before = (await db.errors.get('old-error'))!
  const retainedErrors = await reconcileVocabularyRecallErrors('word-cat', 'chat', today)
  return { before, after: (await db.errors.get('old-error'))!, retainedErrors }
}

it('closes a matching vocabulary error only with the current reference grading and round binding', async () => {
  const { after } = await recallWithOldError('matching')
  expect(after.status).toBe('passed')
  const retests = await db.errorRetests.toArray()
  expect(retests).toHaveLength(1)
  expect(retests[0]).toMatchObject({ errorId: 'old-error', answer: 'chat', passed: true, grading: { method: 'reference', verdict: 'correct', userAnswer: 'chat' } })
  expect(retests[0].contextBinding).toBeTruthy()
  expect(retests[0].submissionId).toBeTruthy()
})

it('keeps an old vocabulary error unchanged when the word target has changed', async () => {
  const { before, after, retainedErrors } = await recallWithOldError('changed-target')
  expect(after).toEqual(before)
  expect(await db.errorRetests.count()).toBe(0)
  expect(retainedErrors).toBe(1)
})

it('does not close or replace an existing error-log answer draft after a separate successful word recall', async () => {
  const { before, after, retainedErrors } = await recallWithOldError('pending-draft')
  expect(after).toEqual(before)
  expect(after.retestDraft).toMatchObject({ answer: 'chien', status: 'pending' })
  expect(await db.errorRetests.count()).toBe(0)
  expect(retainedErrors).toBe(1)
})

it('closes a due vocabulary error even when its saved bilingual meaning repeats the target', async () => {
  const { after } = await recallWithOldError('bilingual')
  expect(after.status).toBe('passed')
  expect(await db.errorRetests.count()).toBe(1)
  expect((await db.vocabulary.get('word-cat'))?.meaning).toBe('chat：猫')
})
