import type { ExerciseAttempt, ExerciseQuestion, ExerciseSet, PracticeProgress, PracticeProgressV2 } from '@/types/domain'

export function exerciseAnswerBinding(question: ExerciseQuestion): string {
  const parts: unknown[] = [question.id, question.type, question.prompt, question.answer, question.acceptableAnswers]
  if (question.answerUnit) parts.push(question.answerUnit)
  return JSON.stringify(parts)
}

/** v1's boolean prefix is resolved history, never a placeholder for pending work. */
export function practiceProgressV2(set: ExerciseSet, draft: PracticeProgress, attempts: ExerciseAttempt[] = []): PracticeProgressV2 {
  const responses: PracticeProgressV2['responses'] = draft.version === 2 ? { ...draft.responses } : Object.fromEntries(
    draft.outcomes.map((correct, index) => [set.questions[index].id, {
      answer: index === draft.index ? draft.answer : '', status: correct ? 'correct' : 'incorrect',
    }]),
  )
  for (const attempt of attempts) {
    if (!set.questions.some((question) => question.id === attempt.questionId)) continue
    responses[attempt.questionId] = {
      answer: attempt.answer, status: attempt.correct ? 'correct' : 'incorrect', grading: attempt.grading,
    }
  }
  const current = responses[set.questions[draft.index]?.id]
  return {
    version: 2, contextKey: draft.contextKey, index: draft.index,
    answer: current?.answer || draft.answer, responses,
    revealed: Boolean(current) || draft.revealed,
    summary: draft.version === 2 && draft.summary && Object.values(responses).some((response) => response.status === 'pending'),
    elapsedSeconds: draft.elapsedSeconds, updatedAt: draft.updatedAt,
  }
}

export function hasPracticeWork(draft: PracticeProgress): boolean {
  return Boolean(draft.answer.trim() || (draft.version === 1 ? draft.outcomes.length : Object.keys(draft.responses).length))
}
