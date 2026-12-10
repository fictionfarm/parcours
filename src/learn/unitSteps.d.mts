import type { Textbook, TextbookPage, Unit } from '../v3/textbook/types'
import type { MainlineLevel, StepId, UnitProgress } from './mainline.mjs'
export const BOOK_ORDER: string[]
export const LEVELS: MainlineLevel[]
export const STEP_LABELS: Record<StepId, string>
export function levelOf(id: string): MainlineLevel
export function levelAllows(level: string, itemLevel: string): boolean
export function unitPages(book: Textbook, unit: Unit): TextbookPage[]
export function sectionPages(book: Textbook, unit: Unit, names: string[]): TextbookPage[]
export function stepsForUnit(book: Textbook, unit: Unit): Pick<UnitProgress, 'level' | 'inputPages' | 'focusPages' | 'vocabularyPages' | 'outputPages' | 'audio'>
