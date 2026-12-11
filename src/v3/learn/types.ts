import type { PruningDecision } from '../../learn/pruning.mjs'
import type { MaterialAttempt } from '../materials/types'
import type { TaskEvent } from '../tasks/types'
import type { Person, Tense } from '../../learn/conjugation.mjs'
import type { SourceRef } from '../../learn/sourceRef.mjs'
import type { MainlineEvent, PageView } from '../../learn/coreSession.mjs'
import type { WordReview } from '../../learn/wordReviews.mjs'

export interface LearningContext {
  sourceRef?: SourceRef; unitRef?: SourceRef; activityId?: string
  /** The id the record is sent with (outbox.ts): a page that saves the same record again reuses it, so it is written once. */
  clientId?: string
}

export type Level = 'A1' | 'A2' | 'B1' | 'B2' | 'C1'

export interface GrammarPoint {
  key: string
  level: Level
  label: string
}

export interface VerbSpec {
  inf: string
  tense: Tense | 'infinitif' | 'participe passé'
  person?: Person
  gender?: 'm' | 'f'
  plural?: boolean
  transitive?: boolean
}

export interface BankItem {
  grammarTopic?: string
  /** A content-library item's family: an exercise-book chapter (« books-gp-intermediaire:26 »). An ac-fle item's family is its `point`. */
  family?: string
  /** The grammar point 练习 lists a content-library item under (learn/library.ts); the item's own `point` stays its source. */
  practicePoint?: string
  sourceRef?: SourceRef
  id: string
  point: string
  level: Level
  type: 'form' | 'cloze' | 'choice' | 'correction'
  prompt: string
  instruction?: string
  origin?: { id: string; blankIndex: number }
  siteLevel?: string | null
  bookLevel?: string
  context?: string[]
  examples?: string[]
  hint?: string
  options?: string[]
  answer: string
  accept: string[]
  verb?: VerbSpec
  explanationZh: string
  source: string
  correction?: { start: number; end: number; availableOn: string }
  /** A word looked up twice (查两次进复习): its queue entry, first due on availableOn. */
  word?: { wordId: string; availableOn: string }
  status?: 'online' | 'held'
}

export interface Attempt extends LearningContext {
  rotation?: { forItemId: string }
  at: string
  itemId: string
  answer: string
  correct: boolean
  ms: number
  /** The first answer in a session schedules the item; a retry after seeing the key does not. */
  kind: 'first' | 'retry'
  sessionId: string
}

export interface Flag {
  at: string
  itemId: string
  answer?: string
  note?: string
  /** The id it is sent with (outbox.ts): 记下这题 pressed again after a failure reuses it, so it is written once. */
  clientId?: string
}

export type DailyMinutes = 15 | 25 | 35

export interface LearnSettings {
  /** Legacy field, kept readable but never used to choose quantities. */
  dailyMinutes?: DailyMinutes
  reasoningEffort?: string
  /** Who drafts questions and redoes explanations; absent means Codex. */
  generationService?: 'codex' | 'deepseek' | 'claude' | 'openai' | 'gemini'
  /** The model the AI page talks to, as the learner last chose it there; absent until they choose. */
  aiChat?: { service: 'deepseek' | 'claude' | 'openai' | 'gemini' | 'codex'; model: string }
  /** 设置 › 语音与朗读 (server/voicePreferences.mjs): the learner's own recordings, and French they click to hear,
      on this Mac or by Google. Absent means this Mac. */
  transcriptionService?: 'local' | 'google'
  speechService?: 'local' | 'google'
  /** 口语考官 in an exam's oral section: absent or 'local' records on this Mac only; 'google' is the live examiner. */
  oralExaminerService?: 'local' | 'google'
  /** Where the main line begins (设置 › 学习记录 › 主线起点); absent means A1. Earlier units stay open, never marked done. */
  startLevel?: 'A1' | 'A2' | 'B1' | 'B2'
}

