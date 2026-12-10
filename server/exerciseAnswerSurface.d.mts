export const QUESTION_BLANK_PATTERN: RegExp
export interface AnswerQuestion { type?: string; prompt?: string; answer?: string; acceptableAnswers?: readonly string[] }
export interface AnswerSurface { text: string; start: number; end: number; prompt: string }
export function acceptedAnswerSurfaces(question: AnswerQuestion): AnswerSurface[]
export function touchesAnswer(match: RegExpMatchArray & { index: number }, surface: AnswerSurface): boolean
export function needsElisionCheck(question: AnswerQuestion): boolean
export function decisionPrepositionIssue(question: AnswerQuestion): string | undefined
