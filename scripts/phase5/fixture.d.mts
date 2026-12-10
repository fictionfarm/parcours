import type { ListeningQuestions } from '../../src/v3/learn/listening'
export const answers: string[]
export const sentences: string[]
export const transcript: string
export function fixtureQuestions(level?: string, dictation?: boolean): ListeningQuestions
export function createPhase5Fixture(destination: string): Promise<string>
