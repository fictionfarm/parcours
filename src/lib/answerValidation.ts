import { QUESTION_BLANK_PATTERN } from '../../server/exerciseAnswerSurface.mjs'

export { normalizeFrenchAnswer, isExactFrenchAnswer } from '../../server/frenchAnswerNormalization.mjs'

export function materializeExerciseAnswer(question: { prompt: string }, answer: string): string {
  return QUESTION_BLANK_PATTERN.test(question.prompt)
    ? question.prompt.replace(QUESTION_BLANK_PATTERN, answer).replace(/([’'])\s+/g, '$1')
    : answer
}