export interface LearnRecords {
  /** Files the server found unreadable since it started; each is kept beside itself under this name. */
  damagedFiles?: { name: string; at: string }[]
  tasks?: TaskEvent[]
  pruning?: PruningDecision[]
  directory: string
  settings: LearnSettings
  attempts: Attempt[]
  flags: Flag[]
  fluency: FluencyRecord[]
  reading: ReadingRecord[]
  listening: ListeningRecord[]
  writing: WritingRecord[]
  speaking: SpeakingRecord[]
  materialAttempts?: MaterialAttempt[]
  textbook?: PageView[]
  mainline?: MainlineEvent[]
  /** Words looked up twice, as queued for review (word-reviews.jsonl). */
  wordReviews?: WordReview[]
}

export interface ListeningRetell {
  mode: 'spoken' | 'typed' | 'skipped'
  text?: string
  seconds?: number
  points?: { covered: number; partial: number; missed: number; wrong: number }
  feedbackId?: string
}
export interface ListeningRecord extends LearningContext {
  at: string
  kind: 'blind'
  /** Explicit daily practice entry; absent in older, source-specific and mainline records. */
  dailyPractice?: boolean
  sourceId: string
  episodeId: string
  title: string
  correct: number
  total: number
  /** Absent in records saved before the dictation-gap format. */
  gaps?: number
  gapsCorrect?: number
  comprehension?: { total: number; correct: number }
  discrimination?: { total: number; correct: number }
  sentenceDictation?: { total: number; correct: number }
  retell?: ListeningRetell
  /** Optional only for records predating listening-v2. */
  levelSource?: 'programme' | 'unit'
  questionMode?: 'redo' | 'new'
  retellComparison?: boolean
  questionCacheKey?: string
  /** Answers in cached question order; absent in older records. */
  responses?: (number | string)[]
  level?: 'A1' | 'A2' | 'B1' | 'B2'
  playCount?: number
  transcriptVersion?: string
  itemId?: string
  seconds: number
  replayed: boolean
  sessionId: string
}
export type ListeningInput = Omit<ListeningRecord, 'at' | 'gaps' | 'gapsCorrect'> & { gaps: number; gapsCorrect: number }

export interface ReadingRecord extends LearningContext {
  at: string
  kind: 'section' | 'free'
  source: 'literature'
  docId: string
  /** One-based paragraph numbers, inclusive. */
  from: number
  to: number
  words: number
  seconds: number
  lookups: number
  sessionId: string
}
export type ReadingInput = Omit<ReadingRecord, 'at'>

export interface ConjugationCell {
  verb: string
  tense: Tense
  person: Person
  gender?: 'm' | 'f'
}

interface FluencyBase extends LearningContext { at: string; sessionId: string }
export type ChunkSource = { kind: 'connecteur'; group: string } | { kind: 'textbook'; bookId: string; unit: string; page?: number }
export interface Chunk { id: string; fr: string; zh: string; exampleFr?: string; level: 'A1' | 'A2' | 'B1' | 'B2'; source: ChunkSource }
export interface ChunkRecord extends FluencyBase {
  kind: 'chunk'; chunkId: string; source: ChunkSource; answer: string; right: boolean; inTime: boolean; ms: number; limitMs: number; retry: boolean
}
export interface FluencyRoundRecord extends FluencyBase { kind: 'round-complete'; count: number }
export interface ConjugationRecord extends FluencyBase, ConjugationCell {
  kind: 'conjugation'
  answer: string
  correct: boolean
  ms: number
}
export type AudioAnalysisMode = 'shadow' | 'reread' | 'retell' | 'speaking'
export interface AudioPauseSummary {
  count: number | null
  longestSeconds: number | null
  fillers: string[]
}
export interface PronunciationIssue {
  word: string
  heard: string
  expected: string
  noteZh?: string
}
export type ReferenceDiffKind = 'omitted' | 'added' | 'misread'
export interface ReferenceDiff {
  kind: ReferenceDiffKind
  expected: string
  actual: string
}
export interface AudioAnalysis {
  transcript: string | null
  wordsPerMinute: number | null
  pauses: AudioPauseSummary | null
  pronunciation: PronunciationIssue[]
  /** Present for shadow/reread with a reference text; null otherwise or when uncertain. */
  referenceDiffs: ReferenceDiff[] | null
  suggestionsZh: string[]
  model: string
  analyzedAt: string
}

