import { needsElisionCheck, decisionPrepositionIssue } from '../../server/exerciseAnswerSurface.mjs'
import { promptSimilarity } from '../../server/exercisePromptSimilarity.mjs'
export { promptSimilarity } from '../../server/exercisePromptSimilarity.mjs'
import { db, type ParcoursDatabase } from '@/db/db'
import { isCoreLearningTask } from '@/lib/learningPath'
import { addLocalDays, isDue, toLocalISODate } from '@/lib/dates'
import { completeTaskFromEvidence } from '@/lib/learningSessions'
import { resolveErrorRetestContext } from '@/lib/errorRetestContext'
import { isExactFrenchAnswer } from '@/lib/answerValidation'
import type { ExerciseQuestion, KnowledgeDomain, LearnerSkillState, Level, PlanSettings, StudyUnit, TaskCategory } from '@/types/domain'

export type PracticeScope = 'unit' | 'level'

export interface PracticeLearnerContext {
  scope?: PracticeScope
  durationMinutes: number
  targetQuestionCount: number
  skillStates: Array<Pick<LearnerSkillState, 'id' | 'label' | 'mastery' | 'confidence' | 'attempts' | 'errorDebt' | 'nextReviewDate'>>
  recentFingerprints: string[]
  recentPrompts: string[]
  pendingErrors: Array<{
    id: string
    category: string
    componentKey?: string
    rule: string
    nextRetestDate: string
    retestEligible: boolean
    original?: string
    correction?: string
    retestQuestion?: ExerciseQuestion
  }>
  learnerLevel?: Level
  targetedErrorCount?: number
  generationReason: string
  contextHash: string
}

export interface PracticeContextOptions {
  questionCount?: number
  scope?: PracticeScope
  focusErrorIds?: string[]
  includeNotDue?: boolean
}

export interface DiagnosticPlacementReport {
  level: Exclude<Level, 'diagnostic'>
  recommendedWeek: number
  correct: number
  total: number
  accuracy: number
  confidence: 'medium' | 'high'
  breakdown: Array<{
    level: Exclude<Level, 'diagnostic'>
    correct: number
    total: number
    accuracy: number
  }>
}

const DIAGNOSTIC_START_WEEK: Record<Exclude<Level, 'diagnostic'>, number> = {
  A1: 3,
  A2: 11,
  B1: 21,
  B2: 37,
}

const FIRST_LEARNING_WEEK_BY_LEVEL: Record<Level, number> = {
  diagnostic: 3,
  A1: 3,
  A2: 11,
  B1: 21,
  B2: 37,
}

export function targetedGrammarPracticeWeekId(
  activeWeekId: number,
  settings?: Pick<PlanSettings, 'currentLevel' | 'placementStartWeek'>,
): number {
  if (activeWeekId > 2) return Math.min(64, activeWeekId)
  return Math.min(
    64,
    Math.max(
      3,
      settings?.placementStartWeek ??
        FIRST_LEARNING_WEEK_BY_LEVEL[settings?.currentLevel ?? 'diagnostic'],
    ),
  )
}

export function diagnosticCoverageEligible(
  questions: Array<Pick<ExerciseQuestion, 'difficulty'>>,
): boolean {
  const bands = new Set(
    questions
      .map((question) => question.difficulty)
      .filter((difficulty) => difficulty !== undefined),
  )
  return questions.length >= 8 && bands.size >= 4
}

function accuracyFor(attempts: Array<{ difficulty: number; correct: boolean }>, predicate: (difficulty: number) => boolean) {
  const relevant = attempts.filter((attempt) => predicate(attempt.difficulty))
  const correct = relevant.filter((attempt) => attempt.correct).length
  return { count: relevant.length, correct, accuracy: relevant.length ? correct / relevant.length : 0 }
}

export function deriveDiagnosticPlacement(
  questions: Array<Pick<ExerciseQuestion, 'difficulty'>>,
  outcomes: boolean[],
): Exclude<Level, 'diagnostic'> {
  const attempts = questions.map((question, index) => ({
    difficulty: question.difficulty ?? 1,
    correct: outcomes[index] === true,
  }))
  const a1Foundation = accuracyFor(attempts, (difficulty) => difficulty === 1)
  const a2Band = accuracyFor(attempts, (difficulty) => difficulty === 2)
  const b1Band = accuracyFor(attempts, (difficulty) => difficulty === 3)
  const b2Band = accuracyFor(attempts, (difficulty) => difficulty >= 4)
  if (
    b2Band.count >= 2 && b2Band.accuracy >= 0.7 &&
    b1Band.count >= 2 && b1Band.accuracy >= 0.65 &&
    a2Band.count >= 2 && a2Band.accuracy >= 0.65 &&
    a1Foundation.accuracy >= 0.6
  ) return 'B2'
  if (
    b1Band.count >= 2 && b1Band.accuracy >= 0.65 &&
    a2Band.count >= 2 && a2Band.accuracy >= 0.65 &&
    a1Foundation.accuracy >= 0.6
  ) return 'B1'
  if (a2Band.count >= 2 && a2Band.accuracy >= 0.65 && a1Foundation.accuracy >= 0.6) return 'A2'
  return 'A1'
}

