import { z } from 'zod'
import { db, migrateLegacyWritingProjects, type ParcoursDatabase } from '@/db/db'
import { grammarEvidenceErrors } from '@/lib/grammarMastery'
import { countFrenchWords } from '@/lib/frenchWordCount'
import { isValidLocalISODate, toLocalISODate } from '@/lib/dates'
import { isCanonicalPortfolioLayout, portfolioEligibility, writingChainErrors } from '@/lib/portfolio'
import { MAX_TASK_ACTUAL_MINUTES } from '@/lib/taskTracking'
import { vocabularyCaptureErrors } from '@/lib/vocabularyEvidence'
import { exercisePedagogyReviewSchema, pedagogyReviewMatchesQuestions } from '@/lib/exercisePedagogyReview'
import { flushLessonStudyWrites } from '@/lib/lessonStudyPersistence'
import { flushMaterialStudyWrites } from '@/lib/materialStudy'
import { flushPracticeDraftWrites } from '@/lib/practicePersistence'
import { flushErrorRetestDraftWrites } from '@/lib/errorRetestPersistence'
import { flushWritingDraftWrites } from '@/lib/writingDraftFlush'
import { flushPracticeGenerationWrites, interruptPracticeGenerations } from '@/lib/practiceGeneration'
import type { BackupPayload } from '@/types/domain'

export const BACKUP_SCHEMA_VERSION = 6

const id = z.string().min(1)
const text = z.string()
const nonEmptyText = z.string().min(1)
const localDate = z.string().refine(isValidLocalISODate, '不是有效的 YYYY-MM-DD 日历日期')
const timestamp = z.iso.datetime({ offset: true })
const level = z.enum(['diagnostic', 'A1', 'A2', 'B1', 'B2'])
const learningLevel = z.enum(['A1', 'A2', 'B1', 'B2'])
const taskCategory = z.enum(['vocabulary', 'grammar', 'input', 'writing', 'review'])
const errorCategory = z.enum(['article-gender', 'tense', 'mood', 'pronoun-position', 'preposition', 'agreement', 'orthography', 'word-order', 'collocation', 'register', 'cohesion'])

const settingsSchema = z.object({
  id: z.literal('primary'), startDate: localDate, weeklyMinutes: z.number().int().positive(),
  currentLevel: level.default('diagnostic'),
  targetLevel: learningLevel.default('B2'),
  placementMode: z.enum(['self-assessed', 'diagnostic']).default('diagnostic'),
  placementUpdatedAt: timestamp.default('1970-01-01T00:00:00.000Z'),
  diagnosticLevel: learningLevel.optional(), diagnosticUpdatedAt: timestamp.optional(),
  createdAt: timestamp, updatedAt: timestamp,
}).passthrough()
const taskSchema = z.object({
  id, weekId: z.number().int().min(1).max(64), category: taskCategory, title: nonEmptyText,
  required: z.boolean(), plannedMinutes: z.number().int().nonnegative(), actualMinutes: z.number().int().min(0).max(MAX_TASK_ACTUAL_MINUTES),
  scheduledDate: localDate, status: z.enum(['planned', 'in-progress', 'completed', 'skipped']),
  completedAt: timestamp.optional(), updatedAt: timestamp,
}).passthrough()
const vocabularySchema = z.object({
  id, term: nonEmptyText, meaning: nonEmptyText, partOfSpeech: text,
  genderOrConjugation: text, fixedPreposition: text,
  collocations: z.tuple([text, text]), wordFamily: text, antonymOrConfusable: text,
  personalExample: text, register: z.enum(['formal', 'neutral', 'informal']),
  topic: text, level: learningLevel, source: text, recallPrompt: text.optional(), isWritingChunk: z.boolean(),
  epoch: z.number().int().positive(), epochStartedAt: localDate,
  checkpointIndex: z.number().int().min(0).max(5), nextReviewDate: z.union([localDate, z.literal('')]),
  status: z.enum(['learning', 'mature']), createdAt: timestamp, updatedAt: timestamp,
}).passthrough()
const vocabularyReviewSchema = z.object({
  id, entryId: id, epoch: z.number().int().positive(), checkpointIndex: z.number().int().min(0).max(5),
  sessionId: id.optional(),
  attemptedAt: timestamp, recallRate: z.number().min(0).max(1), passed: z.boolean(),
}).passthrough()
const grammarSchema = z.object({
  id, grammarKey: nonEmptyText, title: nonEmptyText, level: learningLevel, rule: text, contrast: text,
  controlledCorrect: z.number().int().nonnegative(), controlledTotal: z.number().int().nonnegative(),
  transformations: z.array(text), personalExamples: z.array(text), writingProjectId: id.optional(),
  writingUsageCount: z.number().int().nonnegative(), writingVerified: z.boolean(), rationale: text,
  firstCompletedAt: localDate.optional(), retestAt: localDate.optional(), retestScore: z.number().min(0).max(1).optional(),
  updatedAt: timestamp,
}).passthrough()
const writingProjectSchema = z.object({
  id, weekId: z.number().int().min(1).max(64).optional(), title: nonEmptyText, level,
  genre: nonEmptyText, workType: z.enum(['practice', 'formal-letter', 'argumentative', 'arts-review', 'narrative', 'long-form', 'timed-b2']),
  targetMin: z.number().int().nonnegative(), targetMax: z.number().int().positive(),
  timed: z.boolean(), status: z.enum(['draft', 'final']), portfolioSlotId: id.optional(),
  draftBody: text.optional(), draftNote: text.optional(), draftUpdatedAt: timestamp.optional(),
  createdAt: timestamp, updatedAt: timestamp,
}).passthrough()
const writingVersionSchema = z.object({
  id, projectId: id, kind: z.enum(['initial', 'revision-content', 'revision-language', 'final', 'restored']),
  body: nonEmptyText, note: text, wordCount: z.number().int().nonnegative(), createdAt: timestamp,
  sourceSnapshot: z.boolean().optional(),
}).passthrough().refine((version) => !version.sourceSnapshot || version.kind === 'revision-language', { message: '批改原稿快照不能冒领写作阶段' })
const exerciseGradingSchema = z.object({
  method: z.enum(['reference', 'choice', 'deepseek', 'codex']), questionId: id, questionFingerprint: nonEmptyText,
  userAnswer: nonEmptyText, verdict: z.enum(['correct', 'incorrect']), explanation: text, correction: text.nullable(),
  model: text.optional(), reviewedAt: timestamp,
})
const errorRetestDraftSchema = z.object({
  version: z.literal(1), roundKey: nonEmptyText, contextBinding: nonEmptyText, answer: text,
  status: z.enum(['editing', 'pending']), grading: exerciseGradingSchema.optional(), reviewMessage: text.optional(), updatedAt: timestamp,
}).refine((draft) => (draft.status !== 'pending' || Boolean(draft.answer.trim()))
  && (!draft.grading || (draft.status === 'pending' && draft.grading.userAnswer === draft.answer.trim())), { message: '复测草稿与核对答案不一致' })
