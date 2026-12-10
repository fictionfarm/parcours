export interface SupplementalNote {
  id: string
  title: string
  level: string
  mode: 'use' | 'recognition'
  placements: string[]
  overview: string
  points: { text: string; examples: { fr: string; zh: string }[] }[]
  mistakes: { wrongFr: string; rightFr: string; reasonZh: string }[]
}
export interface NotesDocument { schemaVersion: 1; notes: SupplementalNote[] }
export type NotePlacement = { kind: 'verbs' | 'literature' | 'speaking' }
  | { kind: 'speaking'; topic: string }
  | { kind: 'unit'; book: string; unit: string }
  | { kind: 'tense'; tense: string }
  | { kind: 'writing'; level: string }
  | { kind: 'exam'; level: string; section: string }
export function parseNotePlacement(key: string): NotePlacement
export function notesAt(notes: SupplementalNote[], placement: string): SupplementalNote[]
export function noteMetrics(note: SupplementalNote): { chineseCharacters: number; frenchSentences: number }
export function validateNote(note: unknown): SupplementalNote
export function validateNotesDocument(value: unknown, options?: { allowEmpty?: boolean }): NotesDocument
