import type { BankItem } from '../v3/learn/types'
import type { SourceRef } from './sourceRef.mjs'
import type { ExerciseContext } from './unitExercises.mjs'
export interface BookItem {
  grammarTopic?: string
  id: string; type: 'cloze' | 'sentence' | 'choice'; prompt: string; instruction: string;
  context: string[]; examples: string[]; answers: string[]; options?: string[];
  chapter: { number: number | string; title: string }; page: number; sourceRef: SourceRef;
  bookLevel: string; accuracy: 'blind-agreed'; blindCheck: { batch: string; model: string; status: 'agree' }
}
export function bookItemId(id: string): string
export function bookContext(item: BookItem): string[]
export function adaptBooks(items: BookItem[], context: Pick<ExerciseContext, 'level'>): (BankItem & { sourceRef: SourceRef })[]
export function createBooksCache(): {
  has(book: string, unit: string): boolean;
  set(book: string, unit: string, items: BookItem[]): void;
  clear(): void;
  provider: (context: ExerciseContext) => (BankItem & { sourceRef: SourceRef })[]
}
export function gradeBookExercise(item: BankItem, response: string): { correct: boolean; nearMiss?: 'accents' }
