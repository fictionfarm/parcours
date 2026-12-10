// JSON contracts for Codex's outputSchema. Teaching/answer validation remains
// independent: a well-formed response is not proof that its content is correct.
const text = { type: 'string' }
const integer = { type: 'integer' }
const list = (items) => ({ type: 'array', items })
const choice = (...values) => ({ type: 'string', enum: values })
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] })
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const strings = list(text)
const band = { type: 'integer', enum: [1, 2, 3, 4, 5] }
const question = object({ id: text, type: choice('multiple-choice', 'fill-blank', 'rewrite'), prompt: text, rewriteSource: nullable(text), options: strings,
  answer: text, acceptableAnswers: strings, explanation: text, conceptKey: text, difficulty: band })
export const EXERCISE_REPAIR_SCHEMA = object({ questions: list(question) })
const span = object({ start: integer, end: integer, quote: text })
const support = choice('supported', 'contradicted', 'uncertain')
export const EXERCISE_AUDIT_SCHEMA = object({ schemaVersion: { type: 'integer', enum: [1] }, audits: list(object({
  questionId: text, candidateHash: text, verdict: choice('pass', 'revise', 'uncertain'),
  perspective: object({ status: choice('explicit', 'ambiguous', 'not-applicable'), cueSpans: list(span),
    counterReading: nullable(object({ answer: text, compatibleWithVisibleTask: nullable({ type: 'boolean' }), reason: text })) }),
  alternatives: list(object({ candidateIndex: integer, status: support, cueIndexes: list(integer), reason: text })),
  demand: object({ assessedBand: nullable(band), scopeFit: support, operations: list(object({
    kind: choice('aspect-relation', 'verb-form-production', 'agreement', 'clause-integration', 'logical-relation', 'mood-selection', 'reference-resolution', 'register-choice', 'syntactic-transformation'), promptSpan: span, answerSpan: span,
  })) }),
  explanationSupport: object({ status: support, unsupportedClaim: nullable(text) }), issueCodes: strings,
})) })
export const AI_TASK_SCHEMAS = {
  exercise: object({ title: text, instructions: text, questions: list(question) }),
  // The model emits independent checks; validateExerciseAnswerReview derives
  // the final client verdict only after validating this raw response.
  'exercise-answer': object({ questionCheck: choice('usable', 'uncertain'),
    taskCheck: choice('satisfied', 'violated', 'uncertain'), frenchCheck: choice('correct', 'incorrect', 'uncertain'),
    explanation: text, correction: nullable(text) }),
  writing: object({ summary: text, strengths: strings, priorities: strings,
    corrections: list(object({ original: text, suggestion: text, reason: text, kind: choice('language-error', 'expression-suggestion') })), nextStep: text }),
  dictation: object({ summary: text, patterns: strings, focus: strings, encouragement: text }),
  vocabulary: object({ term: text, lemma: text, meaningZh: text, partOfSpeech: text, genderOrConjugation: text,
    fixedPreposition: text, collocations: { ...strings, minItems: 2, maxItems: 2 }, wordFamily: text, etymology: text,
    roots: strings, derivations: strings, confusables: strings, register: choice('formal', 'neutral', 'informal'), topic: text, personalExample: text }),
  reading: object({ answer: text }),
}

const halfPoint = { type: 'number', minimum: 0, multipleOf: 0.5 }
export const EXAM_WRITING_ESTIMATE_SCHEMA = object({ exercises: list(object({
  itemId: text, exercise: text, maxPoints: halfPoint,
  criteria: list(object({ nameFr: text, nameZh: text, maxPoints: halfPoint, points: halfPoint, reasonZh: text })),
  adviceZh: text,
})) })
export const EXAM_ORAL_FEEDBACK_SCHEMA = object({
  coverage: object({ coveredZh: strings, missingZh: strings }), structureZh: text,
  improvements: { ...list(object({ adviceZh: text, exampleFr: text })), minItems: 3, maxItems: 5 },
})
