import { db, type ParcoursDatabase } from '@/db/db'
import { addLocalDays, isDue, toLocalISODate } from '@/lib/dates'
import { createId } from '@/lib/ids'
import { materializeExerciseAnswer } from '@/lib/answerValidation'
import { exerciseAnswerBinding } from '@/lib/practiceResponses'
import { errorRetestSourceTables, resolveErrorRetestContext, validateErrorRetestGrading } from '@/lib/errorRetestContext'
import type {
  ErrorCategory,
  ErrorEntry,
  ErrorRetestAttempt,
  EvidenceSourceTable,
  ExerciseAttempt,
  ExerciseQuestion,
  ExerciseGrading,
  KnowledgeDomain,
  LearnerSkillState,
  LearningEvidenceEvent,
  LearningEvidenceKind,
} from '@/types/domain'

export interface EvidenceInput {
  kind: LearningEvidenceKind
  domain: KnowledgeDomain
  componentKey: string
  contribution: number
  errorDebtDelta?: number
  occurredAt?: string
  sourceTable: EvidenceSourceTable
  sourceId: string
  summary: string
  metadata?: Record<string, unknown>
  eventKey?: string
}

export interface ExerciseOutcomeInput {
  setId: string
  sessionId: string
  question: ExerciseQuestion
  answer: string
  correct: boolean
  componentKey: string
  domain?: Exclude<KnowledgeDomain, 'route'>
  attemptedAt?: string
  retestErrorId?: string
  grading?: ExerciseGrading
  submissionId?: string
}

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value))

function stablePart(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'general'
}

export function evidenceEventId(input: Pick<EvidenceInput, 'kind' | 'sourceTable' | 'sourceId' | 'componentKey' | 'eventKey'>): string {
  return `evidence-${stablePart(input.kind)}-${stablePart(input.sourceTable)}-${stablePart(input.sourceId)}-${stablePart(input.componentKey)}${input.eventKey ? `-${stablePart(input.eventKey)}` : ''}`
}

export function buildEvidenceEvent(input: EvidenceInput): LearningEvidenceEvent {
  return {
    id: evidenceEventId(input),
    kind: input.kind,
    domain: input.domain,
    componentKey: stablePart(input.componentKey),
    contribution: input.contribution,
    errorDebtDelta: input.errorDebtDelta ?? 0,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    sourceTable: input.sourceTable,
    sourceId: input.sourceId,
    summary: input.summary,
    metadataJson: JSON.stringify(input.metadata ?? {}),
  }
}

export function deriveSkillState(
  domain: Exclude<KnowledgeDomain, 'route'>,
  componentKey: string,
  events: LearningEvidenceEvent[],
  label = componentKey,
): LearnerSkillState {
  const ordered = events
    .filter((event) => event.domain === domain && event.componentKey === componentKey)
    .slice()
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
  const contribution = ordered.reduce((sum, event) => sum + Math.max(0, event.contribution), 0)
  const errorDebt = Math.max(0, ordered.reduce((sum, event) => sum + event.errorDebtDelta, 0))
  const attempts = ordered.filter((event) => ['exercise-correct', 'exercise-error', 'error-retest-passed', 'listening-microdictation'].includes(event.kind)).length
  const correctAttempts = ordered.filter((event) => ['exercise-correct', 'error-retest-passed'].includes(event.kind)).length
  const evidenceCount = ordered.filter((event) => event.contribution > 0).length
  const lastEvent = ordered.at(-1)
  const mastery = clamp(1 - Math.exp(-contribution / 3.2) - errorDebt * 0.08)
  const confidence = clamp((1 - Math.exp(-evidenceCount / 5)) * (0.72 + mastery * 0.28))
  const lastDate = lastEvent ? toLocalISODate(new Date(lastEvent.occurredAt)) : toLocalISODate()
  const reviewGap = errorDebt > 0 ? 1 : mastery >= 0.8 ? 14 : mastery >= 0.55 ? 7 : 3

  return {
    id: `${domain}:${componentKey}`,
    domain,
    label,
    mastery,
    confidence,
    attempts,
    correctAttempts,
    evidenceCount,
    errorDebt,
    lastPracticedAt: lastEvent?.occurredAt,
    nextReviewDate: addLocalDays(lastDate, reviewGap),
    updatedAt: lastEvent?.occurredAt ?? new Date().toISOString(),
  }
}

