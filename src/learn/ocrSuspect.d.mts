export interface OcrLexicon { known: Set<string>; bare: Map<string, string> }
export function defaultLexicon(): OcrLexicon
export function lexicon(known: Set<string>, authored?: Set<string>): OcrLexicon
export function suspiciousWord(word: string, lexicon?: OcrLexicon): string | undefined
export function suspiciousText(text: string, lexicon?: OcrLexicon): boolean
