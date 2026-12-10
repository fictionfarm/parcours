import type { ExercisePedagogyReview, ExerciseQuestion } from '../../src/types/domain'

/** Synthetic transport/binding fixture, not a claim about model or grammar quality. */
export function reviewFixture(questions: readonly ExerciseQuestion[], localIds: string[] = []): ExercisePedagogyReview {
  return {
    schemaVersion: 1, rubric: 'b1-pc-imp-v1', model: 'deepseek-v4-pro', reviewedAt: '2026-09-06T00:00:00.000Z',
    items: questions.map((q) => ({
      slot: { id: q.id, requiredType: q.type, requiredDifficulty: q.difficulty! },
      origin: localIds.includes(q.id) ? 'local-bank' : 'generated', repairCount: 0,
      audit: {
        questionId: q.id, candidateHash: 'a'.repeat(64), verdict: 'pass',
        perspective: { status: 'explicit', cueSpans: [{ start: 0, end: 1, quote: q.prompt.slice(0, 1) }], counterReading: null },
        alternatives: (q.type === 'multiple-choice' ? q.options : [...new Set([q.answer, ...q.acceptableAnswers])]).map((answer, candidateIndex) => ({
          candidateIndex, status: q.type !== 'multiple-choice' || answer === q.answer ? 'supported' : 'contradicted', cueIndexes: [0], reason: '合成传输测试记录',
        })),
        demand: { assessedBand: q.difficulty!, scopeFit: 'supported', operations: [{
          kind: 'aspect-relation', promptSpan: { start: 0, end: 1, quote: q.prompt.slice(0, 1) }, answerSpan: { start: 0, end: 1, quote: q.answer.slice(0, 1) },
        }] },
        explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [],
      },
    })),
  }
}

export function reviewQuestions(count = 3): ExerciseQuestion[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `b${Math.floor(index / 25) + 1}-q${index % 25 + 1}`,
    type: 'fill-blank', prompt: `Scène ${index + 1}. Décrivez une habitude passée : le soir, nous ___ ensemble. (dîner)`,
    options: [], answer: 'dînions', acceptableAnswers: [], explanation: '此处按指定的习惯视角使用未完成过去时。',
    conceptKey: 'imparfait', difficulty: 3, qualityStatus: 'validated', qualityIssues: [], fingerprint: `synthetic-${index}`,
  }))
}
