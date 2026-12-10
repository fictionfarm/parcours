export function normalizedQuote(text: string): { value: string; spans: [number, number][] }
export function normalizeWriting(text: string): string
export interface CorrectionRange { index: number; start: number; end: number }
export function correctionRanges(text: string, corrections: { original: string }[]): CorrectionRange[]
