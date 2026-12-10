import type { CoreTask } from './coreSession.mjs'
export interface PruningSource { kind: string; id?: string; bookId?: string; group?: string; unit?: string; page?: number; media?: string }
export interface PruningObject { kind: 'grammar' | 'chunk' | 'example' | 'literature' | 'rfi' | 'magazine' | 'book' | 'exam' | 'textbook' | 'audio'; id: string; sourceRef?: PruningSource; source?: PruningSource }
export type PruningAction = 'retire' | 'withdraw' | 'revise' | 'remove' | 'keep' | 'undo'
export interface PruningDecision { id: string; listId: string; candidateId: string; object: PruningObject; action: PruningAction; reason: string; at: string; executor: 'claude' | 'learner'; undoOf?: string }
export interface SourceUtility { key: string; source: PruningSource; items: number; firsts: number; correct: number; accuracy: number | null }
export interface PruningList { version: 1; id: string; generatedAt: string; candidates: { id: string; category: 'retire' | 'withdraw' | 'repair'; object: PruningObject; evidence: Record<string, unknown>; suggestedAction: PruningAction }[]; sources: SourceUtility[] }
export interface PruningOverview { latest: PruningList | null; decisions: PruningDecision[]; error?: string; display?: { objects: Record<string, string>; sources: Record<string, string> } }
export const PRUNING_RULES: Readonly<{ generationDays: number; retireFirsts: number; retireIntervalDays: number; unusedDays: number; wrongFirsts: number; accuracyBelow: number }>
export const PRUNING_ACTIONS: Readonly<Record<string, string[]>>
export const ACTION_LABELS: Readonly<Record<PruningAction, string>>
export function objectKey(object: Pick<PruningObject, 'kind' | 'id'>): string
export function candidateId(category: string, object: PruningObject): string
export function activeDecisions(decisions?: PruningDecision[]): PruningDecision[]
export function pruningState(decisions?: PruningDecision[]): { active: PruningDecision[]; excluded: Set<string>; withdrawn: Set<string> }
export function itemExcluded(decisions: PruningDecision[] | undefined, id: string): boolean
export function practiceExclusions(flaggedIds?: Iterable<string>, decisions?: PruningDecision[]): Set<string>
export function materialWithdrawn(decisions: PruningDecision[] | undefined, kind: PruningObject['kind'], id: string | undefined): boolean
export function materialName(object: PruningObject, names?: Record<string, string>): string
export function utilitySourceName(source?: PruningSource, names?: Record<string, string>): string
export function pruneTask(task: CoreTask, decisions?: PruningDecision[]): CoreTask
