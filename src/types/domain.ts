import type { CarryItem, SeanceRecord } from './seance'
import type { PracticeGenerationRecord } from './practiceGeneration'
import type { CodexReasoningEffort } from '../../server/codexPreferences.mjs'
import type { MaterialStudy } from './materialLesson'
import type { LessonStudyRecord } from './lessonStudy'
export type Stage = 'START' | 'A1' | 'A2' | 'B1' | 'B2' | 'INTEGRATION'

export type TaskCategory = 'vocabulary' | 'grammar' | 'input' | 'writing' | 'review'
export type TaskStatus = 'planned' | 'in-progress' | 'completed' | 'skipped'
export type Level = 'diagnostic' | 'A1' | 'A2' | 'B1' | 'B2'

export interface WeekWritingBrief {
  title: string
  prompt: string
  genre: string
  targetMin: number
  targetMax: number
  rewriteRequired: boolean
}

export interface CurriculumWeek {
  id: number
  stage: Stage
  level: Level
  title: string
  focus: string
  vocabulary: string[]
  vocabularyTarget: string
  grammar: string[]
  input: string
  writing: WeekWritingBrief
  assessment: string
  resourceIds: string[]
  plannedMinutes: Record<TaskCategory, number>
  exitStandard?: string[]
  editUnit?: number
  editWeek?: 'input' | 'production'
}

export interface PlanSettings {
  id: 'primary'
  startDate: string
  weeklyMinutes: number
  currentLevel: Level
  targetLevel: Exclude<Level, 'diagnostic'>
  placementMode: 'self-assessed' | 'diagnostic'
  placementUpdatedAt: string
  diagnosticLevel?: Exclude<Level, 'diagnostic'>
  diagnosticUpdatedAt?: string
  placementStartWeek?: number
  placementCorrect?: number
  placementTotal?: number
  placementAccuracy?: number
  placementConfidence?: 'medium' | 'high'
  placementBreakdown?: Array<{
    level: Exclude<Level, 'diagnostic'>
    correct: number
    total: number
    accuracy: number
  }>
  createdAt: string
  updatedAt: string
}

export interface AppPreference {
  id: 'primary'
  aiModel?: string
  aiReasoningEffort?: CodexReasoningEffort
  practiceGenerations?: PracticeGenerationRecord[]
  transcriptionModel?: string
  speechSpeed?: number
  cahiersCompletedArticleIds?: string[]
  cahiersCurrentArticleId?: string
  cahiersCurrentSpread?: number
  cahiersArchiveStartedAt?: string
  terrainView?: KnowledgeTerrainView
  terrainRotationX?: number
  terrainRotationY?: number
  terrainZoom?: number
  terrainReducedMotion?: boolean
  updatedAt: string
}

export interface LearningTask {
  id: string
  weekId: number
  category: TaskCategory
  title: string
  required: boolean
  plannedMinutes: number
  actualMinutes: number
  scheduledDate: string
  status: TaskStatus
  completedAt?: string
  updatedAt: string
}

export type LearningSessionKind = 'practice' | 'writing' | 'listening' | 'reading'
export type LearningSessionStatus = 'active' | 'completed' | 'abandoned'

export interface LearningSession {
  id: string
  kind: LearningSessionKind
  taskId?: string
  unitId?: string
  sourceId?: string
  startedAt: string
  lastActiveAt: string
  endedAt?: string
  activeSeconds: number
  activeSecondsByDate?: Record<string, number>
  status: LearningSessionStatus
  score?: number
}

export type ExerciseQuestionType = 'multiple-choice' | 'fill-blank' | 'rewrite'
export type ExerciseQualityStatus = 'pending' | 'validated' | 'rejected'

export interface ExerciseQuestion {
  answerUnit?: 'sentence' | 'fragment'
  id: string
  type: ExerciseQuestionType
  prompt: string
  options: string[]
  answer: string
  acceptableAnswers: string[]
  explanation: string
  conceptKey?: string
  fingerprint?: string
  difficulty?: 1 | 2 | 3 | 4 | 5
  qualityStatus?: ExerciseQualityStatus
  qualityIssues?: string[]
  replacementType?: ExerciseQuestionType
  replacementDifficulty?: 1 | 2 | 3 | 4 | 5
  retestErrorId?: string
  retestPolicy?: 'closed' | 'semantic'
  retestContextBinding?: string
  retestRoundKey?: string
}

export interface PracticeProgressV1 {
  version: 1
  contextKey: string
  index: number
  answer: string
  outcomes: boolean[]
  revealed: boolean
  elapsedSeconds: number
  updatedAt: string
}

export interface ExerciseGrading {
  method: 'reference' | 'choice' | 'deepseek' | 'codex'
  questionId: string
  questionFingerprint: string
  userAnswer: string
  verdict: 'correct' | 'incorrect'
  explanation: string
  correction: string | null
  model?: string
  reviewedAt: string
}

