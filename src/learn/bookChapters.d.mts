export interface PlacementTable { books?: Record<string, { tocSha256?: string; floor?: string; chapters?: Record<string, {
  taught?: string; units?: string[]; add?: string[]; pages?: Record<string, { taught?: string; units?: string[] }> }> }> }
export interface PlaceableItem { chapter?: { number: number | string } | number | string; page: number; bookLevel?: string; prompt: string
  instruction?: string; examples?: string[]; context?: string[]; [key: string]: unknown }
export function unitOrder(ref: string): number
export function floorLevel(bookLevel: unknown, fallback?: string): 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | undefined
export function bookItemPlacement(bookId: string, item: PlaceableItem, tocUnits?: string[], table?: PlacementTable): { level: string | undefined; taught: string | undefined; units: string[] }
export function bookItemTexts(item: PlaceableItem): string[]
export function bookUnitItems<T extends PlaceableItem>(bookId: string, items: T[], chapterOf: (item: T) => { units: string[] } | undefined, unit: string,
  options?: { table?: PlacementTable; tocSha256?: string; lexicon?: unknown }): (T & { level: string })[]
