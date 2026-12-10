import type { MaterialInput, MaterialReadingLevel } from '../materials/types'
import type { WritingCorrection } from '../learn/types'

export type TaskMaterial = { kind: 'textbook'; id: string; pages: number[]; unit: string }
  | { kind: 'literature'; id: string; range: { from: number; to: number } }
  | { kind: 'cahiers'; id: string; issueId?: string; section?: string }
  /** An imported magazine article from 书库 (`book-<hex>-a<n>`). */
  | { kind: 'magazine'; id: string; issueId?: string; section?: string }
  | { kind: 'listening-track'; id: string; media: string }
  | { kind: 'listening-programme'; id: string }
  | { kind: 'exam'; id: string; section: 'pe' }
export interface TaskTemplate { id: string; instruction: string; length: { unit: 'words' | 'sentences'; min: number; max: number | null } | null }
export interface TaskBase { taskId: string; ladderId: string; rung: number; at: string }
export type TaskLine = 'reading' | 'listening'
export type TaskForm = 'spoken' | 'written'
export type TaskDraftSource = { source: 'written' } | { source: 'spoken'; seconds: number; asrText: string; model: string; edited: boolean }
export interface TaskLineStats { reading: { total: number; correct: number; accuracy: number | null }; listening: { total: number; correct: number; accuracy: number | null } }
export interface TaskAssignment extends TaskBase {
  type: 'assigned' | 'material-replaced' | 'line-switched'; level: MaterialReadingLevel; material?: TaskMaterial | null; materials?: TaskMaterial[]; materialIndex?: number | 'both'; pairing?: string; template: TaskTemplate
  line?: TaskLine; lineStats?: TaskLineStats; lineChosenBy?: 'local' | 'learner' | 'availability'; fromLine?: TaskLine; toLine?: TaskLine; lineSwitched?: boolean
  form?: TaskForm; formChosenBy?: 'default' | 'learner'; formSwitched?: boolean
  canSwitchToListening?: boolean; materialReason?: string; materialLabel?: string; reviewLink?: string
  requirements: { chunks: string[]; grammar: string }
  link?: string; links?: string[]; hints: { id: string; zh: string; initials: string }[]; grammar: { id: string; nameZh: string }
}
export interface TaskDraft extends TaskBase { type: 'draft'; version: number; text: string; source?: TaskForm; seconds?: number; asrText?: string; model?: string; edited?: boolean }
export interface TaskFormSwitched extends TaskBase { type: 'form-switched'; fromForm: TaskForm; toForm: TaskForm }
export interface TaskMark extends TaskBase {
  type: 'marked'; markId: string; version: number; provider: 'deepseek' | 'codex' | 'claude' | 'openai' | 'gemini' | 'self'; model: string | null; reasoningEffort: string | null
  score: number; total: number; criteria: { nameFr: string; nameZh?: string; maxPoints: number; points: number; reasonZh: string }[]
  corrections: WritingCorrection[]; requirements: { id: string; used: boolean; noteZh: string }[]; adviceZh: string
}
export interface TaskChoice extends TaskBase { type: 'correction-choice'; markId: string; index: number; accepted: boolean }
export interface TaskCompleted extends TaskBase { type: 'completed'; method: 'local' | 'ai' | 'self'; score: number; total: number }
export interface TaskAnswered extends TaskBase { type: 'answered'; attemptId?: string; activityId?: string; sessionId?: string; episodeId?: string; materialIndex?: number }
export type TaskEvent = TaskAssignment | TaskDraft | TaskMark | TaskChoice | TaskCompleted | TaskAnswered | TaskFormSwitched
export interface TaskRung { rung: number; name: string; assigned?: TaskAssignment; lastDraft?: Pick<TaskDraft, 'source' | 'seconds'>; completed?: TaskCompleted; days: number | null }
export interface TaskStage { id: string; bookId?: string; level: MaterialReadingLevel; stage: number; units: string[] }
export interface TaskOverview { ladders: (TaskStage & { rungs: TaskRung[] })[]; mismatches: TaskStage[]; unseen: string[]; unseenSynthesis?: string[]; current: { bookId: string; unit: string } | null }
export interface TaskView {
  task: TaskAssignment; drafts: TaskDraft[]; marks: TaskMark[]; choices: TaskChoice[]; completed: TaskCompleted | null; answered: TaskAnswered[]
  reading?: { materialIndex: number; complete: boolean; score: number; total: number }[]; writingReady?: boolean
  criteria: { nameFr: string; maxPoints: number; values: number[] }[]
}
export interface TaskChecks { comparisonAvailable?: boolean; words: number; sentences: number; lengthOk: boolean; chunks: { id: string; used: boolean }[]; overlaps: { start: number; end: number; materialIndex?: number }[] }
export function materialInput(material: TaskMaterial): MaterialInput {
  if (['exam', 'listening-track', 'listening-programme'].includes(material.kind)) throw new Error('考试使用分项作答。')
  return { kind: material.kind, id: material.id, ...(material.kind === 'textbook' ? { pages: material.pages } : material.kind === 'literature' ? { range: material.range } : {}) } as MaterialInput
}
