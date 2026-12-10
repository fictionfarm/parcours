import type { SourceRef } from './sourceRef.mjs'
import type { UnitExercise } from './unitExercises.mjs'
import type { Attempt, LearnRecords } from '../v3/learn/types'
import type { CoreTask } from './coreSession.mjs'
import type { UnitProgress } from './mainline.mjs'
export const QUIZ_SIZE: 20
export const QUIZ_MIN_SIZE: 5
export const QUIZ_CONJUGATION_LIMIT: 4
export const QUIZ_RECORD_STREAMS: readonly string[]
export interface QuizStarted { type: 'quiz-started'; at: string; sessionId: string; activityId: string; sourceRef: SourceRef; itemIds: string[] }
export interface QuizFinished { type: 'quiz-finished'; at: string; sessionId: string; activityId: string; sourceRef: SourceRef; correct: number; total: number; passed: boolean }
export interface QuizPolicy { type: 'quiz-policy-started'; at: string; sessionId: string; version: 1; recordCounts: Record<string, number> }
export interface UnitCleared { type: 'unit-cleared'; at: string; sessionId: string; activityId: string; sourceRef: SourceRef }
export type QuizEvent = QuizStarted | QuizFinished | QuizPolicy | UnitCleared
export interface QuizState { latest?: QuizStarted; finished?: QuizFinished; active?: QuizStarted; best: number; bestTotal: number; passed: boolean; passedAt?: string; passedStart?: QuizStarted; optional: boolean; canStart: boolean; unlocked: boolean; wrongIds: string[]; notApplicable: boolean; total: number }
export function selectQuizItems(exercises: UnitExercise[], attempts?: Attempt[], options?: { seed?: string; wrongIds?: string[]; flaggedIds?: string[] }): string[]
export function quizProgress(start: QuizStarted, records?: Partial<LearnRecords>): { answers: Attempt[]; remainingIds: string[]; wrongIds: string[]; correct: number; total: number; complete: boolean; passed: boolean }
export function quizState(ref: SourceRef, records?: Partial<LearnRecords>, today?: string, unlocked?: boolean, optional?: boolean, availableCount?: number): QuizState
export function quizStatusLabel(state: QuizState): string
export function validQuizEvent(event: unknown, start?: QuizStarted): boolean
export function preQuizRecords(records: Partial<LearnRecords>): Partial<LearnRecords> | undefined
export function quizFocusTask(task: CoreTask, current?: UnitProgress, startedAt?: string): CoreTask