export interface ShadowRecord extends FluencyBase {
  kind: 'shadow'
  textId: string
  sentences: number
  seconds: number
  /** Optional audio analysis results attached per sentence; absent in older records. */
  audioAnalyses?: { sentenceIndex: number; analysis: AudioAnalysis }[]
}
export interface RereadRecord extends FluencyBase {
  kind: 'reread'
  textId: string
  rep: number
  seconds: number
  words: number
  /** Optional audio analysis result for this repetition; absent in older records. */
  audioAnalysis?: AudioAnalysis
}
export interface RetellRecord extends FluencyBase {
  kind: 'retell'; source: 'literature' | 'speaking' | 'textbook'; sourceId: string; rounds: [number, number, number]
  /** Optional audio analysis results attached per round (1-based); absent in older records. */
  audioAnalyses?: { round: 1 | 2 | 3; analysis: AudioAnalysis }[]
}
export type FluencyRecord = ConjugationRecord | ShadowRecord | RereadRecord | RetellRecord | FluencyRoundRecord | ChunkRecord
export type FluencyInput = Omit<RetellRecord, 'at'> | Omit<ConjugationRecord, 'at'> | Omit<ShadowRecord, 'at'> | Omit<RereadRecord, 'at'> | Omit<FluencyRoundRecord, 'at'> | Omit<ChunkRecord, 'at'>

export type WritingProvider = 'deepseek' | 'codex' | 'claude' | 'openai' | 'gemini'
export type CorrectionType = 'grammaire' | 'conjugaison' | 'accord' | 'orthographe' | 'vocabulaire' | 'registre'
export interface WritingCorrection { original: string; corrected: string; type: CorrectionType; explanationZh: string }
export interface WritingStructure {
  problematique: boolean; arguments: number; exemples: boolean; connecteurs: string[]; conclusion: boolean; adviceZh: string
}
export interface WritingResult { corrections: WritingCorrection[]; structure: WritingStructure; correctedText: string; provider: WritingProvider }
export interface WritingRecord extends LearningContext {
  at: string; kind: 'piece'; mode: 'daily' | 'exam' | 'material'; sujetId: string; text: string; words: number; seconds: number;
  provider: WritingProvider; corrections: (WritingCorrection & { accepted: boolean })[]; structure: WritingStructure; sessionId: string
}
export type WritingInput = Omit<WritingRecord, 'at'>

export interface DebateStructure {
  position: boolean; positionFr: string; arguments: { summaryZh: string; evidenceFr: string; hasExample: boolean }[];
  conclusion: boolean; connecteurs: string[]; adviceZh: string
}
export interface DebateResult { structure: DebateStructure; followUps: { questionFr: string; whyZh: string }[] }
export interface SpeakingRecord extends LearningContext {
  at: string; kind: 'debate'; documentId: string; seconds: number; transcript: string;
  /** null means no transcription was assessed, never a negative recognition score. */
  recognized: 'ok' | 'poor' | null; structure: DebateStructure | null;
  /** Optional Gemini audio analysis for the statement recording; absent in older or unanalyzed records. */
  audioAnalysis?: AudioAnalysis;
  followUps: { questionFr: string; answerTranscript: string; audioAnalysis?: AudioAnalysis }[]; sessionId: string
}
export type SpeakingInput = Omit<SpeakingRecord, 'at'>