const errorSchema = z.object({
  id, original: nonEmptyText,
  category: errorCategory,
  correction: nonEmptyText, rule: nonEmptyText, componentKey: text.optional(), newExample: nonEmptyText,
  sourceType: z.enum(['writing', 'grammar', 'exercise', 'verb', 'listening', 'vocabulary']).optional(), sourceId: id.optional(), sourceDetached: z.boolean(),
  nextRetestDate: z.union([localDate, z.literal('')]), status: z.enum(['pending', 'passed']), createdAt: timestamp, updatedAt: timestamp,
  retestDraft: errorRetestDraftSchema.optional(),
  retestPrompt: nonEmptyText.max(6000).optional(),
  retestAnswerUnit: z.enum(['sentence', 'fragment', 'target']).optional(),
  retestAnswer: nonEmptyText.max(4000).optional(),
}).passthrough().refine((entry) => !entry.retestDraft || (entry.status === 'pending'
  && entry.retestDraft.roundKey === JSON.stringify(['error-retest', entry.id, entry.createdAt, entry.nextRetestDate])), { message: '复测草稿与当前到期轮次不一致' })
const errorRetestSchema = z.object({
  id, errorId: id, answer: nonEmptyText.optional(), attemptedAt: timestamp, passed: z.boolean(), nextRetestDate: localDate.optional(),
  grading: exerciseGradingSchema.optional(), submissionId: nonEmptyText.optional(), contextBinding: nonEmptyText.optional(),
}).passthrough().refine((attempt) => !attempt.grading || (attempt.grading.userAnswer === attempt.answer
  && (attempt.grading.verdict === 'correct') === attempt.passed && Boolean(attempt.submissionId) && Boolean(attempt.contextBinding)), { message: '复测凭据与已保存结果不一致' })
const portfolioSlotSchema = z.object({
  id, type: z.enum(['formal-letter', 'argumentative', 'arts-review', 'narrative', 'long-form', 'timed-b2']),
  label: nonEmptyText, position: z.number().int().min(1).max(8), projectId: id.optional(),
}).passthrough()
const sessionSchema = z.object({
  id, kind: z.enum(['practice', 'writing', 'listening', 'reading']), taskId: id.optional(), unitId: id.optional(), sourceId: id.optional(),
  startedAt: timestamp, lastActiveAt: timestamp, endedAt: timestamp.optional(), activeSeconds: z.number().int().nonnegative(),
  activeSecondsByDate: z.record(localDate, z.number().int().nonnegative()).optional(),
  status: z.enum(['active', 'completed', 'abandoned']), score: z.number().min(0).max(1).optional(),
}).passthrough()
const exerciseQuestionSchema = z.object({
  id, type: z.enum(['multiple-choice', 'fill-blank', 'rewrite']), prompt: nonEmptyText,
  options: z.array(text), answer: nonEmptyText, acceptableAnswers: z.array(text), explanation: nonEmptyText,
  conceptKey: text.optional(), fingerprint: text.optional(), difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
  qualityStatus: z.enum(['pending', 'validated', 'rejected']).optional(), qualityIssues: z.array(text).optional(),
  replacementType: z.enum(['multiple-choice', 'fill-blank', 'rewrite']).optional(), replacementDifficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(), retestErrorId: id.optional(),
  retestPolicy: z.enum(['closed', 'semantic']).optional(), retestContextBinding: nonEmptyText.optional(), retestRoundKey: nonEmptyText.optional(),
  answerUnit: z.enum(['sentence', 'fragment']).optional(),
}).passthrough()
const practiceDraftBase = {
  contextKey: text, index: z.number().int().nonnegative(), answer: text, revealed: z.boolean(),
  elapsedSeconds: z.number().finite().nonnegative(), updatedAt: timestamp,
}
const practiceDraftSchema = z.discriminatedUnion('version', [
  z.object({ ...practiceDraftBase, version: z.literal(1), outcomes: z.array(z.boolean()) }),
  z.object({ ...practiceDraftBase, version: z.literal(2), summary: z.boolean(), responses: z.record(id, z.object({
    answer: text, status: z.enum(['pending', 'correct', 'incorrect']), grading: exerciseGradingSchema.optional(), reviewMessage: text.optional(),
  })) }),
])
const exerciseSetSchema = z.object({
  updatedAt: timestamp.optional(),
  practiceState: z.enum(['active', 'completed', 'dismissed']).optional(),
  draft: practiceDraftSchema.optional(),
  scope: z.enum(['unit', 'level']).optional(),
  id, unitId: id, taskId: id.optional(), title: nonEmptyText, instructions: nonEmptyText, level,
  questions: z.array(exerciseQuestionSchema).min(1), generator: z.enum(['local', 'deepseek', 'codex', 'hybrid']), model: text.optional(), reviewModel: text.optional(),
  aiRepairAttempts: z.number().int().nonnegative().optional(), aiRepairedQuestionCount: z.number().int().nonnegative().optional(), localReplacementCount: z.number().int().nonnegative().optional(),
  pedagogyReview: exercisePedagogyReviewSchema.optional(),
  durationMinutes: z.number().int().min(1).max(90).optional(), learnerContextHash: text.optional(), generationReason: text.optional(), createdAt: timestamp,
}).passthrough().refine((set) => !set.draft || (
  set.draft.index < set.questions.length && (set.draft.version === 1
    ? set.draft.outcomes.length <= set.questions.length && set.draft.outcomes.length === set.draft.index + (set.draft.revealed ? 1 : 0)
    : Object.entries(set.draft.responses).every(([id, response]) => set.questions.some((q) => q.id === id)
      && (response.status !== 'pending' || response.answer.trim().length > 0)
      && (!response.grading || (response.grading.questionId === id && response.grading.userAnswer === response.answer && (response.status === 'pending' || response.grading.verdict === response.status)))))
), { message: '练习续练位置与题目数量不一致' }).refine((set) => !set.pedagogyReview || (set.scope !== 'level'
  && ((set.level === 'B1' && set.pedagogyReview.rubric === 'b1-pc-imp-v1')
    || (set.level === 'B2' && set.pedagogyReview.rubric === 'b2-grammar-v1'))
  && pedagogyReviewMatchesQuestions(set.pedagogyReview, set.questions)), { message: '教学审核记录与最终题组不一致' })
