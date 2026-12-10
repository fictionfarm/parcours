import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { buildEvidenceEvent, deriveSkillState, ensureEvidenceBackfill, evidenceEventId, recordEvidence, recordExerciseOutcome, recordErrorRetest, recordManualError } from '@/lib/learningEvidence'
import { referenceErrorRetestGrading, resolveErrorRetestContext } from '@/lib/errorRetestContext'
import type { ErrorRetestInput } from '@/lib/learningEvidence'
import type { ErrorEntry, ExerciseQuestion } from '@/types/domain'

const databases: ParcoursDatabase[] = []
const makeDb = () => {
  const database = new ParcoursDatabase(`evidence-${crypto.randomUUID()}`)
  databases.push(database)
  return database
}

async function retestInput(error: ErrorEntry, answer: string, attemptedAt: string, database: ParcoursDatabase): Promise<ErrorRetestInput> {
  const context = await resolveErrorRetestContext(error, database)
  // Blank-answer cases still provide a bound receipt so the eligibility guard,
  // rather than a missing-fixture error, is what the test exercises.
  const reference = referenceErrorRetestGrading(context, answer.trim() ? answer : context.question.answer)
  if (!reference) throw new Error('测试必须提供可客观核对的来源与目标。')
  return { answer, attemptedAt, contextBinding: context.binding, submissionId: context.roundKey,
    grading: { ...reference, userAnswer: answer.trim() } }
}

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()))
})

