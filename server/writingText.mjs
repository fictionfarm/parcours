/** Same apostrophe/whitespace matching as paragraph explanations, preserving UTF-16 offsets. */
export function normalizedQuote(text) {
  let value = ''
  const spans = []
  for (const match of text.matchAll(/\s+|[^\s]/gu)) {
    const raw = match[0]
    const character = /^\s/u.test(raw) ? ' ' : /['ʼ]/u.test(raw) ? '’' : raw
    value += character
    for (let index = 0; index < character.length; index++) spans.push([match.index, match.index + raw.length])
  }
  return { value, spans }
}
export const normalizeWriting = (text) => normalizedQuote(text).value.trim()

/** Repeated excerpts are assigned successive occurrences, never the same occurrence twice. */
export function correctionRanges(text, corrections) {
  const original = normalizedQuote(text)
  const next = new Map()
  return corrections.flatMap((correction, index) => {
    const quote = normalizeWriting(correction.original)
    if (!quote) return []
    const start = original.value.indexOf(quote, next.get(quote) ?? 0)
    if (start < 0) return []
    next.set(quote, start + quote.length)
    return [{ index, start: original.spans[start][0], end: original.spans[start + quote.length - 1][1] }]
  })
}

export const CORRECTION_TYPES = ['grammaire', 'conjugaison', 'accord', 'orthographe', 'vocabulaire', 'registre']
export function validStructure(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && ['problematique', 'exemples', 'conclusion'].every((key) => typeof value[key] === 'boolean')
    && Number.isInteger(value.arguments) && value.arguments >= 0
    && Array.isArray(value.connecteurs) && value.connecteurs.every((word) => typeof word === 'string')
    && typeof value.adviceZh === 'string'
}
