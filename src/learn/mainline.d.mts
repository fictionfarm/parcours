import type { Textbook, TextbookPage, Medium } from '../v3/textbook/types'
import type { BankItem, LearnRecords } from '../v3/learn/types'
import type { UnitExercise, ExerciseOptions } from './unitExercises.mjs'
import type { SourceRef } from './sourceRef.mjs'
import type { QuizState } from './unitQuiz.mjs'
export type MainlineLevel = 'A1' | 'A2' | 'B1' | 'B2'
export type StepId = 'input' | 'focus' | 'vocabulary' | 'output' | 'fluency' | 'quiz'
export interface UnitProgress {
  quiz: QuizState; legacyComplete: boolean; prerequisitesComplete: boolean;
  nextStep?: UnitProgress['steps'][number];
  bookId: string; unit: string; title: string; level: MainlineLevel; sourceRef: SourceRef;
  inputPages: TextbookPage[]; focusPages: TextbookPage[]; vocabularyPages: TextbookPage[]; outputPages: TextbookPage[];
  audio: Medium[]; exercises: UnitExercise[]; exercisesDone: number; focusTarget: number; pagesSeen: number; audioHeard: number; inputTotal: number; inputUnlockAt: number; unlocked: boolean; complete: boolean;
  /** Below the chosen start level and not done: open to study, not counted as done, not the main line's position. */
  skipped?: boolean
  steps: { id: StepId; name: string; status: 'complete' | 'not-applicable' | 'active' | 'pending' | 'locked' | 'unavailable'; pages: TextbookPage[]; reason?: string }[]
}
export interface MainlinePosition { units: UnitProgress[]; current?: UnitProgress; missingBook?: string; complete: boolean }
export function sameUnit(ref: SourceRef | undefined, bookId: string, unit: string): boolean
export function viewed(records: Partial<LearnRecords>, bookId: string, page: number | null): boolean
export function listened(records: Partial<LearnRecords>, bookId: string, mediumId: string): boolean
export function outputUnlockAt(total: number): number
export function listenedEnough(played: number, duration: number): boolean
export function unitProgress(book: Textbook, unit: Textbook['units'][number], manifests: Textbook[], records?: Partial<LearnRecords>, bank?: BankItem[], exerciseOptions?: ExerciseOptions): UnitProgress
export const START_LEVELS: MainlineLevel[]
export function startLevelOf(settings: { startLevel?: string } | undefined): MainlineLevel
export function beforeStart(bookId: string, records?: Partial<LearnRecords>): boolean
export function leftCore(unit: UnitProgress | undefined, position: MainlinePosition | undefined, records?: Partial<LearnRecords>): boolean
export function mainlinePosition(manifests: Textbook[], records?: Partial<LearnRecords>, bank?: BankItem[], exerciseOptions?: ExerciseOptions): MainlinePosition
