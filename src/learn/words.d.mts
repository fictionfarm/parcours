import type { SourceRef } from './sourceRef.mjs'
export type WordKind = 'word' | 'phrase' | 'zh'
export type ImportField = 'lemma' | 'kind' | 'partOfSpeech' | 'gender' | 'meaningZh' | 'alsoVerbFormOf'
export type EditableField = ImportField | 'ipa' | 'starred'
export interface WordForm { form: string; context: string; source: string; at: string; sourceRef?: SourceRef }
export interface WordValues { kind: WordKind; lemma: string; partOfSpeech: string; gender: string; meaningZh: string; alsoVerbFormOf?: string | null }
export interface FrhelperImport { word: string; quality: 'ai' | 'fallback'; managedFields: ImportField[]; values: WordValues; definition?: string; ipa?: string }
export interface WordInput { kind?: WordKind; lemma: string; partOfSpeech?: string; gender?: string; meaningZh?: string; ipa?: string; starred?: boolean; forms?: WordForm[]; alsoVerbFormOf?: string | null; frhelper?: { definition: string } }
export interface WordRecord extends WordValues { id: string; ipa: string; starred: boolean; forms: WordForm[]; frhelper?: { definition: string; imports?: FrhelperImport[] }; editedFields?: EditableField[]; createdAt: string; updatedAt: string }
export interface FailedImportBatch { batch: number; count: number; reason: string }
export interface ImportReport { added: number; merged: number; skipped: number; fallback?: number; totalBatches?: number; completedBatches?: number[]; failedBatches?: FailedImportBatch[] }
export interface ImportProgress { batch: number; totalBatches: number; phase: 'preparing' | 'organizing' | 'saved'; report: ImportReport }
export interface FrhelperRow { word: string; definition: string; ipa: string; starred: boolean }
export const IMPORT_FIELDS: ImportField[]
export const EDITABLE_FIELDS: EditableField[]
export class WordError extends Error { statusCode: number; constructor(message: string, statusCode?: number) }
export function normalizeLemma(value: string): string
export function wordKind(lemma: string): WordKind
export function validateWordInput(payload: unknown, options?: { partial?: boolean }): Omit<WordRecord, 'id' | 'createdAt' | 'updatedAt'>
export function validateWordRecord(payload: unknown): WordRecord
export function mergeForms(existing: WordForm[], incoming: WordForm[]): WordForm[]
export function mergeWord(existing: WordRecord, incoming: ReturnType<typeof validateWordInput>, at: string): WordRecord
export function cleanDefinition(value: string): string
export function parseCsv(text: string): string[][]
export function frhelperHint(definition: string): { verb: string | null; body: string }
export function reliablePartOfSpeech(definition: string): { partOfSpeech: string; gender: string }
export function conservativeFrhelperEntry(row: FrhelperRow, at?: string): ReturnType<typeof validateWordInput>
export function parseFrhelperCsv(csv: string, at?: string): { rows: FrhelperRow[]; entries: ReturnType<typeof validateWordInput>[]; skipped: number }
