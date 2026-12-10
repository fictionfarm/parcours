import { afterEach, expect, it, vi } from 'vitest'
import type { ErrorEntry, ExerciseSet } from '@/types/domain'
import { db } from '@/db/db'
import { contextualDraft } from '@/legacy/errorDraft'
import { recordManualError, recordErrorRetest } from '@/lib/learningEvidence'
import { flushErrorRetestDraftWrites, saveErrorRetestDraft } from '@/lib/errorRetestPersistence'
import { resolveErrorRetestContext, referenceErrorRetestGrading } from '@/lib/errorRetestContext'
import { toLocalISODate } from '@/lib/dates'
// The code under test dates a retest in the machine's own zone; a fixed zone here failed on UTC runners for 8 hours a day.
const today = toLocalISODate()
async function fixture(id = 'error-1', type: 'rewrite' | 'multiple-choice' = 'rewrite') {
  const stamp = new Date().toISOString()
  const question = { id: `q-${id}`, type, prompt: `Corrigez cette phrase (${id}) : Hier, je suis aller au cinéma.`, options: type === 'multiple-choice' ? ['Hier, je suis allé au cinéma.', 'Hier, je suis aller au cinéma.'] : [], answer: 'Hier, je suis allé au cinéma.', acceptableAnswers: [], explanation: '原题要求保持原意。' }
  const set: ExerciseSet = { id: `set-${id}`, unitId: 'grammar-week-3', title: '原练习', instructions: '修正', level: 'A1', generator: 'local', model: 'deepseek-v4-pro', questions: [question], createdAt: stamp }
  await db.exerciseSets.add(set)
  await db.exerciseAttempts.add({ id: `attempt-${id}`, setId: set.id, questionId: question.id, sessionId: 'past-session', answer: 'Hier, je suis aller au cinéma.', correct: false, score: 0, feedback: '原记录', attemptedAt: stamp })
  const entry: ErrorEntry = { id, original: 'Hier, je suis aller au cinéma.', correction: question.answer, category: 'tense', rule: '保存的说明', newExample: 'Je suis allé au travail.', sourceType: 'exercise', sourceId: `attempt-${id}`, sourceDetached: false, nextRetestDate: today, status: 'pending', createdAt: stamp, updatedAt: stamp }
  await recordManualError(entry)
  return entry
}
afterEach(async () => { vi.restoreAllMocks(); await flushErrorRetestDraftWrites().catch(() => undefined); await db.delete(); await db.open() })
async function saveDraft(entry: ErrorEntry, answer: string, status: 'pending' | 'editing' = 'pending') {
  const context = await resolveErrorRetestContext(entry)
  await saveErrorRetestDraft(entry.id, { version: 1, roundKey: context.roundKey, contextBinding: context.binding, answer, status, updatedAt: new Date().toISOString() })
  return context
}

it('persists pending across another entry and DB reopening without early debt changes', async () => {
  const first = await fixture('error-1'); await fixture('error-2')
  const skills = await db.skillStates.toArray()
  const context = await saveDraft(first, first.correction)
  await flushErrorRetestDraftWrites(); db.close(); await db.open()
  const saved = (await db.errors.get(first.id))!
  expect(contextualDraft(context, saved.retestDraft)).toEqual(saved.retestDraft)
  expect(saved.retestDraft).toMatchObject({ answer: first.correction, status: 'pending', contextBinding: context.binding })
  expect(saved.nextRetestDate).toBe(today)
  expect(await db.errorRetests.count()).toBe(0)
  expect(await db.skillStates.toArray()).toEqual(skills)
  await recordErrorRetest(saved, { answer: first.correction, grading: referenceErrorRetestGrading(context, first.correction)!, contextBinding: context.binding, submissionId: context.roundKey })
  expect((await db.errors.get(first.id))?.retestDraft).toBeUndefined()
  expect((await db.errors.get(first.id))?.status).toBe('passed')
  expect((await db.errors.get('error-2'))?.status).toBe('pending')
})

