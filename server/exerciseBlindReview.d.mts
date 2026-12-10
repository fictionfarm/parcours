import type { PedagogyQuestion, PedagogyUnit, PedagogySlot, PedagogyRepair } from './exercisePedagogyAudit.mjs'

export interface BlindReviewTask {
  id: string; revision: string; type: 'multiple-choice' | 'fill-blank' | 'rewrite'
  prompt: string; answerUnit: 'sentence' | 'fragment'
  options: ReadonlyArray<{ id: string; value: string; sentence: string }>
}
export interface PreparedBlindReview {
  applicable: boolean
  modelInput: Readonly<{ schemaVersion: 1; allowedTargetTenses: readonly ['pc', 'imp']; tasks: readonly BlindReviewTask[] }>
  preparationRepairs: readonly PedagogyRepair[]
}
export interface BlindReviewFinding extends PedagogySlot {
  index: number; candidateHash?: string; code: string; reason: string
}
export interface BlindReviewResult {
  applicable: boolean
  /** Only answer agreement. Not a final pedagogy approval. */
  agreements: Array<{ questionId: string; candidateHash: string; solution: unknown }>
  repairs: BlindReviewFinding[]
  comparisons: Array<BlindReviewFinding & { independentAnswers: string[]; referenceAnswers: string[] }>
  uncertain: BlindReviewFinding[]
  protocolErrors: BlindReviewFinding[]
}
/** Pure experimental protocol; no model requests or production integration. */
export function prepareExerciseBlindReview(questions: readonly PedagogyQuestion[], payload: PedagogyUnit, slots?: readonly PedagogySlot[]): PreparedBlindReview
/** Use the original prepared object, not a deserialized or forged projection. */
export function validateExerciseBlindReview(prepared: PreparedBlindReview, response: unknown): BlindReviewResult
export const EXERCISE_BLIND_REVIEW_PROMPT: string
