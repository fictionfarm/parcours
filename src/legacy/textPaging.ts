/** Keep every character, preferring sentence or word boundaries. The budget
 * counts wide CJK characters twice so Chinese feedback has similar density. */
export function splitTextPages(text: string, budget = 420, lineBreakWeight = 1): string[] {
  const characters = Array.from(text)
  const pages: string[] = []
  let start = 0
  while (start < characters.length) {
    let end = start
    let weight = 0
    let boundary = start
    while (end < characters.length) {
      const character = characters[end]
      const nextWeight = character === '\n' ? Math.max(1, lineBreakWeight) : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(character) ? 2 : 1
      if (weight + nextWeight > Math.max(1, budget) && end > start) break
      weight += nextWeight
      end += 1
      if (weight >= budget * .6 && /[\s.!?。！？；;]/u.test(character)) boundary = end
    }
    if (end < characters.length && boundary > start) end = boundary
    pages.push(characters.slice(start, end).join(''))
    start = end
  }
  return pages.length ? pages : ['']
}
