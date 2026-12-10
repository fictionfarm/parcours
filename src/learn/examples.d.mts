import type { SourceRef } from './sourceRef.mjs'
export type ExampleStyle = 'highlight' | 'underline'
export interface ExampleEvent {
  type: 'collect' | 'translate' | 'edit' | 'favorite' | 'unfavorite' | 'remove' | 'daily' | 'review'
  exampleId: string; itemId: string; sourceRef: SourceRef; at: string; sessionId: string
  text?: string; translationZh?: string; style?: ExampleStyle; anchor?: string; date?: string; replaces?: string; result?: 'remembered' | 'forgot'
}
export interface Example {
  /** The imported book (书库) it came from was deleted; the label stays, the reader link does not. */
  sourceRemoved?: boolean
  pruned?: boolean; recommendationHidden?: boolean; exampleId: string; sourceRef: SourceRef; text: string; anchor: string; style: ExampleStyle
  translationZh?: string; collected: boolean; favorite: boolean; createdAt: string; updatedAt: string
  reviewStep: number; dueAt?: string; lastDaily?: string
}
export interface ExampleState { examples: Example[]; daily: Record<string, string> }
export class ExampleError extends Error { statusCode: number; constructor(message: string, statusCode?: number) }
export function normalizeExample(text: string): string
export function exampleId(ref: SourceRef, original: string): Promise<string>
export function validateExampleEvent(input: unknown): ExampleEvent
export function exampleState(events: unknown[], decisions?: import('./pruning.mjs').PruningDecision[]): ExampleState
export const REVIEW_DAYS: number[]
export function chooseDaily(state: ExampleState, date: string): Example | undefined
export interface LiteratureExample { text: string; anchor: string; sourceRef: SourceRef }
export function literatureExample(texts: { id: string; title: string; paragraphs: string[] }[], date: string): LiteratureExample | undefined
export function rotateExample<T>(candidates: T[], date: string): T | undefined