const exerciseAttemptSchema = z.object({
  id, setId: id, questionId: id, sessionId: id, answer: text, correct: z.boolean(), score: z.number().min(0).max(1), feedback: text, attemptedAt: timestamp,
  conceptKey: text.optional(), fingerprint: text.optional(), errorId: id.optional(),
  grading: exerciseGradingSchema.optional(), submissionId: text.optional(),
}).passthrough()
const listeningAttemptSchema = z.object({
  id, sessionId: id, episodeId: id, episodeTitle: nonEmptyText, episodeUrl: nonEmptyText, learnerText: text,
  segmentIndex: z.number().int().nonnegative().optional(), independent: z.boolean().optional(),
  referenceWordCount: z.number().int().nonnegative(), accuracy: z.number().min(0).max(1), substitutions: z.number().int().nonnegative(),
  insertions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(),
  referenceSource: z.enum(['official', 'local-model-verified']).optional(), referenceModelId: text.optional(), createdAt: timestamp,
}).passthrough()
const localTranscriptSchema = z.object({
  id, episodeId: id, episodeTitle: nonEmptyText,
  sourceKind: z.enum(['rfi', 'edito-student', 'edito-workbook', 'external']),
  text: nonEmptyText, language: nonEmptyText, segmentsJson: text,
  modelId: nonEmptyText, modelLabel: nonEmptyText, modelVariant: nonEmptyText, engineVersion: nonEmptyText,
  backend: nonEmptyText, device: text.optional(), audioSeconds: z.number().nonnegative(), inferenceMs: z.number().nonnegative(),
  truncated: z.boolean(), status: z.enum(['machine-draft', 'verified']),
  createdAt: timestamp, updatedAt: timestamp, verifiedAt: timestamp.optional(),
}).passthrough()
const aiAnalysisSchema = z.object({
  id, kind: z.enum(['writing', 'dictation']), sourceId: id, model: nonEmptyText, summary: text, detailsJson: text, createdAt: timestamp,
}).passthrough()
const preferenceSchema = z.object({
  id: z.literal('primary'), aiModel: text.optional(), aiReasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(), transcriptionModel: text.optional(),
  practiceGenerations: z.array(z.object({
    version: z.literal(1), id,
    request: z.object({ contextKey: nonEmptyText, unitId: id, taskId: id.optional(), scope: z.enum(['unit', 'level']),
      count: z.union([z.literal(6), z.literal(8), z.literal(25), z.literal(50), z.literal(75)]), mode: z.enum(['ai', 'local']),
      sourceText: text, focusErrorIds: z.array(id), includeNotDue: z.boolean(),
      reasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']),
    }).refine((request) => request.contextKey === JSON.stringify([request.unitId, request.taskId ?? null, [...request.focusErrorIds].sort()]),
      { message: '出题请求与恢复上下文不一致' }),
    status: z.enum(['running', 'interrupted', 'cancelled', 'failed', 'saving', 'save-failed', 'saved']),
    message: text, candidate: exerciseSetSchema.optional(), resultSetId: id.optional(), sourceNotice: text.optional(),
    createdAt: timestamp, updatedAt: timestamp,
  }).refine((record) => (!record.candidate || (record.candidate.unitId === record.request.unitId
    && record.candidate.scope === record.request.scope && record.candidate.questions.length === record.request.count
    && record.candidate.draft?.contextKey === record.request.contextKey))
    && (!['saving', 'save-failed'].includes(record.status) || Boolean(record.candidate))
    && (record.status !== 'saved' || Boolean(record.resultSetId)), { message: '待保存题组与出题请求不一致' }))
    .refine((records) => new Set(records.map((record) => record.request.contextKey)).size === records.length, { message: '出题恢复上下文重复' }).optional(),
  terrainView: z.enum(['growth', 'vocabulary', 'grammar']).optional(),
  terrainRotationX: z.number().min(-90).max(90).optional(), terrainRotationY: z.number().optional(),
  terrainZoom: z.number().min(0.55).max(1.8).optional(), terrainReducedMotion: z.boolean().optional(), updatedAt: timestamp,
}).passthrough()
const evidenceEventSchema = z.object({
  id, kind: z.enum(['task-completed', 'vocabulary-captured', 'vocabulary-mastered', 'grammar-evidence', 'grammar-transfer', 'exercise-correct', 'exercise-error', 'error-retest-passed', 'listening-gist', 'listening-microdictation', 'writing-revision']),
  domain: z.enum(['route', 'vocabulary', 'grammar', 'listening', 'writing', 'review']), componentKey: nonEmptyText,
  contribution: z.number(), errorDebtDelta: z.number(), occurredAt: timestamp,
  sourceTable: z.enum(['tasks', 'vocabulary', 'vocabularyReviews', 'grammar', 'exerciseAttempts', 'listeningAttempts', 'verbAttempts', 'errors', 'errorRetests', 'listeningScaffolds', 'writingVersions']),
  sourceId: id, summary: nonEmptyText, metadataJson: text,
}).passthrough()
const skillStateSchema = z.object({
  id, domain: z.enum(['vocabulary', 'grammar', 'listening', 'writing', 'review']), label: nonEmptyText,
  mastery: z.number().min(0).max(1), confidence: z.number().min(0).max(1), attempts: z.number().int().nonnegative(),
  correctAttempts: z.number().int().nonnegative(), evidenceCount: z.number().int().nonnegative(), errorDebt: z.number().nonnegative(),
  lastPracticedAt: timestamp.optional(), nextReviewDate: localDate.optional(), updatedAt: timestamp,
}).passthrough()
const vocabularyRelationSchema = z.object({
  id, entryId: id, relatedEntryId: id.optional(), relatedTerm: nonEmptyText,
  type: z.enum(['etymology', 'root', 'derived', 'inflection', 'collocation', 'confusable']), note: text, source: text, createdAt: timestamp,
}).passthrough()
const verbSchema = z.object({
  id, lemma: nonEmptyText, meaning: nonEmptyText, group: z.enum(['first', 'second', 'third', 'auxiliary']), auxiliary: z.enum(['avoir', 'être']),
  pastParticiple: nonEmptyText, presentParticiple: nonEmptyText, pronominal: z.boolean(), level: learningLevel,
  formsJson: text, source: text, createdAt: timestamp, updatedAt: timestamp,
}).passthrough()
const verbAttemptSchema = z.object({
  id, verbId: id, tense: nonEmptyText, person: nonEmptyText, prompt: nonEmptyText, answer: text, expected: nonEmptyText,
  correct: z.boolean(), assisted: z.boolean().optional(), transferSentence: text.optional(), attemptedAt: timestamp,
}).passthrough()
const writingCorrectionSchema = z.object({
  id, projectId: id, versionId: id.optional(), startOffset: z.number().int().nonnegative(), endOffset: z.number().int().nonnegative(),
  sourceStartOffset: z.number().int().nonnegative().optional(), sourceEndOffset: z.number().int().nonnegative().optional(),
  original: text, replacement: nonEmptyText, explanationZh: nonEmptyText,
  kind: z.enum(['language-error', 'expression-suggestion']).optional(),
  category: errorCategory.optional(),
  status: z.enum(['pending', 'accepted', 'rejected']), createdAt: timestamp, updatedAt: timestamp,
}).passthrough().refine((correction) => correction.kind === 'expression-suggestion' || correction.category !== undefined,
  '语言修正缺少错误分类')
