import { expect, it } from 'vitest'
import { OFFLINE_GRAMMAR_QUESTIONS } from '@/data/offlineGrammarQuestions'
import type { ExerciseSet } from '@/types/domain'
import { hasPracticeWork, practiceProgressV2 } from './practiceResponses'
const set: ExerciseSet = { id: 'legacy', unitId: 'grammar-week-3', title: '旧题组', instructions: '', level: 'A1', generator: 'local', createdAt: '2026-09-05T00:00:00.000Z', questions: OFFLINE_GRAMMAR_QUESTIONS.slice(0, 3) }
it('migrates genuine v1 boolean history without using false placeholders for unanswered questions', () => {
  const old = { version: 1 as const, contextKey: 'legacy', index: 2, answer: 'non envoyé', outcomes: [true, false], revealed: false, elapsedSeconds: 90, updatedAt: set.createdAt }
  const draft = practiceProgressV2(set, old)
  expect(draft).toMatchObject({ version: 2, index: 2, answer: 'non envoyé', revealed: false, elapsedSeconds: 90 })
  expect(Object.keys(draft.responses)).toHaveLength(2)
  expect(draft.responses[set.questions[0].id].status).toBe('correct')
  expect(draft.responses[set.questions[1].id].status).toBe('incorrect')
  expect(draft.responses[set.questions[2].id]).toBeUndefined()
  expect(hasPracticeWork(draft)).toBe(true)
})
it('recovers a transaction committed after a pending draft without creating a second attempt', () => {
  const draft = practiceProgressV2(set, { version: 2, contextKey: 'same', index: 0, answer: 'variante', responses: { [set.questions[0].id]: { answer: 'variante', status: 'pending' } }, revealed: true, summary: true, elapsedSeconds: 0, updatedAt: set.createdAt }, [{ id: 'attempt', setId: set.id, questionId: set.questions[0].id, sessionId: 'session', answer: 'variante', correct: true, score: 1, feedback: '', attemptedAt: set.createdAt }])
  expect(draft.responses[set.questions[0].id]).toMatchObject({ answer: 'variante', status: 'correct' })
})
