import type { Example } from '@/learn/examples.mjs'
import type { SourceRef } from '@/learn/sourceRef.mjs'

/** Whitespace normalization keeps offsets into the actual source text. */
export function anchorRange(text: string, anchor: string): { start: number; end: number } | undefined {
  const parts = [...text.matchAll(/\s+|[^\s]/g)]
  const normalized = parts.map(([char]) => /\s/u.test(char) ? ' ' : char).join('')
  const quote = anchor.replace(/\s+/gu, ' ').trim()
  const start = normalized.indexOf(quote)
  // Ambiguous or changed source: omit the mark rather than marking the wrong text.
  if (!quote || start < 0 || normalized.indexOf(quote, start + 1) >= 0) return undefined
  return { start: parts[start].index, end: parts[start + quote.length - 1].index + parts[start + quote.length - 1][0].length }
}
const IMPORTED_BOOK = /^book-[0-9a-f]{16}$/u, IMPORTED_ARTICLE = /^book-[0-9a-f]{16}-a\d+$/u
/** The reader a source opens in, without the query: bundled and imported (书库) books have different readers.
    Examples (例句) and words (词汇库 › 查看出处) both go back through this. */
export function sourceReaderPath(ref: Pick<SourceRef, 'kind' | 'id' | 'page'>) {
  return ref.kind === 'literature' ? `/library/literature/${encodeURIComponent(ref.id)}`
    : ref.kind === 'textbook' && ref.page !== undefined ? IMPORTED_BOOK.test(ref.id) ? `/library/textbooks/imported/${encodeURIComponent(ref.id)}/pages/${ref.page}` : `/library/textbooks/${encodeURIComponent(ref.id)}/${ref.page}`
    : ref.kind === 'magazine' ? IMPORTED_ARTICLE.test(ref.id) ? `/library/magazines/${encodeURIComponent(ref.id)}` : `/library/cahiers/${encodeURIComponent(ref.id)}` : undefined
}
export function sourceUrl(example: Pick<Example, 'sourceRef' | 'exampleId'> & { sourceRemoved?: boolean }) {
  const ref = example.sourceRef
  // A book deleted from 书库 has no reader to go back to; the example keeps its label.
  if (example.sourceRemoved) return undefined
  const base = sourceReaderPath(ref)
  if (!base) return undefined
  const params = new URLSearchParams({ example: example.exampleId })
  if (ref.paragraph !== undefined) params.set('paragraph', String(ref.paragraph))
  return `${base}?${params}`
}