export function deriveDiagnosticReport(
  questions: Array<Pick<ExerciseQuestion, 'difficulty'>>,
  outcomes: boolean[],
): DiagnosticPlacementReport {
  const attempts = questions.map((question, index) => ({ difficulty: question.difficulty ?? 1, correct: outcomes[index] === true }))
  const level = deriveDiagnosticPlacement(questions, outcomes)
  const bands: Array<{ level: Exclude<Level, 'diagnostic'>; predicate: (difficulty: number) => boolean }> = [
    { level: 'A1', predicate: (difficulty) => difficulty === 1 },
    { level: 'A2', predicate: (difficulty) => difficulty === 2 },
    { level: 'B1', predicate: (difficulty) => difficulty === 3 },
    { level: 'B2', predicate: (difficulty) => difficulty >= 4 },
  ]
  const breakdown = bands.map((band) => {
    const result = accuracyFor(attempts, band.predicate)
    return { level: band.level, correct: result.correct, total: result.count, accuracy: result.accuracy }
  })
  const correct = attempts.filter((attempt) => attempt.correct).length
  return {
    level,
    recommendedWeek: DIAGNOSTIC_START_WEEK[level],
    correct,
    total: attempts.length,
    accuracy: attempts.length ? correct / attempts.length : 0,
    confidence: attempts.length >= 20 && breakdown.filter((band) => band.total > 0).length === 4 ? 'high' : 'medium',
    breakdown,
  }
}

export async function recordDiagnosticPlacement(
  questions: Array<Pick<ExerciseQuestion, 'difficulty'>>,
  outcomes: boolean[],
  database: ParcoursDatabase = db,
  today = toLocalISODate(),
): Promise<DiagnosticPlacementReport | undefined> {
  const settings = await database.settings.get('primary')
  if (!settings || questions.length < 8 || outcomes.length !== questions.length) return undefined
  const report = deriveDiagnosticReport(questions, outcomes)
  const tasks = await database.tasks.toArray()
  const now = new Date().toISOString()
  await database.transaction('rw', database.settings, database.tasks, async () => {
    await database.tasks.bulkPut(tasks.map((task) => {
      if (task.status === 'completed') return task
      if (task.weekId > 2 && task.weekId < report.recommendedWeek) {
        return { ...task, required: false, status: 'skipped' as const, completedAt: undefined, updatedAt: now }
      }
      const required = isCoreLearningTask(task)
      const scheduledDate = task.weekId >= report.recommendedWeek
        ? addLocalDays(today, (task.weekId - report.recommendedWeek) * 7)
        : task.scheduledDate
      return task.status === 'skipped' && required
        ? { ...task, required, scheduledDate, status: 'planned' as const, completedAt: undefined, updatedAt: now }
        : { ...task, required, scheduledDate }
    }))
    const current = await database.settings.get('primary')
    if (!current) return
    await database.settings.put({
      ...current,
      currentLevel: report.level,
      placementMode: 'diagnostic',
      placementUpdatedAt: now,
      diagnosticLevel: report.level,
      diagnosticUpdatedAt: now,
      placementStartWeek: report.recommendedWeek,
      placementCorrect: report.correct,
      placementTotal: report.total,
      placementAccuracy: report.accuracy,
      placementConfidence: report.confidence,
      placementBreakdown: report.breakdown,
      updatedAt: now,
    })
  })
  return report
}

export interface QuestionQualityResult {
  valid: boolean
  fingerprint: string
  issues: string[]
}

export function normalizeFrenchAnswer(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('fr').replace(/[’]/g, "'").replace(/[.,!?;:]/g, '').replace(/\s+/g, ' ').trim()
}

export function isCorrectExerciseAnswer(question: Pick<ExerciseQuestion, 'answer' | 'acceptableAnswers'>, answer: string): boolean {
  return [question.answer, ...question.acceptableAnswers].some((expected) => isExactFrenchAnswer(answer, expected))
}

