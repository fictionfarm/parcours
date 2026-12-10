import type { BankItem } from '../v3/learn/types'
import type { SourceRef } from './sourceRef.mjs'
import type { ExerciseContext } from './unitExercises.mjs'
import type { Textbook } from '../v3/textbook/types'
import type { LearnRecords } from '../v3/learn/types'
export interface AcfleItem {
  grammarTopic?: string
  id: string; kind: 'choice' | 'blank' | 'drag'; prompt: string; instruction?: string;
  answers: string[][]; choices?: string[]; blanks: number; correctChoiceIndex?: number;
  sourceRef: SourceRef; level: string | null
  blindCheck?: { status: string }
  review?: { decision: string; reviewedBy: string; reviewedAt: string }
}
export function acfleItemId(id: string, blankIndex: number): string
export function acfleSegments(prompt: string): string[]
export function acfleContexts(books: Textbook[], records?: Partial<LearnRecords>): [string, string][]
export function adaptAcfle(items: AcfleItem[], context: Pick<ExerciseContext, 'level'>, warn?: (message: string) => void): (BankItem & { sourceRef: SourceRef })[]
export function createAcfleCache(): {
  has(book: string, unit: string): boolean;
  set(book: string, unit: string, items: AcfleItem[]): void;
  clear(): void;
  provider: (context: ExerciseContext) => (BankItem & { sourceRef: SourceRef })[]
}
export function gradeAcfleExercise(item: BankItem, response: string): { correct: boolean; nearMiss?: 'accents' }
export function prepareAcfleExercise<T extends BankItem>(item: T, random?: () => number): T
