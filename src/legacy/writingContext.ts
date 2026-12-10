/**
 * Keep the correction's exact range; expand only the excerpt's outer edges.
 * Whitespace boundaries also preserve French accents (including combining marks),
 * apostrophes and hyphenated words without normalizing the source text.
 */
export function correctionContext(
  body: string,
  { startOffset, endOffset }: { startOffset: number; endOffset: number },
  contextLength = 90,
) {
  let start = Math.max(0, startOffset - contextLength)
  let end = Math.min(body.length, endOffset + contextLength)

  while (start > 0 && !/\s/u.test(body[start - 1]) && !/\s/u.test(body[start])) start -= 1
  while (end < body.length && !/\s/u.test(body[end - 1]) && !/\s/u.test(body[end])) end += 1

  const omittedBefore = body.slice(0, start).trim().length > 0
  const omittedAfter = body.slice(end).trim().length > 0
  return {
    before: omittedBefore ? body.slice(start, startOffset).trimStart() : body.slice(start, startOffset),
    after: omittedAfter ? body.slice(endOffset, end).trimEnd() : body.slice(endOffset, end),
    omittedBefore,
    omittedAfter,
  }
}