export interface PracticeResponse {
  answer: string
  status: 'pending' | 'correct' | 'incorrect'
  grading?: ExerciseGrading
  reviewMessage?: string
}

export interface PracticeProgressV2 {
  version: 2
  contextKey: string
  index: number
  answer: string
  responses: Record<string, PracticeResponse>
  revealed: boolean
  summary: boolean
  elapsedSeconds: number
  updatedAt: string
}

export type PracticeProgress = PracticeProgressV1 | PracticeProgressV2

export interface ExercisePedagogySpan {
  start: number
  end: number
  quote: string
}

/** Evidence from this rubric's model review, not a CEFR certification. */
export interface ExercisePedagogyReview {
  schemaVersion: 1
  rubric: 'b1-pc-imp-v1' | 'b2-grammar-v1'
  model: string
  reviewedAt: string
  items: Array<{
    slot: { id: string; requiredType: ExerciseQuestionType; requiredDifficulty: number }
    origin: 'generated' | 'local-bank' | 'repaired'
    repairCount: number
    audit: {
      questionId: string
      candidateHash: string
      verdict: 'pass'
      perspective: {
        status: 'explicit'
        cueSpans: ExercisePedagogySpan[]
        counterReading: { answer: string; compatibleWithVisibleTask: false; reason: string } | null
      }
      alternatives: Array<{ candidateIndex: number; status: 'supported' | 'contradicted'; cueIndexes: number[]; reason: string }>
      demand: {
        assessedBand: number
        scopeFit: 'supported'
        operations: Array<{ kind: 'aspect-relation' | 'verb-form-production' | 'agreement' | 'clause-integration' | 'logical-relation' | 'mood-selection' | 'reference-resolution' | 'register-choice' | 'syntactic-transformation'; promptSpan: ExercisePedagogySpan; answerSpan: ExercisePedagogySpan }>
      }
      explanationSupport: { status: 'supported'; unsupportedClaim: null }
      issueCodes: []
    }
  }>
}

export interface ExerciseSet {
  updatedAt?: string
  practiceState?: 'active' | 'completed' | 'dismissed'
  draft?: PracticeProgress
  scope?: 'unit' | 'level'
  id: string
  unitId: string
  taskId?: string
  title: string
  instructions: string
  level: Level
  questions: ExerciseQuestion[]
  generator: 'local' | 'deepseek' | 'codex' | 'hybrid'
  model?: string
  reviewModel?: string
  aiRepairAttempts?: number
  aiRepairedQuestionCount?: number
  localReplacementCount?: number
  pedagogyReview?: ExercisePedagogyReview
  durationMinutes?: number
  learnerContextHash?: string
  generationReason?: string
  createdAt: string
}

export interface ExerciseAttempt {
  id: string
  setId: string
  questionId: string
  sessionId: string
  answer: string
  correct: boolean
  score: number
  feedback: string
  conceptKey?: string
  fingerprint?: string
  errorId?: string
  attemptedAt: string
  submissionId?: string
  grading?: ExerciseGrading
}

export type KnowledgeDomain = 'route' | 'vocabulary' | 'grammar' | 'listening' | 'writing' | 'review'
export type KnowledgeTerrainView = 'growth' | 'vocabulary' | 'grammar'
export type LearningEvidenceKind =
  | 'task-completed'
  | 'vocabulary-captured'
  | 'vocabulary-mastered'
  | 'grammar-evidence'
  | 'grammar-transfer'
  | 'exercise-correct'
  | 'exercise-error'
  | 'error-retest-passed'
  | 'listening-gist'
  | 'listening-microdictation'
  | 'writing-revision'

export type EvidenceSourceTable =
  | 'tasks'
  | 'vocabulary'
  | 'vocabularyReviews'
  | 'grammar'
  | 'exerciseAttempts'
  | 'listeningAttempts'
  | 'verbAttempts'
  | 'errors'
  | 'errorRetests'
  | 'listeningScaffolds'
  | 'writingVersions'

export interface LearningEvidenceEvent {
  id: string
  kind: LearningEvidenceKind
  domain: KnowledgeDomain
  componentKey: string
  contribution: number
  errorDebtDelta: number
  occurredAt: string
  sourceTable: EvidenceSourceTable
  sourceId: string
  summary: string
  metadataJson: string
}

export interface LearnerSkillState {
  id: string
  domain: Exclude<KnowledgeDomain, 'route'>
  label: string
  mastery: number
  confidence: number
  attempts: number
  correctAttempts: number
  evidenceCount: number
  errorDebt: number
  lastPracticedAt?: string
  nextReviewDate?: string
  updatedAt: string
}