async function refreshSkillState(event: LearningEvidenceEvent, database: ParcoursDatabase): Promise<void> {
  if (event.domain === 'route') return
  const events = (await database.evidenceEvents.where('componentKey').equals(event.componentKey).toArray())
    .filter((candidate) => candidate.domain === event.domain)
  const existing = await database.skillStates.get(`${event.domain}:${event.componentKey}`)
  await database.skillStates.put(deriveSkillState(event.domain, event.componentKey, events, existing?.label ?? event.componentKey))
}

export async function recordEvidence(input: EvidenceInput, database: ParcoursDatabase = db): Promise<LearningEvidenceEvent> {
  const event = buildEvidenceEvent(input)
  await database.transaction('rw', database.evidenceEvents, database.skillStates, async () => {
    if (await database.evidenceEvents.get(event.id)) return
    await database.evidenceEvents.add(event)
    await refreshSkillState(event, database)
  })
  return event
}

export async function recordManualError(error: ErrorEntry, database: ParcoursDatabase = db): Promise<LearningEvidenceEvent> {
  const event = buildEvidenceEvent({
    kind: 'exercise-error',
    domain: error.sourceType === 'vocabulary' ? 'vocabulary' : error.sourceType === 'listening' ? 'listening' : 'grammar',
    componentKey: error.componentKey || error.category || error.rule,
    contribution: 0,
    errorDebtDelta: 1,
    occurredAt: error.createdAt,
    sourceTable: 'errors',
    sourceId: error.id,
    summary: `手动记录错误：${error.original}`,
  })
  await database.transaction('rw', database.errors, database.evidenceEvents, database.skillStates, async () => {
    await database.errors.add(error)
    await database.evidenceEvents.add(event)
    await refreshSkillState(event, database)
  })
  return event
}

export function inferErrorCategoryFromText(...parts: Array<string | undefined>): ErrorCategory {
  const haystack = parts.filter(Boolean).join(' ').toLocaleLowerCase('fr')
  if (/省音|拼写|正字|重音符|apostrophe|orthograph|accent|élision|elision/.test(haystack)) return 'orthography'
  // Explicit agreement evidence takes precedence over incidental articles in
  // the cited subject (e.g. “Une infirmière … pourrait”).
  if (/主谓(?:一致|配合)|主语[^。；;]{0,100}(?:单数|复数)|accord[^.;]{0,60}(?:sujet|verbe)/u.test(haystack)) return 'agreement'
  if (/subjonctif|indicatif|conditionnel|mode/.test(haystack)) return 'mood'
  if (/temps|passé|imparfait|futur|présent|现在时|时态|变位|conjug|助动词|主语.*(?:搭配|配合)/.test(haystack)) return 'tense'
  if (/冠词|阴阳性|article|déterminant|\bun\b|\bune\b|\ble\b|\bla\b|\bles\b/.test(haystack)) return 'article-gender'
  if (/性数|配合|accord|féminin|masculin|pluriel|genre/.test(haystack)) return 'agreement'
  if (/pronom|y |en |lui |leur /.test(haystack)) return 'pronoun-position'
  if (/préposition| à | de | au | aux /.test(haystack)) return 'preposition'
  if (/registre|familier|soutenu/.test(haystack)) return 'register'
  if (/collocation|expression|locution/.test(haystack)) return 'collocation'
  if (/连接|段落|衔接|cohésion|connecteur/.test(haystack)) return 'cohesion'
  return 'word-order'
}

function inferErrorCategory(question: ExerciseQuestion): ErrorCategory {
  return inferErrorCategoryFromText(question.conceptKey, question.prompt, question.explanation)
}

export interface ErrorRetestInput {
  answer: string
  attemptedAt?: string
  grading: ExerciseGrading
  contextBinding: string
  submissionId: string
}