describe('learning evidence', () => {
  it('does not award mastery to assisted verb answers when rebuilding an imported archive', async () => {
    const database = makeDb()
    const base = { verbId: 'verb-test', tense: 'présent', person: 'je', prompt: 'je · être · présent', answer: 'suis', expected: 'suis', correct: true, attemptedAt: '2026-10-09T10:00:00.000Z' }
    await database.verbAttempts.bulkAdd([{ ...base, id: 'guided', assisted: true }, { ...base, id: 'legacy' }])
    await ensureEvidenceBackfill(database)
    const events = await database.evidenceEvents.toArray()
    expect(events.filter((event) => event.sourceTable === 'verbAttempts').map((event) => event.sourceId)).toEqual(['legacy'])
    expect(await database.verbAttempts.count()).toBe(2)
  })
  it('uses stable event ids so the same source cannot double count', () => {
    const input = { kind: 'exercise-correct' as const, sourceTable: 'exerciseAttempts' as const, sourceId: 'a1', componentKey: 'Subjonctif' }
    expect(evidenceEventId(input)).toBe(evidenceEventId(input))
  })

  it('reduces error debt only after a successful retest', () => {
    const wrong = buildEvidenceEvent({ kind: 'exercise-error', domain: 'grammar', componentKey: 'subjonctif', contribution: 0.08, errorDebtDelta: 1, occurredAt: '2026-07-20T10:00:00.000Z', sourceTable: 'exerciseAttempts', sourceId: 'a1', summary: '错答' })
    const repaired = buildEvidenceEvent({ kind: 'error-retest-passed', domain: 'grammar', componentKey: 'subjonctif', contribution: 0.8, errorDebtDelta: -1, occurredAt: '2026-07-21T10:00:00.000Z', sourceTable: 'errorRetests', sourceId: 'r1', summary: '通过复测' })
    expect(deriveSkillState('grammar', 'subjonctif', [wrong]).errorDebt).toBe(1)
    expect(deriveSkillState('grammar', 'subjonctif', [wrong, repaired]).errorDebt).toBe(0)
  })

  it('atomically writes a wrong exercise answer into attempts, errors and evidence', async () => {
    const database = makeDb()
    await database.sessions.add({ id: 's1', kind: 'practice', startedAt: '2026-07-20T10:00:00.000Z', lastActiveAt: '2026-07-20T10:00:00.000Z', activeSeconds: 0, status: 'active' })
    await database.exerciseSets.add({ id: 'set1', unitId: 'u1', title: 'Test', instructions: 'Test', level: 'A1', generator: 'local', createdAt: '2026-07-20T10:00:00.000Z', questions: [] })
    const question: ExerciseQuestion = { id: 'q1', type: 'fill-blank', prompt: 'Je ___ aime pas.', options: [], answer: "n'", acceptableAnswers: [], explanation: "元音前 ne 省音为 n'。", fingerprint: 'fp1', conceptKey: 'negation' }
    await database.exerciseSets.update('set1', { questions: [question] })
    const attempt = await recordExerciseOutcome({ setId: 'set1', sessionId: 's1', question, answer: 'ne', correct: false, componentKey: 'negation', attemptedAt: '2026-07-20T10:01:00.000Z' }, database)
    expect(await database.exerciseAttempts.count()).toBe(1)
    expect(await database.errors.where('sourceId').equals(attempt.id).count()).toBe(1)
    expect(await database.errors.where('sourceId').equals(attempt.id).first()).toMatchObject({
      original: 'Je ne aime pas.',
      correction: "Je n'aime pas.",
    })
    expect((await database.skillStates.get('grammar:negation'))?.errorDebt).toBe(1)
  })

  it('a successful retest closes the error and contracts its debt', async () => {
    const database = makeDb()
    await database.sessions.add({ id: 's1', kind: 'practice', startedAt: '2026-07-20T10:00:00.000Z', lastActiveAt: '2026-07-20T10:00:00.000Z', activeSeconds: 0, status: 'active' })
    await database.exerciseSets.add({ id: 'set1', unitId: 'u1', title: 'Test', instructions: 'Test', level: 'A1', generator: 'local', createdAt: '2026-07-20T10:00:00.000Z', questions: [] })
    const question: ExerciseQuestion = { id: 'q1', type: 'fill-blank', prompt: 'Il faut que tu ___ ici.', options: [], answer: 'viennes', acceptableAnswers: [], explanation: 'Il faut que exige le subjonctif.', conceptKey: 'subjonctif' }
    await database.exerciseSets.update('set1', { questions: [question] })
    const attempt = await recordExerciseOutcome({ setId: 'set1', sessionId: 's1', question, answer: 'viens', correct: false, componentKey: 'subjonctif', attemptedAt: '2026-07-20T10:01:00.000Z' }, database)
    const error = await database.errors.get(attempt.errorId!)
    expect(error?.correction).toBe('Il faut que tu viennes ici.')
    await recordErrorRetest(error!, await retestInput(error!, 'viennes', '2026-07-21T10:00:00.000Z', database), database)
    expect((await database.errors.get(error!.id))?.status).toBe('passed')
    expect((await database.skillStates.get('grammar:subjonctif'))?.errorDebt).toBe(0)
    expect(await database.errorRetests.where('errorId').equals(error!.id).first()).toMatchObject({
      answer: 'viennes',
      passed: true,
    })
  })

  it('reuses the original error during practice retests without duplicating debt', async () => {
    const database = makeDb()
    await database.sessions.add({ id: 's-retest', kind: 'practice', startedAt: '2026-07-25T10:00:00.000Z', lastActiveAt: '2026-07-25T10:00:00.000Z', activeSeconds: 0, status: 'active' })
    await database.exerciseSets.add({ id: 'set-retest', unitId: 'u1', title: 'Retest', instructions: 'Retest', level: 'B1', generator: 'local', createdAt: '2026-07-25T10:00:00.000Z', questions: [] })
    const error: ErrorEntry = {
      retestPrompt: '修正从句动词，按原句式写出指定完整句：Je doute qu’il a raison.', retestAnswerUnit: 'target', retestAnswer: 'Je doute qu’il ait raison.',
      id: 'embedded-error', original: 'Je doute qu’il a raison.', correction: 'Je doute qu’il ait raison.',
      category: 'mood', componentKey: 'subjonctif', rule: 'douter que 触发虚拟式。', newExample: 'Je doute qu’il vienne.',
      sourceType: 'exercise', nextRetestDate: '2026-07-25', status: 'pending', sourceDetached: false,
      createdAt: '2026-07-24T10:00:00.000Z', updatedAt: '2026-07-24T10:00:00.000Z',
    }
    await recordManualError(error, database)
    const firstContext = await resolveErrorRetestContext(error, database)
    const question: ExerciseQuestion = { ...firstContext.question, retestPolicy: 'closed',
      retestContextBinding: firstContext.binding, retestRoundKey: firstContext.roundKey }
    await database.exerciseSets.update('set-retest', { questions: [question] })

    const wrongAttempt = await recordExerciseOutcome({
      setId: 'set-retest', sessionId: 's-retest', question, answer: error.original, correct: false,
      grading: referenceErrorRetestGrading(firstContext, error.original),
      componentKey: 'subjonctif', retestErrorId: error.id, attemptedAt: '2026-07-25T10:01:00.000Z',
    }, database)

    expect(wrongAttempt.errorId).toBe(error.id)
    expect(await database.errors.count()).toBe(1)
    expect((await database.skillStates.get('grammar:subjonctif'))?.errorDebt).toBe(1)
    expect((await database.errors.get(error.id))?.nextRetestDate).toBe('2026-07-28')

    const nextError = (await database.errors.get(error.id))!
    const nextContext = await resolveErrorRetestContext(nextError, database)
    const nextQuestion = { ...nextContext.question, retestPolicy: 'closed' as const,
      retestContextBinding: nextContext.binding, retestRoundKey: nextContext.roundKey }
    expect(nextQuestion.retestRoundKey).not.toBe(question.retestRoundKey)
    await database.exerciseSets.update('set-retest', { questions: [nextQuestion] })
    const nextGrading = referenceErrorRetestGrading(nextContext, error.correction)!
    const passedAttempt = await recordExerciseOutcome({
      setId: 'set-retest', sessionId: 's-retest', question: nextQuestion, answer: error.correction, correct: true, grading: nextGrading,
      componentKey: 'subjonctif', retestErrorId: error.id, attemptedAt: '2026-07-28T10:01:00.000Z',
    }, database)

    expect(passedAttempt.correct).toBe(true)
    expect(await database.errors.count()).toBe(1)
    expect((await database.errors.get(error.id))?.status).toBe('passed')
    expect(await database.errorRetests.where('errorId').equals(error.id).count()).toBe(2)
    expect((await database.skillStates.get('grammar:subjonctif'))?.errorDebt).toBe(0)
    await expect(recordExerciseOutcome({
      setId: 'set-retest', sessionId: 's-retest', question: nextQuestion, answer: error.correction, correct: true, grading: nextGrading,
      componentKey: 'subjonctif', retestErrorId: error.id, attemptedAt: '2026-07-28T10:02:00.000Z',
    }, database)).rejects.toThrow(/已经关闭/)
    expect(await database.exerciseAttempts.count()).toBe(2)
    expect(await database.errorRetests.where('errorId').equals(error.id).count()).toBe(2)
  })

  it('atomically writes a manual error and its terrain debt evidence', async () => {
    const database = makeDb()
    const cases: Array<{ id: string; sourceType?: ErrorEntry['sourceType']; domain: 'grammar' | 'vocabulary' | 'listening' }> = [
      { id: 'manual-grammar-error', domain: 'grammar' },
      { id: 'manual-vocabulary-error', sourceType: 'vocabulary', domain: 'vocabulary' },
      { id: 'manual-listening-error', sourceType: 'listening', domain: 'listening' },
    ]
    for (const item of cases) {
      const error: ErrorEntry = {
        id: item.id, original: 'Il faut que tu viens.', correction: 'Il faut que tu viennes.',
        category: 'mood', componentKey: 'mood', rule: 'Il faut que 要求虚拟式。', newExample: 'Il faut que je fasse attention.',
        sourceType: item.sourceType, nextRetestDate: '2026-07-20', status: 'pending', sourceDetached: false,
        createdAt: '2026-07-20T10:00:00.000Z', updatedAt: '2026-07-20T10:00:00.000Z',
      }
      await recordManualError(error, database)
      expect(await database.errors.get(error.id)).toEqual(error)
      expect(await database.evidenceEvents.where('sourceId').equals(error.id).count()).toBe(1)
      expect((await database.skillStates.get(`${item.domain}:mood`))?.errorDebt).toBe(1)
    }
  })

  it('closes legacy manual error debt against its original category key', async () => {
    const database = makeDb()
    const error: ErrorEntry = {
      retestPrompt: '修正 aller 的虚拟式及省音，按原句式写出指定完整句：Il faut que je vais.', retestAnswerUnit: 'target', retestAnswer: 'Il faut que j’aille.',
      id: 'legacy-manual-error', original: 'Il faut que je vais.', correction: 'Il faut que j’aille.',
      category: 'mood', rule: 'Il faut que 要求虚拟式。', newExample: 'Il faut que nous soyons prêts.',
      nextRetestDate: '2026-07-21', status: 'pending', sourceDetached: false,
      createdAt: '2026-07-20T10:00:00.000Z', updatedAt: '2026-07-20T10:00:00.000Z',
    }
    await database.errors.add(error)
    await recordEvidence({ kind: 'exercise-error', domain: 'grammar', componentKey: 'mood', contribution: 0, errorDebtDelta: 1, occurredAt: error.createdAt, sourceTable: 'errors', sourceId: error.id, summary: '手动记录错误' }, database)
    await recordErrorRetest(error, await retestInput(error, 'Il faut que j’aille.', '2026-07-21T10:00:00.000Z', database), database)
    expect((await database.skillStates.get('grammar:mood'))?.errorDebt).toBe(0)
  })

  it('rejects blank and early retests without closing the error', async () => {
    const database = makeDb()
    const error: ErrorEntry = {
      retestPrompt: '修正 aller 的现在时第一人称，按原句式写出指定完整句：Je va.', retestAnswerUnit: 'target', retestAnswer: 'Je vais.',
      id: 'future-error', original: 'Je va.', correction: 'Je vais.', category: 'tense',
      rule: 'aller 的 je 变位是 vais。', newExample: 'Je vais au travail.', nextRetestDate: '2026-07-26',
      status: 'pending', sourceDetached: false, createdAt: '2026-07-25T10:00:00.000Z', updatedAt: '2026-07-25T10:00:00.000Z',
    }
    await database.errors.add(error)

    await expect(recordErrorRetest(error, await retestInput(error, '   ', '2026-07-26T10:00:00.000Z', database), database)).rejects.toThrow(/不能为空/)
    await expect(recordErrorRetest(error, await retestInput(error, 'Je vais.', '2026-07-25T10:00:00.000Z', database), database)).rejects.toThrow(/尚未到期/)
    expect(await database.errorRetests.count()).toBe(0)
    expect((await database.errors.get(error.id))?.status).toBe('pending')
  })

  it('persists the actual wrong answer so a failed retest can be replayed', async () => {
    const database = makeDb()
    const error: ErrorEntry = {
      retestPrompt: '修正 aller 的现在时第一人称，按原句式写出指定完整句：Je va.', retestAnswerUnit: 'target', retestAnswer: 'Je vais.',
      id: 'due-error', original: 'Je va.', correction: 'Je vais.', category: 'tense',
      rule: 'aller 的 je 变位是 vais。', newExample: 'Je vais au travail.', nextRetestDate: '2026-07-25',
      status: 'pending', sourceDetached: false, createdAt: '2026-07-24T10:00:00.000Z', updatedAt: '2026-07-24T10:00:00.000Z',
    }
    await database.errors.add(error)

    const retest = await recordErrorRetest(error, await retestInput(error, 'Je va.', '2026-07-25T10:00:00.000Z', database), database)
    expect(retest).toMatchObject({ answer: 'Je va.', passed: false, nextRetestDate: '2026-07-28' })
    expect(await database.errorRetests.get(retest.id)).toEqual(retest)
    expect((await database.errors.get(error.id))?.status).toBe('pending')
  })

  it('derives correctness inside the transaction and rejects a stale duplicate submission', async () => {
    const database = makeDb()
    const error: ErrorEntry = {
      retestPrompt: '修正 aller 的现在时第一人称，按原句式写出指定完整句：Je va.', retestAnswerUnit: 'target', retestAnswer: 'Je vais.',
      id: 'atomic-retest', original: 'Je va.', correction: 'Je vais.', category: 'tense',
      rule: 'aller 的 je 变位是 vais。', newExample: 'Je vais au travail.', nextRetestDate: '2026-07-25',
      status: 'pending', sourceDetached: false, createdAt: '2026-07-24T10:00:00.000Z', updatedAt: '2026-07-24T10:00:00.000Z',
    }
    await database.errors.add(error)

    const first = await recordErrorRetest(error, await retestInput(error, 'JE VAIS !', '2026-07-25T10:00:00.000Z', database), database)
    expect(first.passed).toBe(true)
    await expect(recordErrorRetest(error, await retestInput(error, 'Je vais.', '2026-07-25T10:00:01.000Z', database), database)).rejects.toThrow(/不同/)
    expect(await database.errorRetests.where('errorId').equals(error.id).count()).toBe(1)
  })

  it('keeps one canonical error-debt event across repeated startup backfills', async () => {
    const database = makeDb()
    await database.sessions.add({ id: 's1', kind: 'practice', startedAt: '2026-07-20T10:00:00.000Z', lastActiveAt: '2026-07-20T10:00:00.000Z', activeSeconds: 0, status: 'active' })
    await database.exerciseSets.add({ id: 'set1', unitId: 'u1', title: 'Test', instructions: 'Test', level: 'A1', generator: 'local', createdAt: '2026-07-20T10:00:00.000Z', questions: [] })
    const question: ExerciseQuestion = { id: 'q1', type: 'fill-blank', prompt: 'Il faut que tu ___ ici.', options: [], answer: 'viennes', acceptableAnswers: [], explanation: 'Il faut que 要求虚拟式。', conceptKey: 'subjonctif', fingerprint: 'subjonctif-viennes' }
    await database.exerciseSets.update('set1', { questions: [question] })
    await recordExerciseOutcome({ setId: 'set1', sessionId: 's1', question, answer: 'viens', correct: false, componentKey: 'subjonctif', attemptedAt: '2026-07-20T10:01:00.000Z' }, database)
    await ensureEvidenceBackfill(database)
    await ensureEvidenceBackfill(database)
    expect(await database.evidenceEvents.where('kind').equals('exercise-error').count()).toBe(1)
    expect((await database.skillStates.get('grammar:subjonctif'))?.errorDebt).toBe(1)
  })

  it('repairs legacy default word-order labels from the stored grammar concept', async () => {
    const database = makeDb()
    await database.errors.bulkAdd([
      {
        id: 'legacy-article', original: "C'est un amie.", correction: "C'est une amie.",
        category: 'word-order', componentKey: '定冠词与不定冠词', rule: '首次提到使用不定冠词。',
        newExample: "C'est une collègue.", nextRetestDate: '2026-07-25', status: 'pending',
        sourceDetached: false, createdAt: '2026-07-24T10:00:00.000Z', updatedAt: '2026-07-24T10:00:00.000Z',
      },
      {
        id: 'legacy-conjugation', original: 'Paul et Léa est français.', correction: 'Paul et Léa sont français.',
        category: 'word-order', componentKey: 'être / avoir / s’appeler', rule: '第三人称复数变位。',
        newExample: 'Ils sont étudiants.', nextRetestDate: '2026-07-25', status: 'pending',
        sourceDetached: false, createdAt: '2026-07-24T10:01:00.000Z', updatedAt: '2026-07-24T10:01:00.000Z',
      },
    ])

    await ensureEvidenceBackfill(database)

    expect(await database.errors.get('legacy-article')).toMatchObject({ category: 'article-gender' })
    expect(await database.errors.get('legacy-conjugation')).toMatchObject({ category: 'tense' })
  })

  it('removes legacy self-reported grammar events during startup backfill', async () => {
    const database = makeDb()
    await database.grammar.add({
      id: 'grammar-1', grammarKey: 'subjonctif', title: '虚拟语气', rule: '从句触发虚拟式。', contrast: '', level: 'B1',
      controlledCorrect: 4, controlledTotal: 5, transformations: [], personalExamples: [],
      writingUsageCount: 0, writingVerified: false, rationale: '',
      updatedAt: '2026-07-20T10:00:00.000Z',
    })
    await recordEvidence({
      kind: 'grammar-evidence', domain: 'grammar', componentKey: 'subjonctif', contribution: 1,
      occurredAt: '2026-07-20T10:00:00.000Z', sourceTable: 'grammar', sourceId: 'grammar-1',
      eventKey: 'revision-1', summary: '保存语法证据',
    }, database)
    await ensureEvidenceBackfill(database)
    const events = await database.evidenceEvents.where('sourceId').equals('grammar-1').toArray()
    expect(events).toHaveLength(0)
    expect(await database.skillStates.get('grammar:subjonctif')).toBeUndefined()
  })
})