it('allows source-insufficient records to retain answers and inspect history without grading', async () => {
  const base = await fixture()
  await db.errors.update(base.id, { sourceDetached: true, sourceId: undefined })
  const entry = (await db.errors.get(base.id))!
  expect((await saveDraft(entry, entry.correction)).policy).toBe('insufficient')
  await flushErrorRetestDraftWrites(); db.close(); await db.open()
  expect(await db.errors.get(entry.id)).toMatchObject({ original: entry.original, correction: entry.correction, retestDraft: { status: 'pending', answer: entry.correction } })
  expect(await db.errorRetests.count()).toBe(0)
})

it('retains uncertain answers when a local draft write fails and permits retry', async () => {
  const entry = await fixture()
  const write = vi.spyOn(db.errors, 'update').mockRejectedValueOnce(new Error('unavailable'))
  await expect(saveDraft(entry, 'Je suis allé au cinéma hier.')).rejects.toThrow('unavailable')
  write.mockRestore()
  await saveDraft(entry, 'Je suis allé au cinéma hier.')
  await flushErrorRetestDraftWrites(); db.close(); await db.open()
  expect((await db.errors.get(entry.id))?.retestDraft).toMatchObject({ answer: 'Je suis allé au cinéma hier.', status: 'pending' })
  expect(await db.errorRetests.count()).toBe(0)
})

it('keeps legacy prompt-only records ungraded until the unit and reference are supplied', async () => {
  const base = await fixture()
  await db.errors.update(base.id, { sourceType: undefined, sourceId: undefined, original: 'Elle a partie.', correction: 'Elle est partie.', retestPrompt: 'Complétez : Elle ___ (partir, passé composé).' })
  const entry = (await db.errors.get(base.id))!
  const context = await saveDraft(entry, 'a parti')
  expect(context.policy).toBe('insufficient')
  expect(referenceErrorRetestGrading(context, 'est partie')).toBeUndefined()
  db.close(); await db.open()
  expect((await db.errors.get(base.id))?.correction).toBe('Elle est partie.')
  expect((await db.errors.get(base.id))?.retestDraft?.answer).toBe('a parti')
  expect(await db.errorRetests.count()).toBe(0)
})

it('does not create empty work when only reading records, but persists an explicitly cleared draft', async () => {
  const first = await fixture('first'); await fixture('second')
  await resolveErrorRetestContext(first)
  expect((await db.errors.toArray()).every((entry) => !entry.retestDraft)).toBe(true)
  await saveDraft(first, 'Mon essai', 'editing')
  await saveDraft(first, '', 'editing')
  await flushErrorRetestDraftWrites(); db.close(); await db.open()
  const saved = (await db.errors.toArray()).filter((entry) => entry.retestDraft)
  expect(saved).toHaveLength(1)
  expect(saved[0].retestDraft).toMatchObject({ answer: '', status: 'editing' })
})

it('retains the saved answer while discarding a stale context verdict', async () => {
  const entry = await fixture()
  const context = await saveDraft(entry, 'Mon essai')
  const saved = (await db.errors.get(entry.id))!.retestDraft!
  const changed = { ...context, binding: context.binding + '-updated' }
  expect(contextualDraft(changed, saved)).toMatchObject({ answer: saved.answer, status: 'editing', roundKey: context.roundKey, contextBinding: changed.binding })
  expect((await db.errors.get(entry.id))?.retestDraft).toEqual(saved)
})

it('starts a new retest round without importing the previous round status', async () => {
  const entry = await fixture()
  const context = await saveDraft(entry, 'Mon essai')
  const saved = (await db.errors.get(entry.id))!.retestDraft!
  const changed = { ...context, roundKey: context.roundKey + '-next' }
  expect(contextualDraft(changed, saved)).toMatchObject({ answer: saved.answer, status: 'editing', roundKey: changed.roundKey, contextBinding: context.binding })
  expect((await db.errors.get(entry.id))?.retestDraft).toEqual(saved)
})