interface PreparedErrorRetest {
  retest: ErrorRetestAttempt
  updatedError: ErrorEntry
  event?: LearningEvidenceEvent
}

function validateErrorRetestEligibility(error: ErrorEntry, input: { answer: string; attemptedAt: string }): void {
  const answer = input.answer.trim()
  if (!answer) throw new Error('复测答案不能为空。')
  if (error.status !== 'pending') throw new Error('这条错误已经关闭，不能重复复测。')
  const attemptedDate = toLocalISODate(new Date(input.attemptedAt))
  if (!isDue(error.nextRetestDate, attemptedDate)) throw new Error(`复测尚未到期（${error.nextRetestDate}）。`)
}

function prepareErrorRetest(error: ErrorEntry, input: { answer: string; attemptedAt: string }, passed: boolean): PreparedErrorRetest {
  validateErrorRetestEligibility(error, input)
  const answer = input.answer.trim()
  const attemptedDate = toLocalISODate(new Date(input.attemptedAt))
  const retest: ErrorRetestAttempt = {
    id: createId('error-retest'),
    errorId: error.id,
    answer,
    attemptedAt: input.attemptedAt,
    passed,
    nextRetestDate: passed ? undefined : addLocalDays(attemptedDate, 3),
  }
  // Legacy manual entries did not persist componentKey. Their original debt was
  // recorded against category, so category must remain the compatibility key.
  const componentKey = stablePart(error.componentKey || error.category || error.rule)
  const event = passed ? buildEvidenceEvent({
    kind: 'error-retest-passed',
    domain: error.sourceType === 'vocabulary' ? 'vocabulary' : error.sourceType === 'listening' ? 'listening' : 'grammar',
    componentKey,
    contribution: 0.8,
    errorDebtDelta: -1,
    occurredAt: input.attemptedAt,
    sourceTable: 'errorRetests',
    sourceId: retest.id,
    summary: `错题复测通过：${error.correction}`,
    metadata: { errorId: error.id, answer },
  }) : undefined
  return {
    retest,
    updatedError: {
      ...error,
      status: passed ? 'passed' : 'pending',
      nextRetestDate: retest.nextRetestDate ?? '',
      retestDraft: undefined,
      updatedAt: input.attemptedAt,
    },
    event,
  }
}

