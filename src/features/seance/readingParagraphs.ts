// Splitting extracted magazine text into reading paragraphs.

/** Breaks one extracted page into reading-sized paragraphs at sentence ends. */
export function readingParagraphs(text: string, target = 520): string[] {
  // A closing quotation mark (after a no-break space) stays with its sentence.
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+(?:[\s\u00a0]*[»”)])*\s*|$)/gu) ?? [text]
  const paragraphs: string[] = []
  let current = ''
  for (const sentence of sentences) {
    current += sentence
    if (current.length >= target) { paragraphs.push(current.trim()); current = '' }
  }
  if (current.trim()) paragraphs.push(current.trim())
  return paragraphs
}

/**
 * Paragraphs per page, with a sentence that runs over a page break kept whole on
 * the page where it starts (« en roue » … « libre »).
 */
export function pageParagraphs(texts: string[]): string[][] {
  const pages = texts.map((text) => readingParagraphs(text).filter((paragraph) => paragraph.trim()))
  for (let index = 0; index < pages.length - 1; index += 1) {
    const last = pages[index].at(-1)
    const following = pages.slice(index + 1).find((page) => page.length)
    if (!last || !following || /[.!?…»”:■]\s*$/u.test(last)) continue
    const first = following[0]
    const end = first.search(/[.!?…](?:[\s\u00a0]*[»”)])*(?:\s|$)/u)
    const cut = end < 0 ? first.length : first.slice(end).match(/^[.!?…](?:[\s\u00a0]*[»”)])*/u)![0].length + end
    pages[index][pages[index].length - 1] = `${last} ${first.slice(0, cut).trim()}`
    const rest = first.slice(cut).trim()
    if (rest) following[0] = rest
    else following.shift()
  }
  return pages
}
