import { z } from 'zod'
import type { ExercisePedagogyReview, ExerciseQuestion } from '@/types/domain'
import { B2_PEDAGOGY_OPERATIONS } from '../../server/exercisePedagogyRubrics.mjs'

const band = z.number().int().min(1).max(5)
const text = z.string().min(1)
const span = z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), quote: text.max(100) }).strict()
  .refine((value) => value.end > value.start)

export const exercisePedagogyReviewSchema = z.object({
  schemaVersion: z.literal(1), rubric: z.enum(['b1-pc-imp-v1', 'b2-grammar-v1']), model: text,
  reviewedAt: z.iso.datetime({ offset: true }),
  items: z.array(z.object({
    slot: z.object({ id: text, requiredType: z.enum(['multiple-choice', 'fill-blank', 'rewrite']), requiredDifficulty: band }).strict(),
    origin: z.enum(['generated', 'local-bank', 'repaired']), repairCount: z.number().int().nonnegative(),
    audit: z.object({
      questionId: text, candidateHash: z.string().regex(/^[a-f0-9]{64}$/u), verdict: z.literal('pass'),
      perspective: z.object({
        status: z.literal('explicit'), cueSpans: z.array(span).min(1).max(4),
        counterReading: z.object({ answer: text, compatibleWithVisibleTask: z.literal(false), reason: text.max(140) }).strict().nullable(),
      }).strict(),
      alternatives: z.array(z.object({
        candidateIndex: z.number().int().nonnegative(), status: z.enum(['supported', 'contradicted']),
        cueIndexes: z.array(z.number().int().nonnegative()).max(4), reason: text.max(120),
      }).strict()).min(1).max(8),
      demand: z.object({
        assessedBand: band, scopeFit: z.literal('supported'),
        operations: z.array(z.object({
          kind: z.enum(['aspect-relation', 'verb-form-production', 'agreement', 'clause-integration', 'logical-relation', 'mood-selection', 'reference-resolution', 'register-choice', 'syntactic-transformation']),
          promptSpan: span, answerSpan: span,
        }).strict()).min(1).max(4),
      }).strict(),
      explanationSupport: z.object({ status: z.literal('supported'), unsupportedClaim: z.null() }).strict(),
      issueCodes: z.tuple([]),
    }).strict(),
  }).strict()).min(1).max(75),
}).strict().superRefine((value, ctx) => {
  if (value.rubric !== 'b1-pc-imp-v1') return
  value.items.forEach((item, index) => {
    if (item.audit.demand.operations.some((operation) => B2_PEDAGOGY_OPERATIONS.includes(operation.kind))) {
      ctx.addIssue({ code: 'custom', message: 'B1 审核包含其他标准的语言操作。', path: ['items', index, 'audit', 'demand', 'operations'] })
    }
  })
})

/** Structural/evidence binding only. The server recomputes candidate hashes and reviews semantics. */
export function pedagogyReviewMatchesQuestions(review: ExercisePedagogyReview, questions: readonly ExerciseQuestion[]): boolean {
  if (review.items.length !== questions.length || new Set(questions.map((q) => q.id)).size !== questions.length
    || new Set(review.items.map((item) => item.slot.id)).size !== questions.length) return false
  return review.items.every(({ slot, audit, origin, repairCount }) => {
    const q = questions.find((question) => question.id === slot.id)
    if (!q || q.type !== slot.requiredType || q.difficulty !== slot.requiredDifficulty || q.qualityStatus !== 'validated'
      || audit.questionId !== q.id || audit.demand.assessedBand !== slot.requiredDifficulty
      || (q.type === 'multiple-choice' && audit.demand.operations.some((operation) => operation.kind === 'verb-form-production'))
      || (origin === 'repaired' ? repairCount < 1 : repairCount !== 0)) return false
    const matches = (value: z.infer<typeof span>, target: string) => target.slice(value.start, value.end) === value.quote
    if (!audit.perspective.cueSpans.every((value) => matches(value, q.prompt))
      || !audit.demand.operations.every((operation) => matches(operation.promptSpan, q.prompt) && matches(operation.answerSpan, q.answer))) return false
    const answers = q.type === 'multiple-choice' ? q.options : [...new Set([q.answer, ...q.acceptableAnswers])]
    if (audit.alternatives.length !== answers.length || new Set(audit.alternatives.map((entry) => entry.candidateIndex)).size !== answers.length) return false
    return audit.alternatives.every((entry) => entry.candidateIndex < answers.length
      && entry.cueIndexes.every((index) => index < audit.perspective.cueSpans.length)
      && entry.status === (q.type !== 'multiple-choice' || answers[entry.candidateIndex] === q.answer ? 'supported' : 'contradicted'))
  })
}