export async function recordExerciseOutcome(input: ExerciseOutcomeInput, database: ParcoursDatabase = db): Promise<ExerciseAttempt> {
  const attemptedAt = input.attemptedAt ?? new Date().toISOString()
  const componentKey = stablePart(input.componentKey)
  const retestErrorId = input.retestErrorId ?? input.question.retestErrorId
  let savedAttempt: ExerciseAttempt | undefined

  await database.transaction('rw', [database.exerciseAttempts, database.errors, database.errorRetests, database.evidenceEvents, database.skillStates,
    ...(retestErrorId ? errorRetestSourceTables(database) : [])], async () => {
    const previous = input.submissionId ? await database.exerciseAttempts.where('[setId+questionId]').equals([input.setId, input.question.id]).filter((attempt) => attempt.submissionId === input.submissionId).last() : undefined
    if (previous) {
      if (previous.answer !== input.answer.trim()) throw new Error('这题已有不同的已保存作答，请重新打开题组恢复原记录。')
      savedAttempt = previous
      return
    }
    const grading = input.grading
    if (grading && (grading.questionId !== input.question.id || grading.questionFingerprint !== exerciseAnswerBinding(input.question)
      || grading.userAnswer !== input.answer.trim() || (grading.verdict === 'correct') !== input.correct)) {
      throw new Error('核对结果与当前题目或答案不一致，请重新核对。')
    }
    const currentError = retestErrorId ? await database.errors.get(retestErrorId) : undefined
    if (retestErrorId && !currentError) throw new Error('这条复测错误已不存在，请重新生成练习。')
    if (currentError) {
      validateErrorRetestEligibility(currentError, { answer: input.answer, attemptedAt })
      if (!grading) throw new Error('复测缺少核对凭据，尚未记分。')
      const context = await resolveErrorRetestContext(currentError, database)
      if (input.question.retestContextBinding !== context.binding || input.question.retestRoundKey !== context.roundKey) {
        throw new Error('这组复测缺少当前原题要求或安排已改变，请重新选题。')
      }
      validateErrorRetestGrading(context, input.answer, grading)
    }
    const preparedRetest = currentError
      ? prepareErrorRetest(currentError, { answer: input.answer, attemptedAt }, input.correct)
      : undefined
    if (preparedRetest && grading) {
      preparedRetest.retest.grading = grading
      preparedRetest.retest.contextBinding = input.question.retestContextBinding
      preparedRetest.retest.submissionId = input.question.retestRoundKey
    }
    const correct = preparedRetest?.retest.passed ?? input.correct
    const attemptId = createId('attempt')
    const errorId = correct || retestErrorId ? undefined : `error-${attemptId}`
    const attempt: ExerciseAttempt = {
      id: attemptId,
      setId: input.setId,
      questionId: input.question.id,
      sessionId: input.sessionId,
      answer: input.answer.trim(),
      correct,
      score: correct ? 1 : 0,
      feedback: grading?.explanation ?? input.question.explanation,
      grading,
      submissionId: input.submissionId,
      conceptKey: componentKey,
      fingerprint: input.question.fingerprint,
      errorId: retestErrorId ?? errorId,
      attemptedAt,
    }
    const event = buildEvidenceEvent({
      kind: correct ? 'exercise-correct' : 'exercise-error',
      domain: input.domain ?? 'grammar',
      componentKey,
      contribution: correct ? 0.7 : 0.08,
      errorDebtDelta: correct || retestErrorId ? 0 : 1,
      occurredAt: attemptedAt,
      sourceTable: errorId ? 'errors' : 'exerciseAttempts',
      sourceId: errorId ?? attemptId,
      summary: correct
        ? `${retestErrorId ? '错题复测答对' : '练习答对'}：${input.question.prompt}`
        : `${retestErrorId ? '错题复测仍需修正' : '练习错答'}：${input.question.prompt}`,
      metadata: { setId: input.setId, questionId: input.question.id, fingerprint: input.question.fingerprint, retestErrorId },
    })
    const error: ErrorEntry | undefined = errorId ? {
      id: errorId,
      original: materializeExerciseAnswer(input.question, input.answer.trim()),
      category: inferErrorCategory(input.question),
      correction: materializeExerciseAnswer(input.question, grading?.correction ?? input.question.answer),
      rule: grading?.explanation ?? input.question.explanation,
      componentKey,
      newExample: materializeExerciseAnswer(input.question, grading?.correction ?? input.question.answer),
      sourceType: 'exercise',
      sourceId: attemptId,
      sourceDetached: false,
      nextRetestDate: addLocalDays(toLocalISODate(new Date(attemptedAt)), 1),
      status: 'pending',
      createdAt: attemptedAt,
      updatedAt: attemptedAt,
    } : undefined

    await database.exerciseAttempts.add(attempt)
    if (error) await database.errors.add(error)
    if (preparedRetest) {
      await database.errorRetests.add(preparedRetest.retest)
      await database.errors.put(preparedRetest.updatedError)
    }
    await database.evidenceEvents.add(event)
    if (preparedRetest?.event) await database.evidenceEvents.add(preparedRetest.event)
    await refreshSkillState(event, database)
    if (
      preparedRetest?.event
      && (preparedRetest.event.domain !== event.domain || preparedRetest.event.componentKey !== event.componentKey)
    ) {
      await refreshSkillState(preparedRetest.event, database)
    }
    savedAttempt = attempt
  })
  if (!savedAttempt) throw new Error('练习记录保存失败。')
  return savedAttempt
}

