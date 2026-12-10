import type { PedagogyAudit, PedagogyCandidate, PedagogyFinding, PedagogyQuestion, PedagogySlot, PedagogyUnit } from './exercisePedagogyAudit.mjs'

export interface PedagogyExercise { questions: PedagogyQuestion[]; [key: string]: unknown }
export interface WorkflowRepair extends PedagogySlot {
  index: number; reason: string; candidateHash?: string; code?: string; scope?: 'candidate' | 'batch'
  reasons?: string[]; findings?: PedagogyFinding<string>[]; [key: string]: unknown
  /** Valid unresolved semantic findings motivating a redesign, not proven errors. */
  uncertainties?: PedagogyFinding<string>[]
}
export interface PedagogyProgress {
  stage: 'reviewing' | 'repairing' | 'rechecking'
  completedQuestions: number; totalQuestions: number; batchIndex: 1; batchCount: 1
  /** Current-hash accepted questions only; reviewTotal stays equal to the whole set size. */
  reviewedQuestions: number; reviewTotal: number; reviewBatchIndex: number; reviewBatchCount: number
  reviewCompletedBatches: number
  repairQuestions?: number
}
export interface PedagogyWorkflowInput<Exercise extends PedagogyExercise = PedagogyExercise> {
  /** Second-stage input: final IDs, types and difficulties are fixed before any inspect/network effect. */
  unit: PedagogyUnit; exercise: Exercise; localReplacementIds?: string[]; model: string
  signal?: AbortSignal; onProgress?: (progress: PedagogyProgress) => void
}
export interface PedagogyWorkflowDependencies<Exercise extends PedagogyExercise = PedagogyExercise> {
  /** Independent fixed-candidate audit batches may overlap. */
  auditConcurrency?: 1 | 2
  /** Disjoint repair slots may overlap; every merged round is inspected again. */
  repairConcurrency?: 1 | 2
  /** May normalize content; neither normalized questions nor repair requirements may change the input slots. */
  inspect: (exercise: Exercise, unit: PedagogyUnit) => { exercise: Exercise; repairs: WorkflowRepair[] }
  requestAudit: (request: {
    candidates: PedagogyCandidate[]; unit: PedagogyUnit; protocolFeedback: PedagogyFinding<string>[]
    attempt: number; signal?: AbortSignal
  }) => Promise<unknown>
  requestRepairs: (request: {
    exercise: Exercise; repairs: WorkflowRepair[]; unit: PedagogyUnit; attempt: number; signal?: AbortSignal
  }) => Promise<{ exercise: Exercise; acceptedIds: string[]; failures: Map<string, unknown> }>
  now?: () => Date | string | number
}
export interface PedagogyReview {
  schemaVersion: 1; rubric: 'b1-pc-imp-v1' | 'b2-grammar-v1'; model: string; reviewedAt: string
  items: Array<{ slot: PedagogySlot; origin: 'generated' | 'local-bank' | 'repaired'; repairCount: number; audit: PedagogyAudit }>
}
export interface PedagogyWorkflowResult<Exercise extends PedagogyExercise = PedagogyExercise> {
  data: Exercise & { pedagogyReview: PedagogyReview }
  recovery: { repairAttempts: number; repairedQuestionCount: number; localReplacementRequired: 0 }
  localReplacementsRetained: number
}
/** Runtime failures carry code + findings. Protocol failures never enter content repair.
 * Valid semantic uncertainty gets two same-candidate reviews, then may request a new task
 * within the shared three-round repair budget. Every changed hash is fully re-audited.
 * Validated concrete defects with an explicit revise verdict can be repaired even when independent checks are uncertain.
 * PEDAGOGY_PROTOCOL_EXHAUSTED | PEDAGOGY_REPAIR_EXHAUSTED
 * PEDAGOGY_REPAIR_SCOPE_VIOLATION | PEDAGOGY_REPAIR_CONTRACT_INVALID | PEDAGOGY_INSPECTION_INVALID
 * PEDAGOGY_SLOT_CONTRACT_INVALID | PEDAGOGY_INPUT_INVALID | PEDAGOGY_NOT_APPLICABLE | PEDAGOGY_INCOMPLETE; cancellation is AbortError.
 * Dependency/network errors other than PEDAGOGY_PROTOCOL_RESPONSE propagate unchanged.
 */
export function runExercisePedagogyWorkflow<Exercise extends PedagogyExercise>(input: PedagogyWorkflowInput<Exercise>, dependencies: PedagogyWorkflowDependencies<Exercise>): Promise<PedagogyWorkflowResult<Exercise>>
