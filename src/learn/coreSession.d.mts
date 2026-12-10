import type { SourceRef } from './sourceRef.mjs'
import type { MainlineLevel, UnitProgress } from './mainline.mjs'
import type { LearnRecords } from '../v3/learn/types'
import type { Textbook, TextbookPage, Medium } from '../v3/textbook/types'
import type { Tense } from './conjugation.mjs'
import type { ExerciseOptions } from './unitExercises.mjs'
import type { QuizEvent } from './unitQuiz.mjs'
import type { Rotation } from '../v3/learn/rotation'
export type CoreLine = 'input' | 'focus' | 'output' | 'fluency'
export interface CoreTask {
  chunkIds?: string[]
  rotations?: Record<string, Rotation>
  line: CoreLine; kind: 'quiz' | 'quiz-review' | 'textbook' | 'textbook-listening' | 'relisten' | 'input-complete' | 'focus-complete' | 'grammar' | 'writing' | 'speaking' | 'conjugation' | 'retell' | 'reading' | 'listening' | 'unavailable';
  activityId: string; sourceRef: SourceRef; bookId?: string; pages: TextbookPage[]; media: Medium[]; reviewIds: string[]; itemIds: string[];
  itemId?: string; title?: string; prompt?: string; words?: number; speakingSeconds?: number; count?: number; tenses?: Tense[]; verbs?: string[]; exerciseKinds?: Record<string, 'external' | 'grammar' | 'conjugation'>;
  startedAt?: string; locked?: boolean; included?: boolean; exerciseSources?: Record<string, string>; from?: number; to?: number; sourceId?: string; episodeId?: string; reason?: string; done?: boolean
}
export interface SessionSelection { type: 'session-started'; sessionId: string; at: string; day: string; mode: 'core' | 'extra'; level: MainlineLevel; sourceRef: SourceRef; tasks: CoreTask[] }
export interface SessionProgress extends SessionSelection { done: number; total: number; complete: boolean }
export interface MaterialSelection { type: 'material-selected'; sessionId: string; at: string; sourceRef: SourceRef; activityId: string; itemId: string; material: {
  source: { id: string; name: string; minutes: number }; episode: { id: string; title: string; pageUrl: string; audioUrl: string; publishedAt: string; duration: string }
} }
export type MainlineEvent = QuizEvent | SessionSelection | MaterialSelection | {
  type: 'listened' | 'core-complete'; sessionId: string; at: string; sourceRef: SourceRef; itemId?: string; activityId?: string;
  played?: number; duration?: number
}
export interface PageView { type: 'page-view'; at: string; sessionId: string; sourceRef: SourceRef }
export interface SessionCandidates { chunkIds?: string[]; rotations?: Record<string, Rotation>; input?: Partial<CoreTask>; writing?: Partial<CoreTask>; speaking?: Partial<CoreTask>; reviewIds?: string[]; itemIds?: string[]; tenses?: Tense[]; verbs?: string[]; exerciseKinds?: Record<string, 'external' | 'grammar' | 'conjugation'>; exerciseSources?: Record<string, string> }
export function validRotations(task: CoreTask): boolean
export function validMainlineEvent(event: unknown): boolean
export function dayOf(value: string): string
export function validMainlineHistory(events: unknown[]): MainlineEvent[]
export function taskDone(task: CoreTask, records: Partial<LearnRecords>): boolean
export function sessionProgress(session: SessionSelection, records: Partial<LearnRecords>, manifests?: Textbook[], exerciseOptions?: ExerciseOptions): SessionProgress
export function activeCore(records: Partial<LearnRecords>, today: string, manifests?: Textbook[], exerciseOptions?: ExerciseOptions): SessionProgress | undefined
export function makeSession(input: { current?: UnitProgress; records: Partial<LearnRecords>; today: string; at: string; candidates: SessionCandidates; mode?: 'core' | 'extra'; serial?: number }): SessionSelection | undefined