export async function recordErrorRetest(error: ErrorEntry, input: ErrorRetestInput, database: ParcoursDatabase = db): Promise<ErrorRetestAttempt> {
  const attemptedAt = input.attemptedAt ?? new Date().toISOString()
  let savedRetest: ErrorRetestAttempt | undefined
  await database.transaction('rw', [database.errors, database.errorRetests, database.evidenceEvents, database.skillStates,
    ...errorRetestSourceTables(database)], async () => {
    if (input.submissionId) {
      const previous = await database.errorRetests.where('errorId').equals(error.id)
        .filter((item) => item.submissionId === input.submissionId).last()
      if (previous) {
        if (previous.answer !== input.answer.trim() || previous.contextBinding !== input.contextBinding) throw new Error('这轮复测已有不同的保存结果，请重新打开记录。')
        savedRetest = previous
        return
      }
    }
    const current = await database.errors.get(error.id)
    if (!current) throw new Error('这条错误已经关闭，不能重复复测。')
    validateErrorRetestEligibility(current, { answer: input.answer, attemptedAt })
    const context = await resolveErrorRetestContext(current, database)
    if (!input.grading || input.contextBinding !== context.binding || input.submissionId !== context.roundKey) {
      throw new Error('复测来源或到期安排已改变，请重新打开这条记录。')
    }
    const confirmed = validateErrorRetestGrading(context, input.answer, input.grading)
    const prepared = prepareErrorRetest(current, { answer: input.answer, attemptedAt }, confirmed)
    if (input.grading) {
      prepared.retest.grading = input.grading
      prepared.retest.contextBinding = input.contextBinding
      prepared.retest.submissionId = input.submissionId
    }
    await database.errorRetests.add(prepared.retest)
    await database.errors.put(prepared.updatedError)
    if (prepared.event && !(await database.evidenceEvents.get(prepared.event.id))) {
      await database.evidenceEvents.add(prepared.event)
      await refreshSkillState(prepared.event, database)
    }
    savedRetest = prepared.retest
  })
  if (!savedRetest) throw new Error('复测保存失败。')
  return savedRetest
}

export async function rebuildSkillStates(database: ParcoursDatabase = db): Promise<void> {
  const events = await database.evidenceEvents.toArray()
  const grouped = new Map<string, LearningEvidenceEvent[]>()
  for (const event of events) {
    if (event.domain === 'route') continue
    const key = `${event.domain}:${event.componentKey}`
    const list = grouped.get(key) ?? []
    list.push(event)
    grouped.set(key, list)
  }
  const states = [...grouped.entries()].map(([key, list]) => {
    const [domain, ...componentParts] = key.split(':')
    const componentKey = componentParts.join(':')
    return deriveSkillState(domain as Exclude<KnowledgeDomain, 'route'>, componentKey, list)
  })
  await database.skillStates.clear()
  if (states.length) await database.skillStates.bulkPut(states)
}