const listeningScaffoldSchema = z.object({
  id, sessionId: id, episodeId: id, stage: z.enum(['gist', 'segment-replay', 'hint', 'transcript', 'microdictation', 'transfer']),
  segmentIndex: z.number().int().nonnegative().optional(), learnerText: text, score: z.number().min(0).max(1).optional(),
  transcriptRevealed: z.boolean(), createdAt: timestamp,
}).passthrough()

const materialStudySchema = z.object({
  id, lessonId: id, lessonVersion: z.number().int().positive(),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/i), stepId: id, questionId: id.optional(),
  readingPosition: z.object({ stepId: id, questionId: id.optional(), blockId: id, page: z.number().int().nonnegative() }).strict().optional(),
  phraseId: id.optional(),
  answers: z.record(id, text),
  attempts: z.array(z.object({ id, questionId: id, answer: z.string().trim().min(1), correct: z.boolean(), assisted: z.boolean(), attemptedAt: timestamp })),
  revealedQuestionIds: z.array(id), outputDraft: text,
  savedOutput: z.object({ body: z.string().trim().min(1), savedAt: timestamp }).optional(),
  audio: z.object({ sourceSha256: z.string().regex(/^[a-f0-9]{64}$/i), duration: z.number().positive(), position: z.number().nonnegative(),
    ranges: z.array(z.object({ start: z.number().nonnegative(), end: z.number().positive() })), updatedAt: timestamp,
  }).superRefine((audio, context) => {
    if (audio.position > audio.duration || audio.ranges.some((range, index) => range.start >= range.end || range.end > audio.duration
      || index > 0 && range.start <= audio.ranges[index - 1].end)) context.addIssue({ code: 'custom', message: '教材音轨位置或覆盖区间无效' })
  }).optional(),
  collectedPhraseIds: z.array(id), createdAt: timestamp, updatedAt: timestamp,
}).superRefine((study, context) => {
  if (study.id !== JSON.stringify(['material-study', study.lessonId, study.lessonVersion, study.sourceSha256])) {
    context.addIssue({ code: 'custom', message: '教材记录身份与来源版本不一致' })
  }
  for (const values of [study.attempts.map((attempt) => attempt.id), study.revealedQuestionIds, study.collectedPhraseIds]) {
    if (new Set(values).size !== values.length) context.addIssue({ code: 'custom', message: '教材记录存在重复条目' })
  }
})

const lessonStudySchema = z.object({
  id, version: z.literal(1), unitId: id, weekId: z.number().int().min(1).max(64), revision: nonEmptyText,
  phase: z.number().int().min(0).max(2), point: z.number().int().min(-1), detail: z.number().int().min(0).max(2),
  activityIndex: z.number().int().nonnegative(), sourceStart: z.number().int().nonnegative(), selectedId: id.optional(),
  expanded: z.boolean(), answers: z.record(id, text), checked: z.record(id, z.boolean()),
  createdAt: timestamp, updatedAt: timestamp,
}).refine((study) => Object.entries(study.checked).every(([key, checked]) => !checked || Boolean(study.answers[key]?.trim())),
  { message: '引导学习检查结果缺少对应答案' })

const speechSegmentSchema = z.object({
  heard: z.string(), confirmed: z.string().optional(),
  t0Ms: z.number().nonnegative(), t1Ms: z.number().nonnegative(),
}).strict()
const seanceSchema = z.object({
  id, lessonId: id, mode: z.enum(['full', 'short']),
  step: z.enum(['recall', 'input', 'speak', 'correct', 'vary', 'keep']),
  startedAt: timestamp, updatedAt: timestamp, completedAt: timestamp.optional(),
  skipped: z.array(z.enum(['recall', 'input', 'speak', 'correct', 'vary', 'keep'])),
  recall: z.array(z.object({ carryId: id, text: nonEmptyText, cueZh: z.string(), result: z.enum(['pass', 'miss']).optional(), spoken: z.string().optional() }).strict()),
  chunkIds: z.array(id),
  takes: z.array(z.object({
    id, role: z.enum(['answer', 'follow-up', 'retake', 'recall', 'shift']), question: z.string(), createdAt: timestamp,
    durationMs: z.number().nonnegative(), voicedMs: z.number().nonnegative(), pauseCount: z.number().int().nonnegative(),
    pauseRatio: z.number().min(0).max(1), modelId: z.string().optional(), segments: z.array(speechSegmentSchema),
    suspects: z.array(z.object({ segmentIndex: z.number().int().nonnegative(), ruleId: id, heard: nonEmptyText, alternative: nonEmptyText,
      choice: z.enum(['heard', 'alternative']).optional() }).strict()),
    audioId: id.optional(),
  }).strict()),
  followUps: z.array(z.object({ question: nonEmptyText, intentZh: z.string(), source: z.enum(['codex', 'lesson']) }).strict()),
  naturalVersion: z.string().optional(),
  corrections: z.array(z.object({
    id, takeId: id, segmentIndex: z.number().int().nonnegative(), original: nonEmptyText, revised: nonEmptyText,
    kind: z.enum(['error', 'suggestion']), ruleId: id.optional(), noteZh: z.string().optional(), source: z.enum(['rule', 'codex']),
  }).strict()),
  feedbackState: z.enum(['pending', 'ready', 'failed', 'local-only']).optional(), feedbackError: z.string().optional(),
  variations: z.array(z.object({ id, ruleId: id.optional(), prompt: nonEmptyText, answer: nonEmptyText, accept: z.array(z.string()), why: z.string().optional(),
    response: z.string().optional(), correct: z.boolean().optional() }).strict()),
  kept: z.object({ text: nonEmptyText, carryId: id }).strict().optional(),
}).strict()
const carryItemSchema = z.object({
  id, text: nonEmptyText, cueZh: z.string(), ruleId: id.optional(), sourceSeanceId: id, createdAt: timestamp,
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), passes: z.number().int().min(0).max(2), lastPassedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  history: z.array(z.object({ on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), result: z.enum(['pass', 'miss']), spoken: z.string().optional() }).strict()),
  archivedAt: timestamp.optional(),
}).strict()

