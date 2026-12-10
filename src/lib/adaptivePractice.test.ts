import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ParcoursDatabase } from '@/db/db'
import { buildPracticeLearnerContext, createQuestionFingerprint, deriveDiagnosticPlacement, normalizeFrenchAnswer, promptSimilarity, reconcileCompletedDiagnosticTask, recordDiagnosticPlacement, targetedGrammarPracticeWeekId, targetQuestionsForDuration, validateQuestionQuality } from '@/lib/adaptivePractice'
import { createPlan } from '@/db/seed'
import type { ExerciseQuestion, StudyUnit } from '@/types/domain'

const base: ExerciseQuestion = {
  id: 'q1', type: 'multiple-choice', prompt: 'Je ___ étudiant.', options: ['suis', 'es', 'est', 'sommes'],
  answer: 'suis', acceptableAnswers: [], explanation: '主语 je 搭配 être 的第一人称单数 suis。', conceptKey: 'etre-present',
}

const databases: ParcoursDatabase[] = []
const makeDb = () => {
  const database = new ParcoursDatabase(`adaptive-${crypto.randomUUID()}`)
  databases.push(database)
  return database
}

const unit: StudyUnit = {
  id: 'grammar-week-test', kind: 'grammar', title: '虚拟式', level: 'B1', description: '测试',
  objectives: ['迁移'], concepts: ['subjonctif'], sourceResourceIds: [], weekIds: [12],
}

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()))
})

