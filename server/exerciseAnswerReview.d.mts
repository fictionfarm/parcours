export interface ExerciseAnswerReviewInput {
  questionId: string
  type: 'fill-blank' | 'rewrite'
  answerUnit?: 'sentence' | 'fragment'
  prompt: string
  answer: string
  acceptableAnswers: string[]
  userAnswer: string
}
export interface ExerciseAnswerReviewResult {
  verdict: 'correct' | 'incorrect' | 'uncertain'
  explanation: string
  correction: string | null
}
export const EXERCISE_ANSWER_REVIEW_PROMPT: string
export const EXERCISE_ANSWER_BLIND_REVIEW_PROMPT: string
export function prepareExerciseAnswerReview(input: unknown): ExerciseAnswerReviewInput
export function prepareBlindExerciseAnswerReview(input: ExerciseAnswerReviewInput): Omit<ExerciseAnswerReviewInput, 'answer' | 'acceptableAnswers'>
export function validateExerciseAnswerReview(value: unknown, input?: ExerciseAnswerReviewInput): ExerciseAnswerReviewResult
export function reconcileExerciseAnswerReviews(first: unknown, second: unknown, input: ExerciseAnswerReviewInput): ExerciseAnswerReviewResult