export interface ListeningAttempt {
  id: string
  sessionId: string
  episodeId: string
  episodeTitle: string
  episodeUrl: string
  learnerText: string
  segmentIndex?: number
  independent?: boolean
  referenceWordCount: number
  accuracy: number
  substitutions: number
  insertions: number
  deletions: number
  referenceSource?: 'official' | 'local-model-verified'
  referenceModelId?: string
  createdAt: string
}

export type LocalTranscriptStatus = 'machine-draft' | 'verified'

export interface LocalTranscript {
  id: string
  episodeId: string
  episodeTitle: string
  sourceKind: 'rfi' | 'edito-student' | 'edito-workbook' | 'external'
  text: string
  language: string
  segmentsJson: string
  modelId: string
  modelLabel: string
  modelVariant: string
  engineVersion: string
  backend: string
  device?: string
  audioSeconds: number
  inferenceMs: number
  truncated: boolean
  status: LocalTranscriptStatus
  createdAt: string
  updatedAt: string
  verifiedAt?: string
}

export interface AIAnalysis {
  id: string
  kind: 'writing' | 'dictation'
  sourceId: string
  model: string
  summary: string
  detailsJson: string
  createdAt: string
}

export type StudyUnitKind = 'grammar' | 'article' | 'film' | 'course'

export interface StudyUnit {
  id: string
  kind: StudyUnitKind
  title: string
  level: Level
  description: string
  objectives: string[]
  concepts: string[]
  sourceResourceIds: string[]
  weekIds: number[]
  sampleText?: string
}

export type VocabularyRegister = 'formal' | 'neutral' | 'informal'
export type VocabularyStatus = 'learning' | 'mature'

export interface VocabularyEntry {
  id: string
  term: string
  meaning: string
  partOfSpeech: string
  genderOrConjugation: string
  fixedPreposition: string
  collocations: [string, string]
  wordFamily: string
  antonymOrConfusable: string
  personalExample: string
  register: VocabularyRegister
  topic: string
  level: Exclude<Level, 'diagnostic'>
  source: string
  sourceContext?: string
  recallPrompt?: string
  sourceUrl?: string
  captureMethod?: 'manual' | 'selection' | 'ai-suggested'
  lemma?: string
  isWritingChunk: boolean
  epoch: number
  epochStartedAt: string
  checkpointIndex: number
  initialRecallPending?: boolean
  nextReviewDate: string
  status: VocabularyStatus
  createdAt: string
  updatedAt: string
}

export type VocabularyRelationType =
  | 'etymology'
  | 'root'
  | 'derived'
  | 'inflection'
  | 'collocation'
  | 'confusable'

export interface VocabularyRelation {
  id: string
  entryId: string
  relatedEntryId?: string
  relatedTerm: string
  type: VocabularyRelationType
  note: string
  source: string
  createdAt: string
}

export interface VerbEntry {
  id: string
  lemma: string
  meaning: string
  group: 'first' | 'second' | 'third' | 'auxiliary'
  auxiliary: 'avoir' | 'être'
  pastParticiple: string
  presentParticiple: string
  pronominal: boolean
  level: Exclude<Level, 'diagnostic'>
  formsJson: string
  source: string
  createdAt: string
  updatedAt: string
}

export interface VerbConjugationAttempt {
  id: string
  verbId: string
  tense: string
  person: string
  prompt: string
  answer: string
  expected: string
  correct: boolean
  /** An optional flag keeps older archives valid; guided answers earn no mastery. */
  assisted?: boolean
  transferSentence?: string
  transferValid?: boolean
  attemptedAt: string
}

export interface VocabularyReviewAttempt {
  id: string
  entryId: string
  sessionId?: string
  epoch: number
  checkpointIndex: number
  attemptedAt: string
  recallRate: number
  passed: boolean
}

export interface GrammarRecord {
  id: string
  grammarKey: string
  title: string
  level: Exclude<Level, 'diagnostic'>
  rule: string
  contrast: string
  controlledCorrect: number
  controlledTotal: number
  transformations: string[]
  personalExamples: string[]
  writingProjectId?: string
  writingUsageCount: number
  writingVerified: boolean
  rationale: string
  firstCompletedAt?: string
  retestAt?: string
  retestScore?: number
  updatedAt: string
}

export type WritingVersionKind =
  | 'initial'
  | 'revision-content'
  | 'revision-language'
  | 'final'
  | 'restored'

export interface WritingProject {
  id: string
  weekId?: number
  title: string
  level: Level
  genre: string
  workType: WritingWorkType
  targetMin: number
  targetMax: number
  timed: boolean
  status: 'draft' | 'final'
  portfolioSlotId?: string
  draftBody?: string
  draftNote?: string
  draftUpdatedAt?: string
  createdAt: string
  updatedAt: string
}

