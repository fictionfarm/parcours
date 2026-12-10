import type { Level } from './domain'

export type MaterialProvenance = 'source-verbatim' | 'source-exercise-adapted' | 'authored-from-source'

export interface MaterialSource {
  resourceId: string
  title: string
  edition: string
  localPath: string
  sha256: string
  license: string
  attribution: string
  url: string
  documentFormat?: 'pdf' | 'text' | 'html'
}

export interface MaterialBlock {
  id: string
  page?: number
  /** Text sources use a dated section and an exact anchor, never an invented PDF page. */
  sourceLabel?: string
  textAnchor?: string
  exercise: string
  provenance: MaterialProvenance
  title: string
  text: string
  help?: string
}

export interface MaterialQuestion {
  id: string
  blockId: string
  provenance: MaterialProvenance
  kind: 'choice' | 'fill'
  prompt: string
  options?: string[]
  answers: string[]
  explanation: string
  evidence: string
}

export interface MaterialStep {
  id: string
  title: string
  instruction: string
  blockIds: string[]
  kind: 'listen' | 'read' | 'questions' | 'output' | 'collect'
  questions?: MaterialQuestion[]
}

export interface MaterialPhrase {
  id: string
  blockId: string
  term: string
  meaning: string
  example: string
  recallPrompt: string
  register: 'formal' | 'neutral' | 'informal'
}

export interface MaterialLesson {
  id: string
  version: number
  title: string
  level: Level
  weekIds: number[]
  minutes: number
  outcome: string
  source: MaterialSource
  audio?: { url: string; title: string; sha256: string; expectedDurationSeconds: number; sourcePage: number; transcriptPage: number }
  blocks: MaterialBlock[]
  steps: MaterialStep[]
  phrases: MaterialPhrase[]
  output: { prompt: string; minimumLines: number; support: string; label?: string; placeholder?: string }
}

export interface MaterialAnswerAttempt {
  id: string
  questionId: string
  answer: string
  correct: boolean
  assisted: boolean
  attemptedAt: string
}

export interface MaterialAudioProgress {
  sourceSha256: string
  duration: number
  position: number
  ranges: Array<{ start: number; end: number }>
  updatedAt: string
}

export interface PrivateMaterialCatalogEntry {
  id: string
  title: string
  resourceId: string
  level: Level
  weekIds: number[]
  minutes: number
  pages: number[]
  sourceLabel?: string
  available: boolean
  issue?: string
}

/** Independent guided study: never represents completion of a whole curriculum week. */
export interface MaterialReadingPosition {
  stepId: string
  questionId?: string
  blockId: string
  /** Zero-based page within the selected block, clamped by the current renderer. */
  page: number
}

export interface MaterialStudy {
  id: string
  lessonId: string
  lessonVersion: number
  sourceSha256: string
  stepId: string
  questionId?: string
  readingPosition?: MaterialReadingPosition
  phraseId?: string
  answers: Record<string, string>
  attempts: MaterialAnswerAttempt[]
  revealedQuestionIds: string[]
  outputDraft: string
  savedOutput?: { body: string; savedAt: string }
  audio?: MaterialAudioProgress
  collectedPhraseIds: string[]
  createdAt: string
  updatedAt: string
}
