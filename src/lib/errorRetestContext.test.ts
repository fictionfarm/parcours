import 'fake-indexeddb/auto'
import { afterEach, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { createPlan } from '@/db/seed'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { mergeBackups } from '@/sync/protocol'
import { STUDY_UNITS } from '@/legacy/studyCatalog'
import { buildPracticeLearnerContext } from '@/lib/adaptivePractice'
import { selectLocalPracticeQuestions } from '@/lib/localPractice'
import { ensureCoreVerbs } from '@/lib/verbs'
import { exerciseAnswerBinding } from '@/lib/practiceResponses'
import { ensureEvidenceBackfill, recordErrorRetest, recordExerciseOutcome, recordManualError } from '@/lib/learningEvidence'
import { referenceErrorRetestGrading, resolveErrorRetestContext, type ErrorRetestContext } from './errorRetestContext'
import { flushErrorRetestDraftWrites, saveErrorRetestDraft } from './errorRetestPersistence'
import type { ErrorEntry, ExerciseGrading, ExerciseQuestion, VocabularyEntry } from '@/types/domain'

const databases: ParcoursDatabase[] = []
const makeDb = () => { const database = new ParcoursDatabase(`retest-source-${crypto.randomUUID()}`); databases.push(database); return database }
const now = '2026-09-04T10:00:00.000Z'
const due = '2026-09-05T10:00:00.000Z'
afterEach(async () => { await flushErrorRetestDraftWrites().catch(() => undefined); await Promise.all(databases.splice(0).map((d) => d.delete())) })
const error = (changes: Partial<ErrorEntry> = {}): ErrorEntry => ({ id: 'e1', original: 'Il viendra.', correction: 'Il viendrait.',
  category: 'mood', rule: '这份答案需要修正。', newExample: 'Il viendrait.', sourceDetached: false,
  nextRetestDate: '2026-09-05', status: 'pending', createdAt: now, updatedAt: now, ...changes })
const graded = (context: ErrorRetestContext, answer: string, correct = true): ExerciseGrading => ({
  method: 'deepseek', questionId: context.question.id, questionFingerprint: exerciseAnswerBinding(context.question), userAnswer: answer,
  verdict: correct ? 'correct' : 'incorrect', explanation: '单题核对结果。', correction: correct ? null : context.question.answer,
  model: 'deepseek-v4-pro', reviewedAt: due,
})
async function exercise(database: ParcoursDatabase, type: 'rewrite' | 'fill-blank' = 'rewrite') {
  const q: ExerciseQuestion = type === 'rewrite'
    ? { id: 'q1', type, prompt: '改为复合过去时：Hier, je vais au cinéma.', answer: 'Hier, je suis allé au cinéma.', options: [], acceptableAnswers: [], explanation: '动作使用复合过去时。', conceptKey: '复合过去时' }
    : { id: 'q1', type, prompt: '用现在时填空：Je ___ Camille.（s’appeler）', answer: "m'appelle", options: [], acceptableAnswers: [], explanation: '注意第一人称词尾。', conceptKey: 'être / avoir / s’appeler' }
  await database.sessions.add({ id: 's1', kind: 'practice', startedAt: now, lastActiveAt: now, activeSeconds: 0, status: 'active' })
  await database.exerciseSets.add({ id: 'set1', unitId: 'grammar-week-21', title: '原练习', instructions: '作答', level: 'B1', questions: [q], generator: 'local', createdAt: now })
  const result = await recordExerciseOutcome({ setId: 'set1', sessionId: 's1', question: q, answer: type === 'rewrite' ? 'Hier, je suis aller au cinéma.' : "m'appelles", correct: false, componentKey: q.conceptKey!, attemptedAt: now }, database)
  const entry = (await database.errors.get(result.errorId!))!
  return { entry, q }
}

it('recovers the actual exercise constraint and keeps valid word-order variants unscored until reviewed', async () => {
  const d = makeDb(); const { entry, q } = await exercise(d)
  const c = await resolveErrorRetestContext(entry, d)
  expect(c.policy).toBe('semantic'); expect(c.question.prompt).toBe(q.prompt)
  expect(referenceErrorRetestGrading(c, 'Je suis allé au cinéma hier.')).toBeUndefined()
  expect(referenceErrorRetestGrading(c, q.answer)?.verdict).toBe('correct')
  expect(await d.errorRetests.count()).toBe(0)
  expect((await d.errors.get(entry.id))?.nextRetestDate).toBe('2026-09-05')
})

it('keeps fill-blank retests as blank contents, never inserts a complete corrected sentence twice', async () => {
  const d = makeDb(); const { entry, q } = await exercise(d, 'fill-blank')
  const c = await resolveErrorRetestContext(entry, d)
  expect(entry.correction).toContain("Je m'appelle Camille")
  expect(c.question).toMatchObject({ prompt: q.prompt, type: 'fill-blank', answer: "m'appelle" })
  expect(referenceErrorRetestGrading(c, "m'appelle")?.verdict).toBe('correct')
  expect(referenceErrorRetestGrading(c, entry.correction)).toBeUndefined()
})

it('shows verb, tense and person as a closed target while accepting the existing subject variants', async () => {
  const d = makeDb(); await ensureCoreVerbs(d)
  await d.verbAttempts.add({ id: 'va', verbId: 'verb-prendre', tense: 'présent', person: 'je', prompt: 'je · prendre · présent', answer: 'prend', expected: 'prends', correct: false, attemptedAt: now })
  const c = await resolveErrorRetestContext(error({ sourceType: 'verb', sourceId: 'va', original: 'prend', correction: 'prends' }), d)
  expect(c.policy).toBe('closed'); expect(c.question.prompt).toContain('prendre'); expect(c.question.prompt).toContain('présent'); expect(c.question.prompt).toContain('je')
  expect(c.question.prompt).not.toContain('prends')
  expect(referenceErrorRetestGrading(c, 'je prends')?.verdict).toBe('correct')
  expect(referenceErrorRetestGrading(c, 'prend')?.verdict).toBe('incorrect')
})

it('retains the vocabulary target without revealing it through saved rules or examples', async () => {
  const d = makeDb()
  const word: VocabularyEntry = { id: 'v1', term: 'pourtant', meaning: '然而，可是', partOfSpeech: 'adv', genderOrConjugation: '', fixedPreposition: '', collocations: ['', ''], wordFamily: '', antonymOrConfusable: '', personalExample: 'Il est pourtant prêt.', register: 'neutral', topic: '', level: 'B1', source: '测试', isWritingChunk: false, epoch: 1, epochStartedAt: '2026-09-04', checkpointIndex: 0, nextReviewDate: '2026-09-05', status: 'learning', createdAt: now, updatedAt: now }
  await d.vocabulary.add(word)
  const entry = error({ sourceType: 'vocabulary', sourceId: word.id, correction: word.term, rule: '从语境主动调用 pourtant', newExample: word.personalExample })
  const c = await resolveErrorRetestContext(entry, d)
  expect(c.policy).toBe('closed'); expect(c.question.prompt).toContain('然而'); expect(c.question.prompt).not.toContain('pourtant')
  expect(referenceErrorRetestGrading(c, 'cependant')?.verdict).toBe('incorrect')
  await d.vocabulary.update(word.id, { meaning: 'pourtant：然而', recallPrompt: '请回忆 pourtant 这个转折副词。' })
  const bilingual = await resolveErrorRetestContext(entry, d)
  expect(bilingual.policy).toBe('closed')
  expect(bilingual.question.prompt).toContain('然而')
  expect(bilingual.question.prompt).not.toContain('pourtant')
  expect(referenceErrorRetestGrading(bilingual, 'pourtant')?.verdict).toBe('correct')
  expect((await d.vocabulary.get(word.id))?.meaning).toBe('pourtant：然而')
  await d.vocabulary.update(word.id, { meaning: 'pourtant：' })
  expect((await resolveErrorRetestContext(entry, d)).policy).toBe('insufficient')
  await d.vocabulary.update(word.id, { meaning: word.meaning })
  await d.vocabulary.update(word.id, { recallPrompt: '使用本课以 p 开头的转折副词。' })
  const guided = await resolveErrorRetestContext(entry, d)
  expect(guided.question.prompt).toContain('使用本课以 p 开头的转折副词。')
  expect(guided.binding).not.toBe(c.binding)
  expect(guided.question.prompt).not.toContain('pourtant')
  await d.vocabulary.update(word.id, { term: 'cependant' })
  expect((await resolveErrorRetestContext(entry, d)).policy).toBe('insufficient')
})

it('requires a verified immutable writing anchor and ignores later live-offset movement', async () => {
  const d = makeDb(); const body = 'Hier, je suis aller au cinéma.'
  await d.writingVersions.add({ id: 'wv', projectId: 'wp', kind: 'revision-language', sourceSnapshot: true, body, wordCount: 7, note: '批改原稿快照', createdAt: now })
  await d.writingCorrections.add({ id: 'wc', projectId: 'wp', versionId: 'wv', startOffset: 40, endOffset: 50, sourceStartOffset: 9, sourceEndOffset: 19,
    original: 'suis aller', replacement: 'suis allé', explanationZh: '修正过去分词。', category: 'tense', status: 'accepted', createdAt: now, updatedAt: now })
  const entry = error({ id: 'error-wc', sourceType: 'writing', sourceId: 'wp', original: 'suis aller', correction: 'suis allé' })
  const c = await resolveErrorRetestContext(entry, d)
  expect(c.policy).toBe('semantic'); expect(c.question.prompt).toContain('Hier, je 【suis aller】 au cinéma.'); expect(c.inputLabel).toContain('替换'); expect(c.question.answerUnit).toBe('fragment')
  await d.writingCorrections.update('wc', { sourceStartOffset: undefined, sourceEndOffset: undefined })
  expect((await resolveErrorRetestContext(entry, d)).policy).toBe('insufficient')
})

it('does not fabricate missing task conditions or listening targets from a saved answer', async () => {
  const d = makeDb()
  for (const entry of [error(), error({ sourceType: 'listening', sourceDetached: true }), error({ sourceType: 'exercise', sourceDetached: true })]) {
    const c = await resolveErrorRetestContext(entry, d)
    expect(c.policy).toBe('insufficient'); expect(referenceErrorRetestGrading(c, entry.correction)).toBeUndefined()
  }
})

it('uses an explicitly supplied original task to make a manual record actionable without guessing its rule', async () => {
  const d = makeDb(); const entry = error({ retestPrompt: '将这句改为条件式现在时：Il viendra.', retestAnswerUnit: 'sentence', retestAnswer: 'Il viendrait.' })
  const c = await resolveErrorRetestContext(entry, d)
  expect(c.policy).toBe('semantic'); expect(c.question.prompt).toContain('条件式现在时')
  expect(c.question.prompt).not.toContain(entry.correction)
  expect(referenceErrorRetestGrading(c, entry.correction)?.verdict).toBe('correct')
  const listening = await resolveErrorRetestContext(error({ sourceType: 'listening', sourceDetached: true, retestPrompt: '按原听写目标写出原词，不要改述。', retestAnswerUnit: 'target', retestAnswer: 'Il viendrait.' }), d)
  expect(listening.policy).toBe('closed')
})

it('requires the explicit answer unit and reference before supplementing a legacy materialized fill-blank record', async () => {
  const d = makeDb()
  const entry = error({ original: 'Je m’appelles Camille.', correction: 'Je m’appelle Camille.', retestPrompt: '填空：Je ___ Camille. 只写空格内容。' })
  expect((await resolveErrorRetestContext(entry, d)).policy).toBe('insufficient')
  expect((await resolveErrorRetestContext({ ...entry, retestAnswerUnit: 'fragment' }, d)).policy).toBe('insufficient')
  const c = await resolveErrorRetestContext({ ...entry, retestAnswerUnit: 'fragment', retestAnswer: 'm’appelle' }, d)
  expect(c.question).toMatchObject({ answerUnit: 'fragment', answer: 'm’appelle' })
  expect(referenceErrorRetestGrading(c, entry.correction)).toBeUndefined()
  expect(referenceErrorRetestGrading(c, 'm’appelle')?.verdict).toBe('correct')
  const revised = await resolveErrorRetestContext({ ...entry, retestAnswerUnit: 'sentence', retestAnswer: entry.correction }, d)
  expect(revised.binding).not.toBe(c.binding)
})

it('accepts the saved reviewed alternative in its original input unit without another model request', async () => {
  const d = makeDb(); const { entry, q } = await exercise(d)
  const attempt = (await d.exerciseAttempts.get(entry.sourceId!))!
  const correction = 'Je suis allé au cinéma hier.'
  const grading: ExerciseGrading = { method: 'deepseek', questionId: q.id, questionFingerprint: exerciseAnswerBinding(q), userAnswer: attempt.answer,
    verdict: 'incorrect', correction, explanation: '经核对需要修正。', reviewedAt: now, model: 'deepseek-v4-pro' }
  await d.exerciseAttempts.update(attempt.id, { grading })
  await d.errors.update(entry.id, { correction })
  const c = await resolveErrorRetestContext({ ...entry, correction }, d)
  expect(referenceErrorRetestGrading(c, correction)?.verdict).toBe('correct')
  expect(referenceErrorRetestGrading(c, q.answer)?.verdict).toBe('correct')
})

it('saves a pending variant across export, stale mirror merge, import and database reopen without changing debt or date', async () => {
  const d = makeDb(); await createPlan('2026-09-04', d, { currentLevel: 'B1' })
  const { entry } = await exercise(d); const c = await resolveErrorRetestContext(entry, d)
  const stale = await exportBackup(d)
  const draft = { version: 1 as const, roundKey: c.roundKey, contextBinding: c.binding, answer: 'Je suis allé au cinéma hier.', status: 'pending' as const, updatedAt: due }
  await saveErrorRetestDraft(entry.id, draft, d); await flushErrorRetestDraftWrites()
  const backup = validateBackup(await exportBackup(d)); const merged = mergeBackups(stale, backup, structuredClone(stale))
  expect(merged.conflicts).toEqual([]); await importBackup(merged.payload, d); d.close(); await d.open()
  expect((await d.errors.get(entry.id))?.retestDraft).toEqual(draft)
  expect((await d.errors.get(entry.id))?.nextRetestDate).toBe('2026-09-05')
  expect(await d.errorRetests.count()).toBe(0); expect((await d.skillStates.toArray()).some((s) => s.errorDebt === 1)).toBe(true)
})

it('commits one explicit semantic review per round, preserves idempotent retry, and reduces debt only on confirmed pass', async () => {
  const d = makeDb(); const { entry } = await exercise(d); const c = await resolveErrorRetestContext(entry, d); const answer = 'Je suis allé au cinéma hier.'
  const grading = graded(c, answer)
  await saveErrorRetestDraft(entry.id, { version: 1, roundKey: c.roundKey, contextBinding: c.binding, answer, status: 'pending', grading, updatedAt: due }, d)
  const input = { answer, grading, contextBinding: c.binding, submissionId: c.roundKey, attemptedAt: due }
  const [a, b] = await Promise.all([recordErrorRetest(entry, input, d), recordErrorRetest(entry, input, d)])
  expect(a.id).toBe(b.id); expect(await d.errorRetests.count()).toBe(1)
  expect((await d.errors.get(entry.id))?.status).toBe('passed'); expect((await d.errors.get(entry.id))?.retestDraft).toBeUndefined()
  expect((await d.skillStates.toArray()).every((s) => s.errorDebt === 0)).toBe(true)
  await expect(recordErrorRetest(entry, { ...input, answer: 'autre' }, d)).rejects.toThrow(/不同/)
})

it('defers a confirmed failure by three days, preserves debt and gives the next due round a different key', async () => {
  const d = makeDb(); const { entry } = await exercise(d); const c = await resolveErrorRetestContext(entry, d)
  const wrong = 'Hier, je suis aller au cinéma.'
  await recordErrorRetest(entry, { answer: wrong, grading: graded(c, wrong, false), contextBinding: c.binding, submissionId: c.roundKey, attemptedAt: due }, d)
  const next = (await d.errors.get(entry.id))!; const later = await resolveErrorRetestContext(next, d)
  expect(next.nextRetestDate).toBe('2026-09-08'); expect(later.roundKey).not.toBe(c.roundKey)
  expect((await d.skillStates.toArray()).some((s) => s.errorDebt === 1)).toBe(true)
  await expect(recordErrorRetest(next, { answer: later.question.answer, grading: graded(later, later.question.answer), contextBinding: later.binding, submissionId: later.roundKey, attemptedAt: due }, d)).rejects.toThrow(/未到期/)
  expect(await d.errorRetests.count()).toBe(1)
})

it('rejects stale source conditions and never embeds source-less errors as scorable retests', async () => {
  const d = makeDb(); const { entry, q } = await exercise(d); const c = await resolveErrorRetestContext(entry, d)
  await d.exerciseSets.update('set1', { questions: [{ ...q, prompt: '现在要求保持现在时。' }] })
  await expect(recordErrorRetest(entry, { answer: c.question.answer, grading: graded(c, c.question.answer), contextBinding: c.binding, submissionId: c.roundKey, attemptedAt: due }, d)).rejects.toThrow(/来源/)
  await recordManualError(error({ id: 'missing', category: 'tense' }), d)
  const unit = STUDY_UNITS.find((u) => u.id === 'grammar-week-21')!
  const context = await buildPracticeLearnerContext(unit, 10, d, { focusErrorIds: ['missing'], includeNotDue: true })
  expect(context.pendingErrors[0].retestQuestion).toBeUndefined()
  const questions = selectLocalPracticeQuestions(unit, { ...context, targetQuestionCount: 6 })
  expect(questions.every((item) => !item.retestErrorId)).toBe(true)
})

it('uses the same source-bound judgement in an embedded retest without adding duplicate error debt', async () => {
  const d = makeDb(); const { entry } = await exercise(d); const c = await resolveErrorRetestContext(entry, d)
  const q = { ...c.question, retestPolicy: 'semantic' as const, retestContextBinding: c.binding, retestRoundKey: c.roundKey }
  const answer = 'Je suis allé au cinéma hier.'; const grading = graded(c, answer)
  const result = await recordExerciseOutcome({ setId: 'embedded', sessionId: 's1', question: q, answer, correct: true, grading, submissionId: 'embedded-answer', componentKey: entry.componentKey!, attemptedAt: due }, d)
  expect(result.correct).toBe(true); expect(result.errorId).toBe(entry.id)
  expect(await d.errors.count()).toBe(1); expect((await d.errors.get(entry.id))?.status).toBe('passed')
  expect((await d.errorRetests.toArray())[0]).toMatchObject({ grading, submissionId: c.roundKey, contextBinding: c.binding })
  expect((await d.skillStates.toArray()).every((s) => s.errorDebt === 0)).toBe(true)
})

it('rejects old embedded prompts without the source binding and malformed backup provenance', async () => {
  const d = makeDb(); await createPlan('2026-09-04', d, { currentLevel: 'B1' })
  const { entry } = await exercise(d); const c = await resolveErrorRetestContext(entry, d)
  await expect(recordExerciseOutcome({ setId: 'embedded', sessionId: 's1', question: c.question, answer: c.question.answer, correct: true, grading: graded(c, c.question.answer), componentKey: entry.componentKey!, attemptedAt: due }, d)).rejects.toThrow(/缺少/)
  expect(await d.errorRetests.count()).toBe(0)
  const draft = { version: 1 as const, roundKey: c.roundKey, contextBinding: c.binding, answer: 'variante', status: 'pending' as const, grading: graded(c, 'variante'), updatedAt: due }
  await saveErrorRetestDraft(entry.id, draft, d)
  const backup = await exportBackup(d)
  const malformed = structuredClone(backup); malformed.data.errors[0].retestDraft!.roundKey = 'unrelated-round'
  expect(() => validateBackup(malformed)).toThrow(/复测草稿/)
})

it('does not turn an AI source snapshot into writing progress when rebuilding evidence', async () => {
  const d = makeDb()
  await d.writingVersions.add({ id: 'source-only', projectId: 'wp', kind: 'revision-language', sourceSnapshot: true, body: 'Mon texte est encore un brouillon.', wordCount: 6, note: '原稿快照', createdAt: now })
  await ensureEvidenceBackfill(d)
  expect((await d.evidenceEvents.toArray()).filter((event) => event.sourceId === 'source-only')).toHaveLength(0)
})