const backupSchema = z.object({
  schemaVersion: z.number().int().positive(),
  exportedAt: timestamp,
  data: z.object({
    settings: z.array(settingsSchema).max(1),
    tasks: z.array(taskSchema),
    vocabulary: z.array(vocabularySchema),
    vocabularyReviews: z.array(vocabularyReviewSchema),
    grammar: z.array(grammarSchema),
    writingProjects: z.array(writingProjectSchema),
    writingVersions: z.array(writingVersionSchema),
    errors: z.array(errorSchema),
    errorRetests: z.array(errorRetestSchema),
    portfolioSlots: z.array(portfolioSlotSchema),
    sessions: z.array(sessionSchema).default([]),
    exerciseSets: z.array(exerciseSetSchema).default([]),
    exerciseAttempts: z.array(exerciseAttemptSchema).default([]),
    listeningAttempts: z.array(listeningAttemptSchema).default([]),
    localTranscripts: z.array(localTranscriptSchema).default([]),
    aiAnalyses: z.array(aiAnalysisSchema).default([]),
    preferences: z.array(preferenceSchema).max(1).default([]),
    evidenceEvents: z.array(evidenceEventSchema).default([]),
    skillStates: z.array(skillStateSchema).default([]),
    vocabularyRelations: z.array(vocabularyRelationSchema).default([]),
    verbs: z.array(verbSchema).default([]),
    verbAttempts: z.array(verbAttemptSchema).default([]),
    writingCorrections: z.array(writingCorrectionSchema).default([]),
    listeningScaffolds: z.array(listeningScaffoldSchema).default([]),
    materialStudies: z.array(materialStudySchema).default([]),
    lessonStudies: z.array(lessonStudySchema).default([]),
    // Added within schema 6: older archives simply have none.
    seances: z.array(seanceSchema).default([]),
    carryItems: z.array(carryItemSchema).default([]),
  }),
})

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function migrateLegacyBackupWritingData(raw: unknown): unknown {
  const root = record(raw)
  const data = record(root?.data)
  if (!root || !data || !Array.isArray(data.writingProjects)) return raw

  const writingVersions = Array.isArray(data.writingVersions) ? data.writingVersions : []
  const portfolioSlots = Array.isArray(data.portfolioSlots) ? data.portfolioSlots : []
  const schemaVersion = typeof root.schemaVersion === 'number' ? root.schemaVersion : undefined
  return {
    ...root,
    data: {
      ...data,
      writingProjects: migrateLegacyWritingProjects(
        data.writingProjects,
        writingVersions,
        portfolioSlots,
        schemaVersion,
      ),
    },
  }
}

/** Reads a chosen backup file. The Mac app's open panel also offers books and CSV files, so a wrong pick gets a plain message instead of the parser's English error. */
export async function readBackupFile(file: Pick<File, 'name' | 'text'>): Promise<unknown> {
  const wrongFile = '这不是 Parcours 备份文件。请选择导出的 .json 学习档案。'
  if (!/\.json$/iu.test(file.name)) throw new Error(wrongFile)
  try { return JSON.parse(await file.text()) as unknown } catch { throw new Error(wrongFile) }
}