function hashText(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function createQuestionFingerprint(question: Pick<ExerciseQuestion, 'type' | 'prompt' | 'answer'>): string {
  return `q-${hashText(`${question.type}|${normalizeFrenchAnswer(question.prompt)}|${normalizeFrenchAnswer(question.answer)}`)}`
}

export const EXERCISE_PROMPT_SIMILARITY_THRESHOLD = 0.92

export function validateQuestionQuality(
  question: ExerciseQuestion,
  context: Pick<PracticeLearnerContext, 'recentFingerprints' | 'recentPrompts'>,
): QuestionQualityResult {
  const issues: string[] = []
  const fingerprint = createQuestionFingerprint(question)
  if (!/\p{Script=Han}/u.test(question.explanation)) issues.push('解释必须包含中文')
  if (needsElisionCheck(question)) issues.push('答案与元音交界需要检查省音形式')
  const decisionIssue = decisionPrepositionIssue(question)
  if (decisionIssue) issues.push(decisionIssue)
  if (context.recentFingerprints.includes(fingerprint)) issues.push('与历史题目重复')
  if (context.recentPrompts.some((prompt) => promptSimilarity(prompt, question.prompt) >= EXERCISE_PROMPT_SIMILARITY_THRESHOLD)) issues.push('与近期题目过于相似')
  if (question.type === 'multiple-choice') {
    const normalizedOptions = question.options.map(normalizeFrenchAnswer)
    if (normalizedOptions.length !== 4 || new Set(normalizedOptions).size !== 4) issues.push('选择题必须有四个不同选项')
    if (normalizedOptions.filter((option) => option === normalizeFrenchAnswer(question.answer)).length !== 1) issues.push('答案必须唯一存在于选项中')
    if (!/(?:_{2,}|\[…\]|\[\.\.\.\])/.test(question.prompt)) issues.push('选择题必须使用单空格语境')
  }
  return { valid: issues.length === 0, fingerprint, issues }
}

export function targetQuestionsForDuration(durationMinutes: number): number {
  if (durationMinutes <= 15) return 6
  if (durationMinutes <= 30) return 12
  return 18
}

const PRACTICE_TASK_BY_UNIT_KIND: Record<StudyUnit['kind'], Exclude<TaskCategory, 'writing'>> = {
  grammar: 'grammar',
  course: 'vocabulary',
  article: 'input',
  film: 'review',
}

export function practiceTaskCategoryForUnit(unit: Pick<StudyUnit, 'kind'>): Exclude<TaskCategory, 'writing'> {
  return PRACTICE_TASK_BY_UNIT_KIND[unit.kind]
}

export function practiceTaskIdForUnit(unit: Pick<StudyUnit, 'kind' | 'weekIds'>): string | undefined {
  // Library units can span many weeks and are explicitly autonomous study.
  // Only a single-week grammar unit is allowed to complete a scheduled task.
  if (unit.kind !== 'grammar' || unit.weekIds.length !== 1) return undefined
  return `task-w${unit.weekIds[0]}-grammar`
}

export async function reconcileCompletedDiagnosticTask(
  database: ParcoursDatabase = db,
): Promise<boolean> {
  const task = await database.tasks.get('task-w1-grammar')
  if (!task || task.status === 'completed') return false
  const [sets, sessions] = await Promise.all([
    database.exerciseSets.where('taskId').equals(task.id).toArray(),
    database.sessions.where('taskId').equals(task.id).toArray(),
  ])
  const completedSetIds = new Set(
    sessions
      .filter((session) => session.status === 'completed' && session.sourceId)
      .map((session) => session.sourceId),
  )
  if (
    !sets.some(
      (set) =>
        set.level === 'diagnostic' &&
        completedSetIds.has(set.id) &&
        diagnosticCoverageEligible(set.questions),
    )
  )
    return false
  await completeTaskFromEvidence(task.id, database)
  return true
}

export function practiceEvidenceDomainForUnit(unit: Pick<StudyUnit, 'kind'>): Exclude<KnowledgeDomain, 'route'> {
  if (unit.kind === 'grammar') return 'grammar'
  if (unit.kind === 'course') return 'vocabulary'
  return 'review'
}

export async function buildPracticeLearnerContext(
  unit: StudyUnit,
  durationMinutes: number,
  database: ParcoursDatabase = db,
  options: PracticeContextOptions = {},
): Promise<PracticeLearnerContext> {
  const isDiagnostic = unit.level === 'diagnostic'
  const normalizedConcepts = unit.concepts.map((concept) => normalizeFrenchAnswer(concept).replace(/\s+/g, '-'))
  const [states, sets, errors, settings] = await Promise.all([
    database.skillStates.where('domain').equals(practiceEvidenceDomainForUnit(unit)).toArray(),
    database.exerciseSets.orderBy('createdAt').reverse().limit(12).toArray(),
    database.errors.where('status').equals('pending').toArray(),
    database.settings.get('primary'),
  ])
  const relevantStates = states.filter((state) => normalizedConcepts.some((concept) => state.id.includes(concept)) || state.errorDebt > 0)
  const questions = sets
    .flatMap((set) => set.questions)
    .slice(0, 80)
  const recentFingerprints = questions.map((question) => question.fingerprint ?? createQuestionFingerprint(question))
  const recentPrompts = questions.map((question) => question.prompt)
  const today = toLocalISODate()
  const focusErrorIds = new Set(options.focusErrorIds ?? [])
  const pendingErrors: PracticeLearnerContext['pendingErrors'] = await Promise.all(errors
    .filter((error) => focusErrorIds.size
      ? focusErrorIds.has(error.id) && (options.includeNotDue || isDue(error.nextRetestDate, today))
      : isDue(error.nextRetestDate, today))
    // A category-only component key comes from older manual entries and is not
    // a precise curriculum binding. Keep those errors available to the next
    // practice session instead of orphaning them outside every unit.
    .filter((error) => focusErrorIds.has(error.id) || !error.componentKey || error.componentKey === error.category || normalizedConcepts.some((concept) => error.componentKey?.includes(concept)))
    .slice(0, 12)
    .map(async (entry) => {
      const { id, category, componentKey, original, correction, rule, nextRetestDate } = entry
      const retestEligible = isDue(nextRetestDate, today)
      const retest = retestEligible ? await resolveErrorRetestContext(entry, database) : undefined
      return {
        id,
        category,
        componentKey,
        rule,
        nextRetestDate,
        retestEligible,
        ...(retestEligible ? { original, correction } : {}),
        ...(retest && retest.policy !== 'insufficient' ? { retestQuestion: { ...retest.question, retestPolicy: retest.policy,
          retestContextBinding: retest.binding, retestRoundKey: retest.roundKey } } : {}),
      }
    }))
  const weak = relevantStates.slice().sort((left, right) => (right.errorDebt - left.errorDebt) || (left.mastery - right.mastery)).slice(0, 3)
  const targetedErrorCount = focusErrorIds.size ? pendingErrors.length : 0
  const unitLevelLabel = unit.level === 'diagnostic' ? '诊断' : unit.level
  const generationReason = isDiagnostic
    ? '使用固定难度配额建立可重复比较的诊断基线'
    : options.scope === 'level'
    ? `${unit.level} 同级综合复习；只使用当前级别，不关联周任务`
    : targetedErrorCount
    ? `根据你选中的 ${pendingErrors.length} 条错题生成同类新练习；未到期错误只练同类题，不会提前标记为已巩固`
    : weak.length
    ? `优先修复：${weak.map((state) => `${state.label}（掌握 ${Math.round(state.mastery * 100)}%，待巩固 ${state.errorDebt} 条）`).join('；')}`
    : pendingErrors.length ? `优先复测 ${pendingErrors.length} 条待巩固错误` : `建立${unitLevelLabel}单元的第一组能力基线`
  if (options.questionCount !== undefined && (!Number.isInteger(options.questionCount) || options.questionCount < 3 || options.questionCount > 75)) {
    throw new Error('练习题数须为 3–75 之间的整数。')
  }
  const targetQuestionCount = isDiagnostic ? 8 : options.questionCount ?? targetQuestionsForDuration(durationMinutes)
  const learnerLevel = isDiagnostic ? 'diagnostic' : settings?.currentLevel ?? 'diagnostic'
  const contextStates = isDiagnostic ? [] : relevantStates
  const contextErrors = isDiagnostic ? [] : pendingErrors
  const contextHash = hashText(JSON.stringify({
    unitId: unit.id,
    targetQuestionCount,
    scope: options.scope ?? 'unit',
    durationMinutes,
    learnerLevel,
    relevantStates: contextStates,
    recentFingerprints,
    pendingErrors: contextErrors,
    ...(targetedErrorCount ? { targetedErrorCount } : {}),
  }))
  return {
    scope: options.scope ?? 'unit',
    durationMinutes,
    targetQuestionCount,
    skillStates: contextStates.map(({ id, label, mastery, confidence, attempts, errorDebt, nextReviewDate }) => ({ id, label, mastery, confidence, attempts, errorDebt, nextReviewDate })),
    recentFingerprints,
    recentPrompts,
    pendingErrors: contextErrors,
    learnerLevel,
    targetedErrorCount,
    generationReason,
    contextHash,
  }
}
