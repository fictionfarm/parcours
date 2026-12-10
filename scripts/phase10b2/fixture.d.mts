import type { ListeningQuestions, ListeningQuestion } from '../../src/v3/learn/listening'
export function createListeningTaskFixture(content: string, directory: string, weak?: boolean, now?: Date): Promise<void>
export const listeningQuestions: ListeningQuestion[]
export const listeningCache: ListeningQuestions
export const listeningText: string
export const taskFixtureDraft: string
export function silentWav(): Buffer