export function validateBackup(raw: unknown): BackupPayload {
  const source = record(raw)
  if (typeof source?.schemaVersion === 'number' && source.schemaVersion >= 5 && source.schemaVersion <= BACKUP_SCHEMA_VERSION && !Array.isArray(record(source.data)?.materialStudies)) {
    throw new Error('学习档案结构无效：第 5 版备份缺少教材学习集合，不能安全导入。')
  }
  if (source?.schemaVersion === 6 && !Array.isArray(record(source.data)?.lessonStudies)) {
    throw new Error('学习档案结构无效：第 6 版备份缺少引导学习集合，不能安全导入。')
  }
  const result = backupSchema.safeParse(migrateLegacyBackupWritingData(raw))
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? ''
    const detail = /\p{Script=Han}/u.test(message) ? `：${message}` : ''
    throw new Error(`学习档案结构无效${detail}。请确认备份来自兼容版本的 Parcours。`, { cause: result.error })
  }
  const parsed = result.data
  if (parsed.schemaVersion > BACKUP_SCHEMA_VERSION) throw new Error('备份来自更新版本，当前应用无法安全导入')
  if (parsed.schemaVersion < 1) throw new Error('备份版本无效')
  parsed.schemaVersion = BACKUP_SCHEMA_VERSION

  const vocabIds = new Set(parsed.data.vocabulary.map((item) => item.id))
  const projectIds = new Set(parsed.data.writingProjects.map((item) => item.id))
  const grammarIds = new Set(parsed.data.grammar.map((item) => item.id))
  const errorIds = new Set(parsed.data.errors.map((item) => item.id))
  const usedPortfolioProjects = new Set<string>()

  const identifiedCollections = [
    ['任务', parsed.data.tasks], ['词汇', parsed.data.vocabulary], ['词汇复习', parsed.data.vocabularyReviews],
    ['语法', parsed.data.grammar], ['写作', parsed.data.writingProjects], ['写作版本', parsed.data.writingVersions],
    ['错误', parsed.data.errors], ['错误复测', parsed.data.errorRetests], ['作品集槽位', parsed.data.portfolioSlots],
    ['学习会话', parsed.data.sessions], ['练习集', parsed.data.exerciseSets], ['练习作答', parsed.data.exerciseAttempts],
    ['听写记录', parsed.data.listeningAttempts], ['本地转录', parsed.data.localTranscripts], ['AI 分析', parsed.data.aiAnalyses],
    ['应用偏好', parsed.data.preferences],
    ['学习证据事件', parsed.data.evidenceEvents], ['能力状态', parsed.data.skillStates],
    ['词汇关系', parsed.data.vocabularyRelations], ['动词', parsed.data.verbs], ['动词练习', parsed.data.verbAttempts],
    ['写作修正', parsed.data.writingCorrections], ['听力脚手架', parsed.data.listeningScaffolds], ['教材学习', parsed.data.materialStudies],
    ['引导学习', parsed.data.lessonStudies], ['口语课', parsed.data.seances], ['带走的句子', parsed.data.carryItems],
  ] as const
  for (const [label, collection] of identifiedCollections) {
    if (new Set(collection.map((item) => item.id)).size !== collection.length) throw new Error(`${label}存在重复 ID`)
  }
  const lessonVersions = parsed.data.lessonStudies.map((study) => JSON.stringify([study.unitId, study.revision]))
  if (new Set(lessonVersions).size !== lessonVersions.length) throw new Error('同一课文版本存在重复的引导学习记录')

  for (const task of parsed.data.tasks) {
    if (task.status === 'completed' && !task.completedAt) throw new Error(`完成任务缺少完成时间：${task.id}`)
    if (task.status !== 'completed' && task.completedAt) throw new Error(`未完成任务不应保留完成时间：${task.id}`)
  }
  for (const session of parsed.data.sessions) {
    if (!session.activeSecondsByDate) continue
    const dailyTotal = Object.values(session.activeSecondsByDate).reduce((sum, seconds) => sum + seconds, 0)
    if (dailyTotal !== session.activeSeconds) throw new Error(`学习会话的每日活动时长与总时长不一致：${session.id}`)
  }
  for (const entry of parsed.data.vocabulary) {
    const captureErrors = vocabularyCaptureErrors(entry)
    if (captureErrors.length) throw new Error(`词汇记录不完整：${entry.id}；${captureErrors.join('；')}`)
    if (entry.status === 'learning' && !isValidLocalISODate(entry.nextReviewDate)) throw new Error(`学习中词条缺少有效复习日：${entry.id}`)
    if (entry.status === 'mature' && entry.nextReviewDate) throw new Error(`成熟词条不应保留下次复习日：${entry.id}`)
  }

  for (const review of parsed.data.vocabularyReviews) {
    if (!vocabIds.has(review.entryId)) throw new Error(`词汇复习记录引用不存在的词条：${review.entryId}`)
  }
  for (const version of parsed.data.writingVersions) {
    if (!projectIds.has(version.projectId)) throw new Error(`写作版本引用不存在的项目：${version.projectId}`)
    if (countFrenchWords(version.body) !== version.wordCount) throw new Error(`写作版本字数与正文不一致：${version.id}`)
  }
  for (const record of parsed.data.grammar) {
    if (record.writingProjectId && !projectIds.has(record.writingProjectId)) throw new Error(`语法证据引用不存在的写作：${record.writingProjectId}`)
    const evidenceErrors = grammarEvidenceErrors(record, toLocalISODate())
    if (evidenceErrors.length) throw new Error(`语法证据无效：${record.id}；${evidenceErrors.join('；')}`)
  }
  for (const entry of parsed.data.errors) {
    if (!entry.sourceDetached && Boolean(entry.sourceId) !== Boolean(entry.sourceType)) throw new Error(`错误来源类型与 ID 必须成对存在：${entry.id}`)
    if (entry.sourceDetached && (entry.sourceId || !entry.sourceType)) throw new Error(`已解除来源的错误必须保留来源类型且清除来源 ID：${entry.id}`)
    if (entry.sourceId && entry.sourceType === 'writing' && !projectIds.has(entry.sourceId)) throw new Error(`错误记录引用不存在的写作：${entry.sourceId}`)
    if (entry.sourceId && entry.sourceType === 'grammar' && !grammarIds.has(entry.sourceId)) throw new Error(`错误记录引用不存在的语法：${entry.sourceId}`)
    if (entry.status === 'pending' && !isValidLocalISODate(entry.nextRetestDate)) throw new Error(`待复测错误缺少有效日期：${entry.id}`)
    if (entry.status === 'passed' && entry.nextRetestDate) throw new Error(`已通过错误不应保留下次复测日：${entry.id}`)
  }
  for (const retest of parsed.data.errorRetests) {
    if (!errorIds.has(retest.errorId)) throw new Error(`错误复测引用不存在的错误：${retest.errorId}`)
  }
  const sessionIds = new Set(parsed.data.sessions.map((item) => item.id))
  const exerciseSetIds = new Set(parsed.data.exerciseSets.map((item) => item.id))
  const exerciseAttemptIds = new Set(parsed.data.exerciseAttempts.map((item) => item.id))
  for (const attempt of parsed.data.exerciseAttempts) {
    if (!exerciseSetIds.has(attempt.setId)) throw new Error(`练习作答引用不存在的题组：${attempt.setId}`)
    if (!sessionIds.has(attempt.sessionId)) throw new Error(`练习作答引用不存在的会话：${attempt.sessionId}`)
  }
  for (const entry of parsed.data.errors) {
    if (entry.sourceId && entry.sourceType === 'exercise' && !exerciseAttemptIds.has(entry.sourceId)) throw new Error(`错误记录引用不存在的练习作答：${entry.sourceId}`)
    if (entry.sourceId && entry.sourceType === 'vocabulary' && !vocabIds.has(entry.sourceId)) throw new Error(`错误记录引用不存在的词条：${entry.sourceId}`)
  }
  for (const attempt of parsed.data.listeningAttempts) {
    if (!sessionIds.has(attempt.sessionId)) throw new Error(`听写记录引用不存在的会话：${attempt.sessionId}`)
    if (attempt.referenceSource === 'local-model-verified' && !attempt.referenceModelId) throw new Error(`本地模型听写记录缺少模型来源：${attempt.id}`)
  }
  const verbIds = new Set(parsed.data.verbs.map((item) => item.id))
  const versionIds = new Set(parsed.data.writingVersions.map((item) => item.id))
  const scaffoldIds = new Set(parsed.data.listeningScaffolds.map((item) => item.id))
  for (const event of parsed.data.evidenceEvents) {
    try { JSON.parse(event.metadataJson) } catch { throw new Error(`学习证据 metadata 不是有效 JSON：${event.id}`) }
    if (event.sourceTable === 'exerciseAttempts' && !exerciseAttemptIds.has(event.sourceId)) throw new Error(`学习证据引用不存在的练习作答：${event.sourceId}`)
    if (event.sourceTable === 'listeningScaffolds' && !scaffoldIds.has(event.sourceId)) throw new Error(`学习证据引用不存在的听力记录：${event.sourceId}`)
    if (event.sourceTable === 'listeningAttempts' && !parsed.data.listeningAttempts.some((item) => item.id === event.sourceId)) throw new Error(`学习证据引用不存在的听写记录：${event.sourceId}`)
    if (event.sourceTable === 'verbAttempts' && !parsed.data.verbAttempts.some((item) => item.id === event.sourceId)) throw new Error(`学习证据引用不存在的动词练习：${event.sourceId}`)
  }
  for (const relation of parsed.data.vocabularyRelations) {
    if (!vocabIds.has(relation.entryId)) throw new Error(`词汇关系引用不存在的词条：${relation.entryId}`)
    if (relation.relatedEntryId && !vocabIds.has(relation.relatedEntryId)) throw new Error(`词汇关系引用不存在的关联词条：${relation.relatedEntryId}`)
  }
  for (const verb of parsed.data.verbs) {
    try {
      const forms: unknown = JSON.parse(verb.formsJson)
      if (!forms || typeof forms !== 'object' || Array.isArray(forms)) throw new Error('not an object')
    } catch { throw new Error(`动词变位不是有效 JSON 对象：${verb.id}`) }
  }
  for (const attempt of parsed.data.verbAttempts) {
    if (!verbIds.has(attempt.verbId)) throw new Error(`动词练习引用不存在的动词：${attempt.verbId}`)
  }
  for (const entry of parsed.data.errors) {
    if (entry.sourceId && entry.sourceType === 'verb' && !parsed.data.verbAttempts.some((attempt) => attempt.id === entry.sourceId)) throw new Error(`错误记录引用不存在的动词练习：${entry.sourceId}`)
  }
  for (const correction of parsed.data.writingCorrections) {
    if (!projectIds.has(correction.projectId) || (correction.versionId && !versionIds.has(correction.versionId))) throw new Error(`写作修正引用不存在的版本：${correction.id}`)
    if (correction.endOffset < correction.startOffset) throw new Error(`写作修正范围无效：${correction.id}`)
    if (correction.sourceStartOffset !== undefined || correction.sourceEndOffset !== undefined) {
      const version = parsed.data.writingVersions.find((item) => item.id === correction.versionId)
      const start = correction.sourceStartOffset
      const end = correction.sourceEndOffset
      if (!version || version.projectId !== correction.projectId || start === undefined || end === undefined
        || end <= start || end > version.body.length || version.body.slice(start, end) !== correction.original) {
        throw new Error(`写作修正的固定原稿位置不一致：${correction.id}`)
      }
    }
  }
  for (const scaffold of parsed.data.listeningScaffolds) {
    if (!sessionIds.has(scaffold.sessionId)) throw new Error(`听力脚手架引用不存在的会话：${scaffold.sessionId}`)
  }
  for (const transcript of parsed.data.localTranscripts) {
    if (transcript.id !== transcript.episodeId) throw new Error(`本地转录 ID 必须与音频 ID 一致：${transcript.id}`)
    if (transcript.status === 'verified' && !transcript.verifiedAt) throw new Error(`已确认转录缺少确认时间：${transcript.id}`)
    if (transcript.status === 'machine-draft' && transcript.verifiedAt) throw new Error(`未确认转录不应包含确认时间：${transcript.id}`)
    try {
      const segments: unknown = JSON.parse(transcript.segmentsJson)
      if (!Array.isArray(segments)) throw new Error('not an array')
    } catch {
      throw new Error(`本地转录分段不是有效 JSON 数组：${transcript.id}`)
    }
  }
  if (parsed.data.settings.length && !isCanonicalPortfolioLayout(parsed.data.portfolioSlots)) {
    throw new Error('作品集槽位必须与八个规范位置、类型和标签完全一致')
  }
  for (const slot of parsed.data.portfolioSlots) {
    const projectId = typeof slot.projectId === 'string' ? slot.projectId : undefined
    if (!projectId) continue
    if (!projectIds.has(projectId)) throw new Error(`作品集引用不存在的写作：${projectId}`)
    if (usedPortfolioProjects.has(projectId)) throw new Error(`同一写作不能占用多个作品集槽位：${projectId}`)
    const project = parsed.data.writingProjects.find((item) => item.id === projectId)
    if (project?.status !== 'final') throw new Error(`只有定稿可以进入作品集：${projectId}`)
    if (project.portfolioSlotId !== slot.id) throw new Error(`写作与作品集槽位引用不一致：${projectId}`)
    const eligibility = project ? portfolioEligibility(project, slot, parsed.data.writingVersions) : undefined
    if (eligibility && !eligibility.eligible) throw new Error(`写作不符合作品集槽位：${projectId}；${eligibility.reasons.join('；')}`)
    usedPortfolioProjects.add(projectId)
  }

  for (const project of parsed.data.writingProjects) {
    if (project.targetMax < project.targetMin) throw new Error(`写作字数范围无效：${project.id}`)
    const chainErrors = writingChainErrors(project, parsed.data.writingVersions)
    if (chainErrors.length) throw new Error(`写作版本链无效：${project.id}；${chainErrors.join('；')}`)
    if (project.portfolioSlotId && !usedPortfolioProjects.has(project.id)) throw new Error(`写作声明作品集槽位，但槽位未反向引用：${project.id}`)
  }

  if (parsed.data.settings.length === 0) {
    const learnerRecordCount = identifiedCollections.reduce((sum, [, collection]) => sum + collection.length, 0)
    if (learnerRecordCount > 0) throw new Error('没有计划设置的备份不能包含学习记录')
  } else {
    if (parsed.data.tasks.length !== 320) throw new Error('有效计划必须恰好包含 64 周 × 5 类任务')
    const taskKeys = new Set(parsed.data.tasks.map((task) => `${task.weekId}:${task.category}`))
    if (taskKeys.size !== 320) throw new Error('每周必须且只能包含五类任务各一项')
    if (parsed.data.portfolioSlots.length !== 8 || new Set(parsed.data.portfolioSlots.map((slot) => slot.position)).size !== 8) {
      throw new Error('有效计划必须包含八个唯一作品集槽位')
    }
  }

  return parsed
}

