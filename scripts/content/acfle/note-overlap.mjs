// Longest contiguous overlap, not a bag-of-words comparison. Accent/case/spacing
// variants are normalized conservatively; elisions and hyphens separate words.
export const frenchWords = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/\p{Script=Latin}+/gu) ?? []
export const chineseCharacters = (s) => s.normalize('NFKC').match(/\p{Script=Han}/gu) ?? []

export function longestOverlap(a, b) {
  let previous = new Uint32Array(b.length + 1), maximum = 0
  for (const token of a) {
    const current = new Uint32Array(b.length + 1)
    for (let j = 0; j < b.length; j++) if (token === b[j]) { current[j + 1] = previous[j] + 1; maximum = Math.max(maximum, current[j + 1]) }
    previous = current
  }
  return maximum
}

export function noteOverlap(note, sources) {
  // Never join unrelated fields or different source lessons across boundaries.
  const zh = [note.title, note.overview, ...note.points.flatMap((p) => [p.text, ...p.examples.map((e) => e.zh)]), ...note.mistakes.map((m) => m.reasonZh)]
  const fr = [...note.points.flatMap((p) => p.examples.map((e) => e.fr)), ...note.mistakes.flatMap((m) => [m.wrongFr, m.rightFr])]
  // Also scan Latin snippets in the Chinese explanations.
  const rows = sources.map((source) => ({ sourceId: source.id,
    frenchWords: Math.max(0, ...[...zh, ...fr].map((s) => longestOverlap(frenchWords(s), frenchWords(source.body)))),
    chineseCharacters: Math.max(0, ...zh.map((s) => longestOverlap(chineseCharacters(s), chineseCharacters(source.body)))) }))
  const french = Math.max(0, ...rows.map((row) => row.frenchWords)), chinese = Math.max(0, ...rows.map((row) => row.chineseCharacters))
  return { frenchWords: french, chineseCharacters: chinese, passed: french < 8 && chinese < 15, sources: rows }
}