it('serializes duplicate stable submissions without duplicating attempts or debt, while legacy calls remain separate', async () => {
  const database = makeDb()
  const question: ExerciseQuestion = { id: 'q-idempotent', type: 'multiple-choice', prompt: 'Je ___ ici.', options: ['suis', 'est'], answer: 'suis', acceptableAnswers: [], explanation: 'Sujet je.', conceptKey: 'etre' }
  const input = { setId: 'set-idempotent', sessionId: 's1', question, answer: 'est', correct: false, componentKey: 'etre', submissionId: 'practice:set-idempotent:q-idempotent' }
  const [first, duplicate] = await Promise.all([recordExerciseOutcome(input, database), recordExerciseOutcome(input, database)])
  expect(first.id).toBe(duplicate.id)
  expect(await database.exerciseAttempts.count()).toBe(1); expect(await database.errors.count()).toBe(1)
  expect((await database.skillStates.get('grammar:etre'))?.errorDebt).toBe(1)
  await expect(recordExerciseOutcome({ ...input, answer: 'suis', correct: true }, database)).rejects.toThrow(/不同/)
  await recordExerciseOutcome({ ...input, submissionId: undefined }, database)
  expect(await database.exerciseAttempts.count()).toBe(2)
})

it('requires a review receipt to bind the exact question and submitted answer before writing evidence', async () => {
  const database = makeDb()
  const { exerciseAnswerBinding } = await import('./practiceResponses')
  const question: ExerciseQuestion = { id: 'review-q', type: 'rewrite', prompt: 'Présentez votre profession.', options: [], answer: 'Je suis professeur.', acceptableAnswers: [], explanation: 'Présentez-vous.' }
  const grading = { method: 'deepseek' as const, questionId: question.id, questionFingerprint: exerciseAnswerBinding(question), userAnswer: 'Je suis enseignante.', verdict: 'correct' as const, explanation: 'Cette réponse convient.', correction: null, model: 'deepseek-v4-pro', reviewedAt: new Date().toISOString() }
  const input = { setId: 'review-set', sessionId: 's1', question, answer: grading.userAnswer, correct: true, componentKey: 'profession', grading, submissionId: 'stable-review' }
  await expect(recordExerciseOutcome({ ...input, answer: 'Elle sont professeur.' }, database)).rejects.toThrow(/不一致/)
  await expect(recordExerciseOutcome({ ...input, question: { ...question, prompt: 'Autre question' } }, database)).rejects.toThrow(/不一致/)
  expect(await database.exerciseAttempts.count()).toBe(0)
  expect(await recordExerciseOutcome(input, database)).toMatchObject({ correct: true, grading })
  expect(await database.errors.count()).toBe(0)
})