async function flushPendingBackupWrites(database: ParcoursDatabase): Promise<void> {
  await Promise.all([
    flushWritingDraftWrites(),
    flushPracticeDraftWrites(),
    flushErrorRetestDraftWrites(),
    flushMaterialStudyWrites(),
    flushLessonStudyWrites(database),
    flushPracticeGenerationWrites(database),
  ])
}

export async function exportBackup(database: ParcoursDatabase = db): Promise<BackupPayload> {
  await flushPendingBackupWrites(database)
  return database.transaction('r', database.tables, async () => {
    const [settings, tasks, vocabulary, vocabularyReviews, grammar, writingProjects, writingVersions, errors, errorRetests, portfolioSlots, sessions, exerciseSets, exerciseAttempts, listeningAttempts, localTranscripts, aiAnalyses, preferences, evidenceEvents, skillStates, vocabularyRelations, verbs, verbAttempts, writingCorrections, listeningScaffolds, materialStudies, lessonStudies, seances, carryItems] =
      await Promise.all([
        database.settings.toArray(),
        database.tasks.toArray(),
        database.vocabulary.toArray(),
        database.vocabularyReviews.toArray(),
        database.grammar.toArray(),
        database.writingProjects.toArray(),
        database.writingVersions.toArray(),
        database.errors.toArray(),
        database.errorRetests.toArray(),
        database.portfolioSlots.toArray(),
        database.sessions.toArray(),
        database.exerciseSets.toArray(),
        database.exerciseAttempts.toArray(),
        database.listeningAttempts.toArray(),
        database.localTranscripts.toArray(),
        database.aiAnalyses.toArray(),
        database.preferences.toArray(),
        database.evidenceEvents.toArray(),
        database.skillStates.toArray(),
        database.vocabularyRelations.toArray(),
        database.verbs.toArray(),
        database.verbAttempts.toArray(),
        database.writingCorrections.toArray(),
        database.listeningScaffolds.toArray(),
        database.materialStudies.toArray(),
        database.lessonStudies.toArray(),
        database.seances.toArray(),
        database.carryItems.toArray(),
      ])
    return validateBackup({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: { settings, tasks, vocabulary, vocabularyReviews, grammar, writingProjects, writingVersions, errors, errorRetests, portfolioSlots, sessions, exerciseSets, exerciseAttempts, listeningAttempts, localTranscripts, aiAnalyses, preferences, evidenceEvents, skillStates, vocabularyRelations, verbs, verbAttempts, writingCorrections, listeningScaffolds, materialStudies, lessonStudies, seances, carryItems },
    })
  })
}

