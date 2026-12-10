export type SeanceStep = 'recall' | 'input' | 'speak' | 'correct' | 'vary' | 'keep'
export type SeanceMode = 'full' | 'short'

export interface SpeechSegment {
  /** Whisper's text for this segment, as returned. */
  heard: string
  /** What the learner confirmed she actually said; undefined until checked. */
  confirmed?: string
  t0Ms: number
  t1Ms: number
}

export interface SuspectSpot {
  segmentIndex: number
  ruleId: string
  heard: string
  alternative: string
  /** Which form the learner says she used after listening. */
  choice?: 'heard' | 'alternative'
}

export interface SpeakingTake {
  id: string
  role: 'answer' | 'follow-up' | 'retake' | 'recall' | 'shift'
  question: string
  createdAt: string
  durationMs: number
  voicedMs: number
  pauseCount: number
  pauseRatio: number
  modelId?: string
  segments: SpeechSegment[]
  suspects: SuspectSpot[]
  /** Key of the audio blob in seanceAudio; absent once it expires. */
  audioId?: string
}

export interface SpeakingCorrection {
  id: string
  takeId: string
  segmentIndex: number
  original: string
  revised: string
  kind: 'error' | 'suggestion'
  ruleId?: string
  noteZh?: string
  source: 'rule' | 'codex'
}

export interface SeanceVariation {
  id: string
  ruleId?: string
  prompt: string
  answer: string
  accept: string[]
  /** Why this answer, for this sentence. */
  why?: string
  response?: string
  correct?: boolean
}

export interface SeanceRecord {
  id: string
  lessonId: string
  mode: SeanceMode
  step: SeanceStep
  startedAt: string
  updatedAt: string
  completedAt?: string
  skipped: SeanceStep[]
  recall: { carryId: string; text: string; cueZh: string; result?: 'pass' | 'miss'; spoken?: string }[]
  chunkIds: string[]
  takes: SpeakingTake[]
  followUps: { question: string; intentZh: string; source: 'codex' | 'lesson' }[]
  naturalVersion?: string
  corrections: SpeakingCorrection[]
  feedbackState?: 'pending' | 'ready' | 'failed' | 'local-only'
  feedbackError?: string
  variations: SeanceVariation[]
  kept?: { text: string; carryId: string }
}

export interface CarryItem {
  id: string
  text: string
  cueZh: string
  ruleId?: string
  sourceSeanceId: string
  createdAt: string
  dueOn: string
  /** Successful recalls on distinct days; archived at 2. */
  passes: number
  lastPassedOn?: string
  history: { on: string; result: 'pass' | 'miss'; spoken?: string }[]
  archivedAt?: string
}

export interface SeanceAudio {
  id: string
  seanceId: string
  createdAt: string
  /** Keep beyond the 30-day default (baseline comparison recordings). */
  keep: boolean
  blob: Blob
}