it('rejects runtime retests without receipts rather than closing source-less debt', async () => {
  const database = makeDb()
  const error: ErrorEntry = {
    id: 'no-receipt-error', original: 'Je va.', correction: 'Je vais.', category: 'tense',
    rule: '修正动词。', newExample: 'Je vais au travail.', sourceDetached: false,
    nextRetestDate: '2026-07-25', status: 'pending', createdAt: '2026-07-24T10:00:00.000Z', updatedAt: '2026-07-24T10:00:00.000Z',
  }
  await recordManualError(error, database)
  const context = await resolveErrorRetestContext(error, database)
  expect(context.policy).toBe('insufficient')
  const evidenceCount = await database.evidenceEvents.count()
  const bareInput = { answer: error.correction, attemptedAt: '2026-07-25T10:00:00.000Z' } as ErrorRetestInput
  await expect(recordErrorRetest(error, bareInput, database)).rejects.toThrow(/来源|凭据|核对/)
  await expect(recordExerciseOutcome({
    setId: 'legacy-embedded', sessionId: 's1', question: context.question, answer: error.correction, correct: true,
    componentKey: 'tense', attemptedAt: '2026-07-25T10:00:00.000Z',
  }, database)).rejects.toThrow(/来源|凭据|核对/)
  expect(await database.errorRetests.count()).toBe(0)
  expect(await database.exerciseAttempts.count()).toBe(0)
  expect(await database.evidenceEvents.count()).toBe(evidenceCount)
  expect(await database.errors.get(error.id)).toEqual(error)
  expect((await database.skillStates.get('grammar:tense'))?.errorDebt).toBe(1)
})