export function emptyBackupFrom(reference: BackupPayload, exportedAt = new Date().toISOString()): BackupPayload {
  const data = Object.fromEntries(
    (Object.keys(reference.data) as Array<keyof BackupPayload['data']>).map((collection) => [collection, []]),
  ) as unknown as BackupPayload['data']
  return validateBackup({
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    data,
  })
}

export async function importBackup(raw: unknown, database: ParcoursDatabase = db): Promise<BackupPayload> {
  const payload = validateBackup(raw)
  await interruptPracticeGenerations(database)
  // Never let a delayed pre-import draft replay into the replacement archive.
  // A failed save keeps the current archive intact for an explicit retry.
  await flushPendingBackupWrites(database)
  await database.transaction('rw', database.tables, async () => {
    // Recordings are never in a backup; restoring an archive keeps them on this Mac.
    await Promise.all(database.tables.filter((table) => table.name !== 'seanceAudio').map((table) => table.clear()))
    await database.settings.bulkPut(payload.data.settings)
    await database.tasks.bulkPut(payload.data.tasks)
    await database.vocabulary.bulkPut(payload.data.vocabulary)
    await database.vocabularyReviews.bulkPut(payload.data.vocabularyReviews)
    await database.grammar.bulkPut(payload.data.grammar)
    await database.writingProjects.bulkPut(payload.data.writingProjects)
    await database.writingVersions.bulkPut(payload.data.writingVersions)
    await database.errors.bulkPut(payload.data.errors)
    await database.errorRetests.bulkPut(payload.data.errorRetests)
    await database.portfolioSlots.bulkPut(payload.data.portfolioSlots)
    await database.sessions.bulkPut(payload.data.sessions)
    await database.exerciseSets.bulkPut(payload.data.exerciseSets)
    await database.exerciseAttempts.bulkPut(payload.data.exerciseAttempts)
    await database.listeningAttempts.bulkPut(payload.data.listeningAttempts)
    await database.localTranscripts.bulkPut(payload.data.localTranscripts)
    await database.aiAnalyses.bulkPut(payload.data.aiAnalyses)
    await database.preferences.bulkPut(payload.data.preferences)
    await database.evidenceEvents.bulkPut(payload.data.evidenceEvents)
    await database.skillStates.bulkPut(payload.data.skillStates)
    await database.vocabularyRelations.bulkPut(payload.data.vocabularyRelations)
    await database.verbs.bulkPut(payload.data.verbs)
    await database.verbAttempts.bulkPut(payload.data.verbAttempts)
    await database.writingCorrections.bulkPut(payload.data.writingCorrections)
    await database.listeningScaffolds.bulkPut(payload.data.listeningScaffolds)
    await database.materialStudies.bulkPut(payload.data.materialStudies)
    await database.lessonStudies.bulkPut(payload.data.lessonStudies)
    await database.seances.bulkPut(payload.data.seances)
    await database.carryItems.bulkPut(payload.data.carryItems)
  })
  return payload
}
