import type { Attempt } from '../v3/learn/types'
export interface ItemState { itemId: string; attempts: number; streak: number; lastAt: string; lastCorrect: boolean; dueOn: string }
export const INTERVAL_DAYS: number[]
export function localDate(value: Date | string): string
export function itemStates(attempts: Attempt[]): Map<string, ItemState>
export function answeredItemStates(attempts: Attempt[]): Map<string, ItemState>
