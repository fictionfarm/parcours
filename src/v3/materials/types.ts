export type MaterialLevel = 'A1' | 'A2' | 'B1' | 'B2'
export type MaterialReadingLevel = MaterialLevel | 'C1'
import type { SourceRef } from '../../learn/sourceRef.mjs'
export type MaterialInput = { kind: 'literature' | 'cahiers'; id: string; range?: { from: number; to: number }; refresh?: boolean }
  | { kind: 'rfi'; pageUrl: string; id?: never; range?: never; refresh?: boolean }
  | { kind: 'textbook'; id: string; pages: number[]; range?: never; refresh?: boolean }
  /** An article of a magazine imported into 书库 and organised there; `id` is `book-<hex>-a<n>`. */
  | { kind: 'magazine'; id: string; range?: never; refresh?: boolean }
export interface MaterialRef {
  kind: MaterialInput['kind']; id: string; label: string
  range: { unit: 'paragraph' | 'character' | 'page'; from: number; to: number }
  pages?: number[]
  truncated?: boolean; totalCharacters?: number; pageUrl?: string
}
export interface MaterialPosition { start: number; end: number; paragraph?: number; page?: number }
interface BaseQuestion {
  id: string; question: string; evidence: string; explanationZh: string; position: MaterialPosition; grading: 'auto' | 'self'
}
export type MaterialQuestion = (BaseQuestion & { kind: 'comprehension' | 'vocabulary'; options: string[]; answer: number; term?: string })
  | (BaseQuestion & { kind: 'rewrite'; structure: string; sentence: string; referenceAnswer: string })
export interface MaterialQuestions {
  status: 'empty' | 'ready' | 'insufficient'; material: MaterialRef; level: MaterialReadingLevel; accuracy?: 'original' | 'ocr'
  groupId?: string; cacheKey?: string; cached?: boolean; questions?: MaterialQuestion[]; message?: string
  counts?: { received: number; formatRejected: number; evidenceRejected: number; contentRejected: number; anchorRejected: number; answerRejected: number; blindRejected: number; surplus: number; minimumRejected: number; retained: number }
}
export interface MaterialSubmission { groupId: string; questionId: string; sessionId: string; answer: string; selfAssessment?: 'understood' | 'again' }
export interface MaterialAttempt {
  id: string; at: string; sessionId: string; groupId: string; questionId: string; questionType: MaterialQuestion['kind']
  material: MaterialRef; level: MaterialReadingLevel; accuracy: 'original' | 'ocr'; grading: 'auto' | 'self'
  answer: string; correct?: boolean; selfAssessment?: 'understood' | 'again'
}
export type MaterialStage = 'preparing' | 'drafting' | 'checking' | 'filtering' | 'saving'
export interface MaterialPrompt {
  id: string; kind: 'writing' | 'speaking'; questionFr: string; explanationZh: string; anglesZh: string[]
  evidence: string[]; positions: MaterialPosition[]; sourceRef: SourceRef; words?: number
}
export interface MaterialPrompts {
  status: 'empty' | 'ready' | 'insufficient'; material: MaterialRef; level: MaterialLevel; accuracy: 'original' | 'ocr'
  returnTo: string; prompts?: MaterialPrompt[]; groupId?: string; cached?: boolean; message?: string
}
export interface MaterialPromptItem extends MaterialPrompt {
  material: MaterialRef; level: MaterialLevel; accuracy: 'original' | 'ocr'; returnTo: string; siblingPromptId?: string
}