export interface WritingVersion {
  id: string
  projectId: string
  kind: WritingVersionKind
  body: string
  note: string
  wordCount: number
  createdAt: string
  sourceSnapshot?: boolean
}

export interface WritingCorrection {
  id: string
  projectId: string
  versionId?: string
  startOffset: number
  endOffset: number
  sourceStartOffset?: number
  sourceEndOffset?: number
  original: string
  replacement: string
  explanationZh: string
  /** Absent in older feedback; its original record is preserved. */
  kind?: 'language-error' | 'expression-suggestion'
  category?: ErrorCategory
  status: 'pending' | 'accepted' | 'rejected'
  createdAt: string
  updatedAt: string
}

export type ErrorCategory =
  | 'article-gender'
  | 'tense'
  | 'mood'
  | 'pronoun-position'
  | 'preposition'
  | 'agreement'
  | 'orthography'
  | 'word-order'
  | 'collocation'
  | 'register'
  | 'cohesion'

export interface ErrorEntry {
  id: string
  original: string
  category: ErrorCategory
  correction: string
  rule: string
  componentKey?: string
  newExample: string
  sourceType?: 'writing' | 'grammar' | 'exercise' | 'verb' | 'listening' | 'vocabulary'
  sourceId?: string
  sourceDetached: boolean
  nextRetestDate: string
  status: 'pending' | 'passed'
  createdAt: string
  updatedAt: string
  retestDraft?: ErrorRetestDraft
  retestPrompt?: string
  retestAnswerUnit?: 'sentence' | 'fragment' | 'target'
  retestAnswer?: string
}

export interface ErrorRetestDraft {
  version: 1
  roundKey: string
  contextBinding: string
  answer: string
  status: 'editing' | 'pending'
  grading?: ExerciseGrading
  reviewMessage?: string
  updatedAt: string
}

export type ListeningScaffoldStage = 'gist' | 'segment-replay' | 'hint' | 'transcript' | 'microdictation' | 'transfer'

export interface ListeningScaffoldRecord {
  id: string
  sessionId: string
  episodeId: string
  stage: ListeningScaffoldStage
  segmentIndex?: number
  learnerText: string
  score?: number
  transcriptRevealed: boolean
  createdAt: string
}

export interface ErrorRetestAttempt {
  id: string
  errorId: string
  answer?: string
  attemptedAt: string
  passed: boolean
  nextRetestDate?: string
  submissionId?: string
  contextBinding?: string
  grading?: ExerciseGrading
}

export type PortfolioSlotType =
  | 'formal-letter'
  | 'argumentative'
  | 'arts-review'
  | 'narrative'
  | 'long-form'
  | 'timed-b2'

export type WritingWorkType = PortfolioSlotType | 'practice'

export interface PortfolioSlot {
  id: string
  type: PortfolioSlotType
  label: string
  position: number
  projectId?: string
}

export type ResourceSource = 'Local' | 'Web' | 'Repo'
export type ResourceStatus = 'available' | 'external' | 'unverified'

export interface LearningResource {
  id: string
  title: string
  type: 'book' | 'course' | 'grammar' | 'audio' | 'exam' | 'magazine' | 'literature' | 'framework'
  levels: Level[]
  topics: string[]
  source: ResourceSource
  url?: string
  localPath?: string
  documentFormat?: 'pdf' | 'text' | 'html'
  license: string
  status: ResourceStatus
  tags: string[]
  weekIds: number[]
  note: string
}

export interface BackupPayload {
  schemaVersion: number
  exportedAt: string
  data: {
    settings: PlanSettings[]
    tasks: LearningTask[]
    vocabulary: VocabularyEntry[]
    vocabularyReviews: VocabularyReviewAttempt[]
    grammar: GrammarRecord[]
    writingProjects: WritingProject[]
    writingVersions: WritingVersion[]
    errors: ErrorEntry[]
    errorRetests: ErrorRetestAttempt[]
    portfolioSlots: PortfolioSlot[]
    sessions: LearningSession[]
    exerciseSets: ExerciseSet[]
    exerciseAttempts: ExerciseAttempt[]
    listeningAttempts: ListeningAttempt[]
    localTranscripts: LocalTranscript[]
    aiAnalyses: AIAnalysis[]
    preferences: AppPreference[]
    evidenceEvents: LearningEvidenceEvent[]
    skillStates: LearnerSkillState[]
    vocabularyRelations: VocabularyRelation[]
    verbs: VerbEntry[]
    verbAttempts: VerbConjugationAttempt[]
    writingCorrections: WritingCorrection[]
    listeningScaffolds: ListeningScaffoldRecord[]
    materialStudies: MaterialStudy[]
    lessonStudies: LessonStudyRecord[]
    seances: SeanceRecord[]
    carryItems: CarryItem[]
  }
}
