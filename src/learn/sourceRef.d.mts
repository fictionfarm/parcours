export class SourceRefError extends Error {}

export type SourceKind = 'textbook' | 'book' | 'exam' | 'literature' | 'magazine' | 'rfi' | 'acfle' | 'free' | 'frhelper'

export interface SourceRef {
  kind: SourceKind
  /** Stable id of the document: a textbook (`latelier-b2`), a book, an exam paper, a literature text… */
  id: string
  unit?: string
  page?: number
  paragraph?: number
  /** Stable manifest media id; a page may contain multiple tracks. */
  media?: string
  /** Human name of the document, without unit or page. */
  label: string
}

export const SOURCE_KINDS: readonly SourceKind[]
export function sourceRef(input: unknown): SourceRef
export function sourceKey(ref: SourceRef): string
export function sourceLabel(ref: SourceRef): string