describe('adaptive practice quality', () => {
  it('keeps targeted repair out of the fixed W1/W2 diagnostic units', () => {
    expect(targetedGrammarPracticeWeekId(1)).toBe(3)
    expect(targetedGrammarPracticeWeekId(2, { currentLevel: 'A2', placementStartWeek: 11 })).toBe(11)
    expect(targetedGrammarPracticeWeekId(21, { currentLevel: 'B1', placementStartWeek: 21 })).toBe(21)
  })

  it('preserves the legacy duration mapping for callers without an explicit question count', () => {
    expect(targetQuestionsForDuration(15)).toBe(6)
    expect(targetQuestionsForDuration(30)).toBe(12)
    expect(targetQuestionsForDuration(45)).toBe(18)
  })

  it.each([6, 25, 50, 75])('takes explicit %i questions independently of duration and retains legacy callers', async (questionCount) => {
    const database = makeDb()
    const context = await buildPracticeLearnerContext(unit, 15, database, { questionCount, scope: 'level' })
    expect(context).toMatchObject({ targetQuestionCount: questionCount, durationMinutes: 15, scope: 'level' })
    expect((await buildPracticeLearnerContext(unit, 15, database)).targetQuestionCount).toBe(6)
  })

  it('fingerprints canonical question content and detects semantic repetition', () => {
    expect(createQuestionFingerprint(base)).toBe(createQuestionFingerprint({ ...base, prompt: '  Je ___ étudiant.  ' }))
    expect(promptSimilarity('Je suis étudiant à Paris', 'Je suis étudiant à Lyon')).toBeGreaterThan(0.6)
    expect(promptSimilarity('改为否定句：Il parle français avec sa voisine.', '请改写为否定句：Il parle français avec sa voisine.')).toBe(1)
    expect(promptSimilarity('改为否定句：Il parle français avec sa voisine.', '请改写为否定句：Nous préparons le dîner pour nos amis.')).toBeLessThan(0.5)
    expect(promptSimilarity('用复合过去时改写：Elle travaille à Lyon.', '用未完成过去时改写：Elle travaille à Lyon.')).toBe(0)
    expect(promptSimilarity('Réécrivez au passé composé : Elle travaille à Lyon.', 'Réécrivez à l’imparfait : Elle travaille à Lyon.')).toBe(0)
    expect(promptSimilarity('改为肯定句：Il parle français.', '改为否定句：Il parle français.')).toBe(0)
    expect(promptSimilarity('把肯定句改成否定句：Il parle.', '改成否定句：Il parle.')).toBe(1)
    expect(promptSimilarity('用复合过去时替换未完成过去时：Il parle.', '用未完成过去时替换复合过去时：Il parle.')).toBe(0)
    expect(promptSimilarity('用复合过去时代替未完成过去时：Il parle.', '把未完成过去时改为复合过去时：Il parle.')).toBe(1)
    expect(promptSimilarity('Remplacez le passé composé par l’imparfait : Il parle.', 'Réécrivez à l’imparfait : Il parle.')).toBe(1)
    expect(promptSimilarity('Remplacez le passé composé par l’imparfait : Il parle.', 'Remplacez l’imparfait par le passé composé : Il parle.')).toBe(0)
    expect(promptSimilarity('请改写肯定和否定：Il parle.', '改写：Il parle.')).toBe(1)
    expect(promptSimilarity('', '')).toBe(1)
    expect(promptSimilarity('', 'bonjour')).toBe(0)
    expect(normalizeFrenchAnswer('  L’ÉTÉ, oui ! ')).toBe("l'été oui")
  })

  it('blocks the reported ne versus n apostrophe error before presentation', () => {
    const result = validateQuestionQuality({
      ...base, prompt: 'Je ___ aime pas le français.', options: ['ne', "n'", 'pas', 'non'], answer: 'ne',
    }, { recentFingerprints: [], recentPrompts: [] })
    expect(result.valid).toBe(false)
    expect(result.issues.join(' ')).toMatch(/省音/)
  })

  it('rejects the observed décider infinitive error on the client, while preserving the corrected question', () => {
    const question: ExerciseQuestion = { ...base, prompt: 'L’année dernière, ils ___ déménager à Lyon.', options: ['ont décidé', 'décidaient', 'décident', 'décideront'], answer: 'ont décidé' }
    const context = { recentFingerprints: [], recentPrompts: [] }
    expect(validateQuestionQuality(question, context)).toMatchObject({ valid: false, issues: [expect.stringContaining('缺少介词')] })
    expect(validateQuestionQuality({ ...question, prompt: 'L’année dernière, ils ___ de déménager à Lyon.' }, context).valid).toBe(true)
  })

  it.each([
    ['Je ___ hais pas mon voisin.', 'ne'],
    ['___ haricot est vert.', 'le'],
    ['___ yaourt est frais.', 'le'],
    ['___ onze est son numéro.', 'le'],
    ['Il y a plus ___ onze personnes.', 'de'],
    ['___ oui a gagné.', 'le'],
    ['___ ouistiti grimpe.', 'le'],
  ])('shares the conservative elision boundary without rejecting %s', (prompt, answer) => {
    const result = validateQuestionQuality({ ...base, type: 'fill-blank', prompt, answer, options: [], acceptableAnswers: [] }, { recentFingerprints: [], recentPrompts: [] })
    expect(result.valid).toBe(true)
  })

  it.each([
    ['Je ___ souvent à Lyon.', 'allais', false],
    ['J’___ souvent à Lyon.', 'allais', true],
    ['___ arbre est grand.', 'le', false],
    ['Je ___ étudiant.', 'suis', true],
  ])('keeps actual vowel boundary checks for %s', (prompt, answer, valid) => {
    expect(validateQuestionQuality({ ...base, type: 'fill-blank', prompt, answer, options: [], acceptableAnswers: [] }, { recentFingerprints: [], recentPrompts: [] }).valid).toBe(valid)
  })

  it('blocks exact history repeats and explanations without Chinese', () => {
    const fingerprint = createQuestionFingerprint(base)
    const result = validateQuestionQuality({ ...base, explanation: 'Je requires suis.' }, { recentFingerprints: [fingerprint], recentPrompts: [] })
    expect(result.issues).toContain('与历史题目重复')
    expect(result.issues).toContain('解释必须包含中文')
  })

  it('rejects ambiguous choice questions and near-duplicate prompts', () => {
    const result = validateQuestionQuality({
      ...base, prompt: 'Je suis étudiant à Paris.', options: ['suis', 'suis', 'est'], answer: 'sommes',
    }, { recentFingerprints: [], recentPrompts: ['Je suis étudiant à Paris.'] })
    expect(result.valid).toBe(false)
    expect(result.issues).toEqual(expect.arrayContaining([
      '与近期题目过于相似', '选择题必须有四个不同选项', '答案必须唯一存在于选项中', '选择题必须使用单空格语境',
    ]))
  })

  it('accepts a non-choice production question without an elision risk', () => {
    const result = validateQuestionQuality({
      ...base, type: 'rewrite', prompt: 'Transformez : Je viens.', options: [], answer: 'Il faut que je vienne.', explanation: '这里把陈述句转换为虚拟式从句。',
    }, { recentFingerprints: [], recentPrompts: [] })
    expect(result.valid).toBe(true)
  })

  it('builds a learner context from weak skills, history and matching errors', async () => {
    const database = makeDb()
    await database.skillStates.bulkAdd([
      { id: 'grammar:subjonctif', domain: 'grammar', label: '虚拟式', mastery: 0.42, confidence: 0.5, attempts: 6, correctAttempts: 3, evidenceCount: 5, errorDebt: 2, nextReviewDate: '2026-07-20', updatedAt: '2026-07-20T00:00:00.000Z' },
      { id: 'grammar:unrelated', domain: 'grammar', label: '无关能力', mastery: 0.9, confidence: 0.9, attempts: 10, correctAttempts: 9, evidenceCount: 10, errorDebt: 0, updatedAt: '2026-07-20T00:00:00.000Z' },
    ])
    await database.exerciseSets.add({ id: 'set-old', unitId: unit.id, title: '旧题', instructions: '测试', level: 'B1', generator: 'local', createdAt: '2026-07-19T00:00:00.000Z', questions: [{ ...base, fingerprint: 'known-fingerprint' }] })
    await database.errors.add({ id: 'error-1', original: 'Il faut que je vais.', category: 'mood', correction: 'Il faut que j’aille.', rule: '虚拟式', componentKey: 'subjonctif', newExample: 'Je veux qu’il vienne.', sourceDetached: false, nextRetestDate: '2026-07-20', status: 'pending', createdAt: '2026-07-19T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z' })
    await database.errors.add({ id: 'error-future', original: 'Il faut que je viens.', category: 'mood', correction: 'Il faut que je vienne.', rule: '虚拟式', componentKey: 'subjonctif', newExample: 'Je veux qu’il parte.', sourceDetached: false, nextRetestDate: '2099-01-01', status: 'pending', createdAt: '2026-07-19T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z' })

    const context = await buildPracticeLearnerContext(unit, 15, database)
    expect(context.targetQuestionCount).toBe(6)
    expect(context.skillStates.map((state) => state.id)).toEqual(['grammar:subjonctif'])
    expect(context.recentFingerprints).toContain('known-fingerprint')
    expect(context.pendingErrors).toHaveLength(1)
    expect(context.pendingErrors[0]).toMatchObject({ id: 'error-1', nextRetestDate: '2026-07-20' })
    expect(context.pendingErrors[0]).toMatchObject({ original: 'Il faut que je vais.', correction: 'Il faut que j’aille.', retestEligible: true })
    expect(context.generationReason).toContain('优先修复')
    expect(context.contextHash).toMatch(/^[a-z0-9]+$/)

    const focused = await buildPracticeLearnerContext(unit, 25, database, {
      focusErrorIds: ['error-future'],
      includeNotDue: true,
    })
    expect(focused.pendingErrors).toEqual([expect.objectContaining({ id: 'error-future', retestEligible: false })])
    expect(focused.pendingErrors[0]).not.toHaveProperty('original')
    expect(focused.pendingErrors[0]).not.toHaveProperty('correction')
    expect(focused.targetedErrorCount).toBe(1)
    expect(focused.generationReason).toContain('未到期错误只练同类题')
  })

  it('keeps a repeat diagnostic on the same fixed scale instead of adapting to the first result', async () => {
    const database = makeDb()
    await createPlan('2026-07-19', database)
    await database.skillStates.add({ id: 'grammar:present', domain: 'grammar', label: '现在时', mastery: 0.2, confidence: 0.8, attempts: 8, correctAttempts: 2, evidenceCount: 8, errorDebt: 5, nextReviewDate: '2026-07-20', updatedAt: '2026-07-20T00:00:00.000Z' })
    await database.errors.add({ id: 'diagnostic-error', original: 'Je va.', category: 'tense', correction: 'Je vais.', rule: '现在时变位', componentKey: 'present', newExample: 'Nous allons.', sourceDetached: false, nextRetestDate: '2026-07-20', status: 'pending', createdAt: '2026-07-19T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z' })
    await database.settings.update('primary', { currentLevel: 'B1', placementMode: 'diagnostic', placementStartWeek: 21 })

    const context = await buildPracticeLearnerContext({ ...unit, id: 'grammar-week-1', level: 'diagnostic' }, 45, database)

    expect(context).toMatchObject({
      targetQuestionCount: 8,
      learnerLevel: 'diagnostic',
      skillStates: [],
      pendingErrors: [],
      generationReason: '使用固定难度配额建立可重复比较的诊断基线',
    })
  })

  it('uses pending errors and then a first-baseline reason when no skill state exists', async () => {
    const database = makeDb()
    await database.errors.add({ id: 'error-general', original: 'Je va.', category: 'tense', correction: 'Je vais.', rule: '现在时变位', componentKey: 'tense', newExample: 'Nous allons.', sourceDetached: false, nextRetestDate: '2026-07-20', status: 'pending', createdAt: '2026-07-19T00:00:00.000Z', updatedAt: '2026-07-19T00:00:00.000Z' })
    const pending = await buildPracticeLearnerContext(unit, 15, database)
    expect(pending.generationReason).toContain('优先复测 1 条')
    await database.errors.clear()
    const baseline = await buildPracticeLearnerContext({ ...unit, kind: 'article', id: 'vocab-unit' }, 8, database)
    expect(baseline.generationReason).toContain('第一组能力基线')
    expect(baseline.generationReason).not.toMatch(/错误债务|diagnostic/)
  })

  it('takes the twelve most recent sets across units before building de-duplication history', async () => {
    const database = makeDb()
    const sets = Array.from({ length: 13 }, (_, index) => ({
      id: index === 12 ? '000-newest' : `set-${String(index).padStart(2, '0')}`,
      unitId: index === 12 ? 'another-grammar-unit' : unit.id,
      title: `题组 ${index}`,
      instructions: '测试',
      level: 'B1' as const,
      generator: 'local' as const,
      createdAt: `2026-07-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      questions: [{ ...base, id: `q-${index}`, fingerprint: `fingerprint-${index}` }],
    }))
    await database.exerciseSets.bulkAdd(sets)
    const context = await buildPracticeLearnerContext(unit, 8, database)
    expect(context.recentFingerprints).toContain('fingerprint-12')
    expect(context.recentFingerprints).not.toContain('fingerprint-0')
  })

  it('derives and persists a placement from cross-difficulty answers', async () => {
    const questions = [
      { difficulty: 1 as const }, { difficulty: 1 as const },
      { difficulty: 2 as const }, { difficulty: 2 as const },
      { difficulty: 3 as const }, { difficulty: 3 as const },
      { difficulty: 4 as const }, { difficulty: 5 as const },
    ]
    expect(deriveDiagnosticPlacement(questions, [true, true, true, true, true, true, true, false])).toBe('B1')
    expect(deriveDiagnosticPlacement(questions, [true, true, true, false, false, false, false, false])).toBe('A1')
    expect(deriveDiagnosticPlacement(questions, [true, true, true, false, true, true, true, true])).toBe('A1')

    const database = makeDb()
    await createPlan('2026-07-25', database)
    const completedBeforeDiagnostic = await database.tasks.where('weekId').equals(1).first()
    await database.tasks.update(completedBeforeDiagnostic!.id, { status: 'completed', completedAt: '2026-07-25T08:00:00.000Z' })
    expect(await recordDiagnosticPlacement(questions, [true, true, true, true, true, true, true, false], database, '2026-07-25')).toMatchObject({ level: 'B1', recommendedWeek: 21 })
    expect(await database.settings.get('primary')).toMatchObject({
      currentLevel: 'B1',
      placementMode: 'diagnostic',
      diagnosticLevel: 'B1',
      placementStartWeek: 21,
      startDate: '2026-07-25',
    })
    expect(await database.tasks.get(completedBeforeDiagnostic!.id)).toMatchObject({ status: 'completed' })
    const setupTasks = (await database.tasks.toArray()).filter((task) => task.weekId <= 2 && task.id !== completedBeforeDiagnostic!.id)
    expect(setupTasks.every((task) => task.required === (task.id === 'task-w1-grammar'))).toBe(true)
    const priorIncomplete = (await database.tasks.toArray()).filter((task) => task.weekId > 2 && task.weekId < 21)
    expect(priorIncomplete.every((task) => task.status === 'skipped' && task.required === false)).toBe(true)
    const recommendedWeekTasks = await database.tasks.where('weekId').equals(21).toArray()
    expect(recommendedWeekTasks.every((task) => task.status === 'planned' && task.required === (task.category !== 'review'))).toBe(true)
    expect(recommendedWeekTasks.every((task) => task.scheduledDate === '2026-07-25')).toBe(true)
  })

  it('reconciles an already-finished formal diagnostic without a score threshold', async () => {
    const database = makeDb()
    await createPlan('2026-07-25', database)
    const questions = [1, 1, 2, 2, 3, 3, 4, 5].map((difficulty, index) => ({
      ...base,
      id: `diagnostic-${index}`,
      difficulty: difficulty as 1 | 2 | 3 | 4 | 5,
    }))
    await database.tasks.update('task-w1-grammar', { status: 'in-progress' })
    await database.exerciseSets.add({
      id: 'diagnostic-set',
      unitId: 'grammar-week-1',
      taskId: 'task-w1-grammar',
      title: '正式诊断',
      instructions: '测试',
      level: 'diagnostic',
      generator: 'local',
      questions,
      createdAt: '2026-07-25T08:00:00.000Z',
    })
    await database.sessions.add({
      id: 'diagnostic-session',
      kind: 'practice',
      taskId: 'task-w1-grammar',
      unitId: 'grammar-week-1',
      sourceId: 'diagnostic-set',
      startedAt: '2026-07-25T08:00:00.000Z',
      lastActiveAt: '2026-07-25T08:10:00.000Z',
      endedAt: '2026-07-25T08:10:00.000Z',
      activeSeconds: 600,
      status: 'completed',
      score: 0.5,
    })

    expect(await reconcileCompletedDiagnosticTask(database)).toBe(true)
    expect(await database.tasks.get('task-w1-grammar')).toMatchObject({
      status: 'completed',
      actualMinutes: 10,
    })
    expect(await reconcileCompletedDiagnosticTask(database)).toBe(false)
  })
})
