import type { WordForm, WordRecord } from './words.mjs'
import type { SourceRef } from './sourceRef.mjs'
export const WORD_REVIEW_DAILY_NEW: number
/** One line of lookups.jsonl: a word looked up while reading or listening, whether it was saved or not. */
export interface LookupEvent { at: string; lemma: string; form: string; context?: string; source?: string; sourceRef?: SourceRef; partOfSpeech?: string; gender?: string; meaningZh?: string }
export function lookupHistory(word: Pick<WordRecord, 'lemma' | 'forms'>, events?: LookupEvent[]): (WordForm | LookupEvent)[]
export function validLookupEvent(event: unknown): event is LookupEvent
/** One line of word-reviews.jsonl: when the word joined the queue and the day it is first due. */
export interface WordReviewEntry { at: string; wordId: string; availableOn: string }
/** An entry as the records return it, with what its question needs from the word. */
export interface WordReview extends WordReviewEntry {
  itemId: string; lemma: string; meaningZh: string; partOfSpeech: string; lookups: number
  sentence?: { form: string; before: string; after: string }
}
export type WordReviewState = { lookups: number; state: 'none' | 'pending' } | { lookups: number; state: 'entered' | 'later'; availableOn: string }
export function wordReviewId(wordId: string): string
export function reviewableWordId(wordId: unknown): boolean
export function wordLookups(word: Pick<WordRecord, 'forms'>): WordForm[]
export function addDays(day: string, days: number): string
export function validWordReviewEntry(entry: unknown): entry is WordReviewEntry
export function planWordReviews(words: WordRecord[], entries: WordReviewEntry[], today: string, options?: { at?: string; limit?: number; lookups?: LookupEvent[] }): WordReviewEntry[]
export function wordReviewSentence(word: Pick<WordRecord, 'forms'>): WordReview['sentence'] | undefined
export function wordReviewView(entry: WordReviewEntry, word: WordRecord | undefined, lookups?: LookupEvent[]): WordReview | undefined
export function wordReviewStatus(word: Pick<WordRecord, 'id' | 'lemma' | 'forms'>, reviews: Pick<WordReviewEntry, 'wordId' | 'availableOn'>[] | undefined, today: string, events?: LookupEvent[]): WordReviewState
