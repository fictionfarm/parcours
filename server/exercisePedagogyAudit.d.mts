export type PedagogyQuestionType = 'multiple-choice' | 'fill-blank' | 'rewrite'
export interface PedagogyQuestion {
  id: string; type: PedagogyQuestionType; prompt: string; answer: string; acceptableAnswers?: readonly string[]; options?: readonly string[]
  explanation: string; conceptKey: string; difficulty: number; answerUnit?: 'sentence' | 'fragment'
}
export interface PedagogyUnit {
  level?: string; kind?: string; concepts?: readonly string[]; objectives?: readonly string[]; lessonContext?: Record<string, unknown>; learnerContext?: { scope?: string }
}
export interface PedagogySlot { id: string; requiredType: PedagogyQuestionType; requiredDifficulty: number }
export type PedagogyProtocolCode = 'COUNTER_READING_ALREADY_ACCEPTED' | 'SCHEMA_INVALID' | 'CANDIDATE_HASH_MISMATCH' | 'PROMPT_EVIDENCE_MISMATCH' | 'ANSWER_EVIDENCE_MISMATCH' | 'EVIDENCE_MISSING' | 'CANDIDATE_COVERAGE_INVALID' | 'CUE_REFERENCE_INVALID' | 'DUPLICATE_EVIDENCE' | 'VERDICT_INCONSISTENT' | 'UNKNOWN_QUESTION_ID' | 'DUPLICATE_QUESTION_ID' | 'MISSING_QUESTION_ID' | 'DEMAND_EVIDENCE_INVALID'
export type PedagogyRepairCode = 'SLOT_MISMATCH' | 'CANDIDATE_INVALID' | 'SOURCE_UNRELIABLE' | 'NO_TRANSFORMATION' | 'PERSPECTIVE_MISSING' | 'MULTIPLE_VALID_ANSWERS' | 'REFERENCE_ANSWER_INVALID' | 'ANSWER_UNIT_MISMATCH' | 'DEMAND_BELOW_SLOT' | 'DEMAND_ABOVE_SLOT' | 'OUT_OF_SCOPE' | 'EXPLANATION_ADDS_CONTEXT'
export type PedagogyUncertainCode = 'COUNTER_READING_UNCERTAIN' | 'ALTERNATIVE_UNCERTAIN' | 'DEMAND_UNCERTAIN' | 'SCOPE_UNCERTAIN' | 'EXPLANATION_UNCERTAIN' | 'AUDIT_UNCERTAIN'
export interface PedagogyFinding<Code extends string> extends PedagogySlot {
  index: number; code: Code; reason: string; scope: 'candidate' | 'batch'
  /** Present for response findings; prep failures may not have a usable candidate hash. */
  candidateHash?: string
}
export type PedagogyRepair = PedagogyFinding<PedagogyRepairCode>
export type PedagogyProtocolError = PedagogyFinding<PedagogyProtocolCode>
export type PedagogyUncertain = PedagogyFinding<PedagogyUncertainCode>
export interface PedagogySpan { start: number; end: number; quote: string }
export type PedagogyCheck = 'supported' | 'contradicted' | 'uncertain'
export interface PedagogyAudit {
  questionId: string; candidateHash: string; verdict: 'pass' | 'revise' | 'uncertain'
  perspective: { status: 'explicit' | 'ambiguous' | 'not-applicable'; cueSpans: PedagogySpan[]; counterReading: { answer: string; compatibleWithVisibleTask: boolean | null; reason: string } | null }
  alternatives: Array<{ candidateIndex: number; status: PedagogyCheck; cueIndexes: number[]; reason: string }>
  demand: { assessedBand: number | null; scopeFit: PedagogyCheck; operations: Array<{ kind: 'aspect-relation' | 'verb-form-production' | 'agreement' | 'clause-integration' | 'logical-relation' | 'mood-selection' | 'reference-resolution' | 'register-choice' | 'syntactic-transformation'; promptSpan: PedagogySpan; answerSpan: PedagogySpan }> }
  explanationSupport: { status: PedagogyCheck; unsupportedClaim: string | null }
  issueCodes: string[]
}
export interface PedagogyCandidate {
  index: number; questionId: string; candidateHash: string; slot: Readonly<PedagogySlot>; question: Readonly<PedagogyQuestion>
  unit: { level: string | null; kind: string; scope: 'unit'; concepts: readonly string[]; rubric?: 'b2-grammar-v1'; objectives?: readonly string[]; lessonContext?: Record<string, unknown> }
  answerUnit: 'sentence' | 'fragment'; source?: { instruction: string; source: string }
  candidateSurfaces: ReadonlyArray<{ candidateIndex: number; answer: string; text: string; start: number; end: number; prompt: string }>
}
export interface PreparedPedagogyAudit { schemaVersion: 1; applicable: boolean; candidates: readonly PedagogyCandidate[]; repairs: readonly PedagogyRepair[] }
export interface PedagogyAuditResult {
  applicable: boolean; ok: boolean; accepted: PedagogyAudit[]
  /** Mechanical audit failures: bounded re-audit of identical candidates; never content rewrite. */
  protocolErrors: PedagogyProtocolError[]
  /** Definite candidate structure/content failures: original slot may enter targeted rewriting. */
  repairs: PedagogyRepair[]
  /** Semantic uncertainty stays separate from defects. After bounded re-audit,
   * the workflow may request a new candidate within its repair budget; never implicit acceptance. */
  uncertain: PedagogyUncertain[]
}
export function isExercisePedagogyAuditApplicable(payload: unknown): boolean
/** Slots preserve an existing host contract across later candidate revisions. Snapshots are deeply frozen. */
export function prepareExercisePedagogyAudit(questions: readonly PedagogyQuestion[], payload: PedagogyUnit, slots?: readonly PedagogySlot[]): PreparedPedagogyAudit
export function validateExercisePedagogyAudit(prepared: PreparedPedagogyAudit, response: unknown): PedagogyAuditResult
export const EXERCISE_PEDAGOGY_AUDIT_PROMPT: string
export const EXERCISE_PEDAGOGY_DEMAND_RUBRIC: string

export function exercisePedagogyDemandRubric(payload: unknown): string
export function exercisePedagogyAuditPrompt(payload: unknown): string
export function exercisePedagogyTaskFormat(payload: unknown, narrativeFormat: string): string
