// A chunk (« et », « D’abord, ») is a word, so it needs a space on each side that is not
// already a boundary. Accent letters do not go through here: they join the word being typed.
const OPENS_BEFORE = /[\s([{«“‘"'’-]/u
const CLOSES_AFTER = /[\s.,;:!?)\]}»”…"'’-]/u

export function insertChunk(text: string, start: number, end: number, chunk: string) {
  const before = text.slice(0, start), after = text.slice(end)
  const prev = before.slice(-1), next = after.charAt(0)
  const lead = prev && !OPENS_BEFORE.test(prev) ? ' ' : ''
  // A chunk ending in a comma always wants a space before the next word, even at the end of the text.
  const trail = next ? (CLOSES_AFTER.test(next) ? '' : ' ') : (/,$/u.test(chunk) ? ' ' : '')
  const inserted = lead + chunk + trail
  return { text: before + inserted + after, caret: start + inserted.length }
}
