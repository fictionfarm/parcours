import type { Textbook } from '../v3/textbook/types'
import type { MainlinePosition } from './mainline.mjs'
import type { Chunk, BankItem, GrammarPoint, LearnRecords } from '../v3/learn/types'
import type { TaskEvent, TaskStage, TaskRung, TaskTemplate, TaskChecks, TaskAssignment } from '../v3/tasks/types'
import type { MaterialAttempt, MaterialQuestions } from '../v3/materials/types'
export const TASK_STAGES: Readonly<Record<string, number[][]>>
export const RUNG_NAMES: string[]
export function taskRungCount(stage: TaskStage): number
export const LINE_MIN_QUESTIONS: number
export const LINE_MARGIN: number
export function listeningTaskMinimum(material?: { kind: string }): number
export const TASK_SPEAKING: Readonly<{ maximum: number; targets: Readonly<Record<string, number>> }>
export function taskWithForm(task: TaskAssignment, events: TaskEvent[]): TaskAssignment
export function taskInstruction(task: TaskAssignment): string
export const TASK_RULES: Readonly<{ minimumAuto: number; trackGistMinimum: number; readingPass: number; writingPass: number; overlapWords: number; recentDays: number; wrongFirsts: number; maximumDraft: number }>
export function taskStages(books: Textbook[], position: MainlinePosition, events?: TaskEvent[]): { available: TaskStage[]; mismatches: TaskStage[] }
export function rungStates(events: TaskEvent[], ladderId: string, now?: Date): TaskRung[]
export function taskChunks(chunks: Chunk[], stage: TaskStage, position: MainlinePosition, records: Partial<LearnRecords>): Chunk[]
export function taskGrammar(input: { stage: TaskStage; position: MainlinePosition; items: BankItem[]; points: GrammarPoint[]; records: Partial<LearnRecords>; repair?: { category: string; object: { id: string } }[]; now?: Date }): { id: string; nameZh: string } | undefined
export function taskTemplate(level: string, rung: number, material?: { kind?: string; section?: string }): TaskTemplate
export function taskWords(text: string): RegExpMatchArray[]
export function usesTaskChunk(text: string, fr: string): boolean
export function taskLocalChecks(text: string, template: TaskTemplate, chunks: Chunk[], sourceText?: string): TaskChecks
export function taskPassed(score: number, total: number): boolean
export function readingTaskResult(attempts: MaterialAttempt[], group: MaterialQuestions): { score: number; total: number; enough: boolean; passed: boolean }
