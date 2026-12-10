const normalize = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
export const judgementAnswer = (text) => ({ vrai: 'Vrai', v: 'Vrai', faux: 'Faux', f: 'Faux', 'on ne sait pas': 'On ne sait pas', nsp: 'On ne sait pas' }[normalize(text)] ?? null)

export function closedAnswer(text, type) {
  const value = text.trim().replace(/[.;]$/u, '').trim()
  if (type === 'judgement') return judgementAnswer(value)
  if (!/^[a-z](?:\s*[,;/&+]\s*[a-z])*$/iu.test(value)) return null
  const letters = [...new Set(value.toUpperCase().split(/\s*[,;/&+]\s*/u))].sort()
  return type === 'choice' && letters.length !== 1 ? null : letters.join(',')
}
const judgementPrefix = (text) => {
  const match = /^(Vrai|Faux|On\s+ne\s+sait\s+pas|NSP)(?=\s|[.:;,-]|$)/iu.exec(text.trim())
  return match ? judgementAnswer(match[1].replace(/\s+/gu, ' ')) : null
}
function answerItem(number, reference) {
  reference = reference.trim()
  const judgement = judgementPrefix(reference), answer = judgement ?? closedAnswer(reference.replace(/^\/\s*/u, ''), 'multi')
  return { number, reference, answer, type: judgement ? 'judgement' : answer ? answer.includes(',') ? 'multi' : 'choice' : 'open' }
}

// A grouped key must consist entirely of labels and identifier lists. Prose such
// as a correction containing a year is not a list of question identifiers.
export function groupedJudgements(text, parent = '') {
  const groups = [...text.matchAll(/(?:^|\s*[–—-]\s*)(Vrai|Faux|On\s+ne\s+sait\s+pas|NSP)\s*:\s*([a-z](?:\s*[,;]\s*[a-z])*|\d{1,2}(?:\s*[,;]\s*\d{1,2})*)\s*[.;]?(?=\s*[–—-]\s*(?:Vrai|Faux|On|NSP)|\s*$)/giu)]
  if (!groups.length || groups[0].index !== 0 || groups.at(-1).index + groups.at(-1)[0].length !== text.trimEnd().length) return null
  return groups.flatMap((group) => group[2].split(/\s*[,;]\s*/u).map((number) => ({ number: parent ? `${parent}.${number.toLowerCase()}` : number.toLowerCase(), reference: judgementAnswer(group[1].replace(/\s+/gu, ' ')), answer: judgementAnswer(group[1].replace(/\s+/gu, ' ')), type: 'judgement' })))
}

export function answerMarkers(text) {
  // Inline separators are explicit. A number inside a sentence is never a key.
  const pattern = /(^|\n|[ \t]*[–—;/-][ \t]*)(\d{1,2}|[a-z])[ \t]*([.)•,:])[ \t]*/giu
  const candidates = []
  for (const match of text.matchAll(pattern)) {
    const number = match[2].toLowerCase()
    if (/^0/u.test(number)) continue
    // Commas occur as OCR substitutions in compact numeric keys, never in prose.
    if (match[3] === ',' && (!/\d/u.test(number) || !/^[a-z](?:\s*[,;]\s*[a-z])*(?=\s*(?:[–—-]|$))/iu.test(text.slice(match.index + match[0].length)))) continue
    const start = match.index + match[1].length, bodyStart = match.index + match[0].length
    const child = /^(\d{1,2}|[a-z])[ \t]*[.):][ \t]*/iu.exec(text.slice(bodyStart))
    const nested = /^\d+$/u.test(number) && child && (/^\d+$/u.test(child[1]) ? Boolean(judgementPrefix(text.slice(bodyStart + child[0].length))) : child[1].toLowerCase() === 'a')
    candidates.push({ number, start, bodyStart: nested ? bodyStart + child[0].length : bodyStart, child: nested ? child[1].toLowerCase() : null })
  }
  const meaningful = candidates.filter((marker, index) => !/^[a-z]$/u.test(marker.number) || text.slice(marker.bodyStart, candidates[index + 1]?.start ?? text.length).replace(/[\s–—;/-]/gu, ''))
  return meaningful.map((marker, index) => {
    if (marker.child === 'a' && meaningful[index + 1]?.number !== 'b') {
      const original = /^(?:\d{1,2})\s*[.)•,:]\s*/u.exec(text.slice(marker.start))
      marker = { ...marker, child: null, bodyStart: marker.start + original[0].length }
    }
    return { ...marker, reference: text.slice(marker.bodyStart, meaningful[index + 1]?.start ?? text.length).replace(/[\s–—;/-]+$/u, '').trim() }
  })
}

export function parseAnswers(text) {
  text = text.trim()
  // Compact keys may omit the dot, but their whole value must be a letter list.
  // The source block remains intact in paired.json.
  text = text.replace(/(^|\n|[–—-]\s*)(\d{1,2})([a-z](?:\s*,\s*[a-z])*)(?=\s*(?:[–—-]|\n|$))/giu, '$1$2. $3')
  const grouped = groupedJudgements(text)
  if (grouped) return grouped
  const markers = answerMarkers(text)
  if (!markers.length) return text ? [{ ...answerItem('1', text), unnumbered: true }] : []
  const items = []
  let parent = null, childNumber = null
  const seen = new Set()
  for (const marker of markers) {
    const numeric = /^\d+$/u.test(marker.number)
    let number = marker.number
    if (marker.child) {
      parent = marker.number; childNumber = marker.child
      number = `${parent}.${childNumber}`
    } else if (parent && /^\d+$/u.test(childNumber) && numeric && Number(marker.number) === Number(childNumber) + 1 && judgementPrefix(marker.reference)) {
      childNumber = marker.number; number = `${parent}.${childNumber}`
    } else if (parent && /^[a-z]$/u.test(childNumber) && !numeric && marker.number.charCodeAt(0) === childNumber.charCodeAt(0) + 1) {
      childNumber = marker.number; number = `${parent}.${childNumber}`
    } else {
      parent = null; childNumber = null
    }
    const group = groupedJudgements(marker.reference, number)
    const rows = group ?? [answerItem(number, marker.reference)]
    for (const row of rows) {
      // Preserve conflicts for pairing and review instead of silently renumbering.
      if (seen.has(row.number)) row.uncertain = true
      seen.add(row.number); items.push(row)
    }
  }
  return items
}
