import type { BankItem, LearnRecords } from '../v3/learn/types'
import type { SourceRef } from './sourceRef.mjs'
import type { MainlineLevel } from './mainline.mjs'
import type { Tense } from './conjugation.mjs'
export interface UnitExercise extends BankItem { sourceRef: SourceRef; exerciseKind: 'external' | 'grammar' | 'conjugation' }
export interface SyllabusFile { book: string; units: Record<string, { grammar: string[]; verbs: string[]; verbsPending?: string[]; drillTenses?: string[]; points?: string[] }>; tensesByUnit: Record<string, string[]> }
export interface UnitSyllabus { grammar: string[]; verbs: string[]; points: string[]; tenses: Tense[]; drillTenses: Tense[]; mapped: boolean }
export const SYLLABI: SyllabusFile[]
export interface ExerciseContext { book: string; unit: string; level: MainlineLevel; syllabus: UnitSyllabus }
export type ExerciseProvider = (context: ExerciseContext) => (BankItem & { sourceRef: SourceRef })[]
export interface ExerciseRegistry { register(name: string, provider: ExerciseProvider): () => void; items(context: ExerciseContext): ReturnType<ExerciseProvider> }
export interface ExerciseOptions { bank?: BankItem[]; registry?: ExerciseRegistry; syllabi?: SyllabusFile[]; today?: string }
export const GRAMMAR_BANK: BankItem[]
export const unitExerciseRegistry: ExerciseRegistry
export function createUnitExerciseRegistry(): ExerciseRegistry
export function registerUnitExerciseSource(name: string, provider: ExerciseProvider): () => void
export function unitSyllabus(book: string | { id: string }, unit: string, syllabi?: SyllabusFile[]): UnitSyllabus
export function unitExerciseSet(book: string | { id: string }, unit: string, level: MainlineLevel, options?: ExerciseOptions): UnitExercise[]
export function exercisePool(records: Partial<LearnRecords>, book: string, unit: string, level: MainlineLevel, options?: ExerciseOptions): UnitExercise[]

export function unitFluencyVerbs(book: string, unit: string, syllabi?: SyllabusFile[]): string[]