export async function ensureEvidenceBackfill(database: ParcoursDatabase = db): Promise<void> {
  const [tasks, vocabulary, vocabularyReviews, errors, errorRetests, writingVersions, attempts, verbAttempts, listeningAttempts] = await Promise.all([
    database.tasks.where('status').equals('completed').toArray(),
    database.vocabulary.toArray(),
    database.vocabularyReviews.toArray(),
    database.errors.toArray(),
    database.errorRetests.toArray(),
    database.writingVersions.toArray(),
    database.exerciseAttempts.toArray(),
    database.verbAttempts.toArray(),
    database.listeningAttempts.toArray(),
  ])
  const reclassified = errors.filter((error) => {
    if (error.category !== 'word-order') return false
    const category = inferErrorCategoryFromText(
      error.componentKey,
      error.rule,
      error.original,
      error.correction,
    )
    if (category === 'word-order') return false
    error.category = category
    return true
  })
  if (reclassified.length) await database.errors.bulkPut(reclassified)
  const events: LearningEvidenceEvent[] = []
  const add = (input: EvidenceInput) => events.push(buildEvidenceEvent(input))

  for (const task of tasks) add({ kind: 'task-completed', domain: 'route', componentKey: `week-${task.weekId}-${task.category}`, contribution: 1, occurredAt: task.completedAt ?? task.updatedAt, sourceTable: 'tasks', sourceId: task.id, summary: `完成任务：${task.title}` })
  for (const entry of vocabulary) {
    add({ kind: 'vocabulary-captured', domain: 'vocabulary', componentKey: entry.topic || entry.wordFamily || entry.lemma || entry.term, contribution: 0.55, occurredAt: entry.createdAt, sourceTable: 'vocabulary', sourceId: entry.id, summary: `收录词汇：${entry.term}`, metadata: { term: entry.term, topic: entry.topic, wordFamily: entry.wordFamily } })
    if (entry.status === 'mature') add({ kind: 'vocabulary-mastered', domain: 'vocabulary', componentKey: entry.topic || entry.wordFamily || entry.lemma || entry.term, contribution: 1.1, occurredAt: entry.updatedAt, sourceTable: 'vocabulary', sourceId: entry.id, summary: `掌握词汇：${entry.term}` })
  }
  const sourcedAttemptIds = new Set(errors.filter((error) => error.sourceType === 'exercise' && error.sourceId).map((error) => error.sourceId))
  for (const attempt of attempts) {
    const componentKey = attempt.conceptKey || 'general-practice'
    if (attempt.correct) add({ kind: 'exercise-correct', domain: 'grammar', componentKey, contribution: 0.7, occurredAt: attempt.attemptedAt, sourceTable: 'exerciseAttempts', sourceId: attempt.id, summary: `练习答对：${attempt.questionId}` })
    else if (!sourcedAttemptIds.has(attempt.id)) add({ kind: 'exercise-error', domain: 'grammar', componentKey, contribution: 0.08, errorDebtDelta: 1, occurredAt: attempt.attemptedAt, sourceTable: 'exerciseAttempts', sourceId: attempt.id, summary: `练习错答：${attempt.questionId}` })
  }
  for (const review of vocabularyReviews) {
    const entry = vocabulary.find((item) => item.id === review.entryId)
    const componentKey = entry?.topic || entry?.wordFamily || entry?.lemma || entry?.term || review.entryId
    if (review.passed) add({ kind: entry?.status === 'mature' ? 'vocabulary-mastered' : 'exercise-correct', domain: 'vocabulary', componentKey, contribution: entry?.status === 'mature' ? 1.1 : 0.45, occurredAt: review.attemptedAt, sourceTable: 'vocabularyReviews', sourceId: review.id, summary: `词汇回忆成功：${entry?.term ?? review.entryId}` })
    else if (!errors.some((error) => error.sourceType === 'vocabulary' && error.sourceId === review.entryId)) add({ kind: 'exercise-error', domain: 'vocabulary', componentKey, contribution: 0.05, errorDebtDelta: 1, occurredAt: review.attemptedAt, sourceTable: 'vocabularyReviews', sourceId: review.id, summary: `词汇回忆失败：${entry?.term ?? review.entryId}` })
  }
  for (const attempt of verbAttempts) {
    if (attempt.correct && attempt.assisted) continue
    const verb = await database.verbs.get(attempt.verbId)
    const componentKey = `verb-${verb?.lemma ?? attempt.verbId}-${attempt.tense}`
    if (attempt.correct) add({ kind: 'exercise-correct', domain: 'grammar', componentKey, contribution: attempt.transferValid === true ? 0.9 : 0.6, occurredAt: attempt.attemptedAt, sourceTable: 'verbAttempts', sourceId: attempt.id, summary: `动词变位正确：${attempt.prompt}` })
    else if (!errors.some((error) => error.sourceType === 'verb' && error.sourceId === attempt.id)) add({ kind: 'exercise-error', domain: 'grammar', componentKey, contribution: 0.08, errorDebtDelta: 1, occurredAt: attempt.attemptedAt, sourceTable: 'verbAttempts', sourceId: attempt.id, summary: `动词变位错答：${attempt.prompt}` })
  }
  for (const error of errors) add({ kind: 'exercise-error', domain: error.sourceType === 'vocabulary' ? 'vocabulary' : error.sourceType === 'listening' ? 'listening' : 'grammar', componentKey: error.componentKey || error.category || error.rule, contribution: 0, errorDebtDelta: 1, occurredAt: error.createdAt, sourceTable: 'errors', sourceId: error.id, summary: `待修复错误：${error.original}` })
  for (const retest of errorRetests.filter((item) => item.passed)) {
    const error = errors.find((item) => item.id === retest.errorId)
    add({ kind: 'error-retest-passed', domain: error?.sourceType === 'vocabulary' ? 'vocabulary' : error?.sourceType === 'listening' ? 'listening' : 'grammar', componentKey: error?.componentKey || error?.category || error?.rule || 'review', contribution: 0.8, errorDebtDelta: -1, occurredAt: retest.attemptedAt, sourceTable: 'errorRetests', sourceId: retest.id, summary: `错题复测通过：${error?.correction ?? retest.errorId}` })
  }
  for (const version of writingVersions.filter((item) => !item.sourceSnapshot)) add({ kind: 'writing-revision', domain: 'writing', componentKey: `project-${version.projectId}`, contribution: version.kind === 'final' ? 1.1 : 0.35, occurredAt: version.createdAt, sourceTable: 'writingVersions', sourceId: version.id, summary: `写作版本：${version.kind}` })
  for (const attempt of listeningAttempts) add({
    kind: 'listening-microdictation',
    domain: 'listening',
    componentKey: `episode-${attempt.episodeId}`,
    contribution: attempt.independent ? Math.max(0.1, attempt.accuracy) : 0.1,
    occurredAt: attempt.createdAt,
    sourceTable: 'listeningAttempts',
    sourceId: attempt.id,
    summary: `听辨证据：${attempt.episodeTitle}`,
    metadata: { accuracy: attempt.accuracy, independent: attempt.independent === true },
  })

  const currentEvents = await database.evidenceEvents.toArray()
  const legacyErrorEventIds = currentEvents.filter((event) => {
    if (event.kind !== 'exercise-error') return false
    if (event.sourceTable === 'exerciseAttempts') return sourcedAttemptIds.has(event.sourceId)
    if (event.sourceTable === 'verbAttempts') return errors.some((error) => error.sourceType === 'verb' && error.sourceId === event.sourceId)
    if (event.sourceTable === 'vocabularyReviews') {
      const review = vocabularyReviews.find((item) => item.id === event.sourceId)
      return Boolean(review && errors.some((error) => error.sourceType === 'vocabulary' && error.sourceId === review.entryId))
    }
    return false
  }).map((event) => event.id)

  const canonicalRetestIdBySource = new Map(events
    .filter((event) => event.kind === 'error-retest-passed')
    .map((event) => [event.sourceId, event.id]))
  const legacyRetestEventIds = currentEvents
    .filter((event) => event.kind === 'error-retest-passed'
      && event.sourceTable === 'errorRetests'
      && canonicalRetestIdBySource.has(event.sourceId)
      && canonicalRetestIdBySource.get(event.sourceId) !== event.id)
    .map((event) => event.id)
  const unverifiedGrammarEventIds = currentEvents
    .filter((event) => event.sourceTable === 'grammar')
    .map((event) => event.id)

  const identity = (event: LearningEvidenceEvent) => [event.kind, event.domain, event.componentKey, event.sourceTable, event.sourceId].join('|')
  const currentIdentityCounts = new Map<string, number>()
  for (const event of currentEvents) currentIdentityCounts.set(identity(event), (currentIdentityCounts.get(identity(event)) ?? 0) + 1)
  const generatedIds = new Set(events.map((event) => event.id))
  const redundantAggregateIds = currentEvents
    .filter((event) => generatedIds.has(event.id) && (currentIdentityCounts.get(identity(event)) ?? 0) > 1)
    .map((event) => event.id)
  const idsToDelete = [...new Set([...legacyErrorEventIds, ...legacyRetestEventIds, ...unverifiedGrammarEventIds, ...redundantAggregateIds])]

  await database.transaction('rw', database.evidenceEvents, database.skillStates, async () => {
    if (idsToDelete.length) await database.evidenceEvents.bulkDelete(idsToDelete)
    const remaining = await database.evidenceEvents.toArray()
    const existingIds = new Set(remaining.map((event) => event.id))
    const existingIdentities = new Set(remaining.map(identity))
    const missing = events.filter((event) => !existingIds.has(event.id) && !existingIdentities.has(identity(event)))
    if (missing.length) await database.evidenceEvents.bulkAdd(missing)
    await rebuildSkillStates(database)
  })
}
