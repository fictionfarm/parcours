import { withoutAccents } from './lexicon.mjs'
export function words(text) {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length, normalized: match[0].normalize('NFC').toLocaleLowerCase('fr').replace(/’/gu, "'") }))
}

/** Levenshtein alignment retains OCR character offsets, including unconfirmed words. */
export function alignWords(ocr, asr, { lexicon } = {}) {
  const a = words(ocr), b = words(asr), cols = b.length + 1
  const accentMatch = (a, b) => a.normalized !== b.normalized && withoutAccents(a.normalized) === withoutAccents(b.normalized) && lexicon?.has(b.normalized) && !lexicon.has(a.normalized)
  const equalWord = (a, b) => a.normalized === b.normalized || accentMatch(a, b)
  const corrections = []
  const costs = Array.from({ length: a.length + 1 }, () => new Uint32Array(cols))
  for (let i = 0; i <= a.length; i++) costs[i][0] = i
  for (let j = 0; j <= b.length; j++) costs[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) costs[i][j] = Math.min(costs[i - 1][j] + 1, costs[i][j - 1] + 1, costs[i - 1][j - 1] + (equalWord(a[i - 1], b[j - 1]) ? 0 : 1))
  const tokens = a.map(({ text, start, end }) => ({ text, start, end, accuracy: 'ocr' })), differences = []
  let i = a.length, j = b.length, matches = 0
  while (i || j) {
    const equal = i && j && equalWord(a[i - 1], b[j - 1])
    if (i && j && costs[i][j] === costs[i - 1][j - 1] + (equal ? 0 : 1)) {
      if (equal) {
        tokens[i - 1].accuracy = 'ocr-verified'; matches++
        if (accentMatch(a[i - 1], b[j - 1])) {
          corrections.push({ token: i - 1, before: a[i - 1].text, after: b[j - 1].text, originalStart: a[i - 1].start, originalEnd: a[i - 1].end, source: 'asr-accent-lexique' })
          tokens[i - 1].text = b[j - 1].text
        }
      }
      else differences.push({ type: 'substitution', token: i - 1, ocr: a[i - 1].text, asr: b[j - 1].text })
      i--; j--
    } else if (i && costs[i][j] === costs[i - 1][j] + 1) { differences.push({ type: 'missing-in-asr', token: i - 1, ocr: a[i - 1].text }); i-- }
    else { differences.push({ type: 'extra-in-asr', beforeToken: i, asr: b[j - 1].text }); j-- }
  }
  const agreement = matches / Math.max(a.length, b.length, 1)
  let text = '', cursor = 0
  for (let k = 0; k < tokens.length; k++) {
    text += ocr.slice(cursor, a[k].start)
    tokens[k].start = text.length; text += tokens[k].text; tokens[k].end = text.length
    cursor = a[k].end
  }
  text += ocr.slice(cursor)
  const verifiedRatio = matches / Math.max(a.length, 1)
  return { text, ...(corrections.length ? { originalText: ocr } : {}), corrections: corrections.reverse(), tokens, agreement, verifiedRatio, matches, ocrWords: a.length, asrWords: b.length, differences: differences.reverse(), accuracy: a.length > 0 && verifiedRatio >= 0.95 ? 'ocr-verified' : 'ocr' }
}

function dice(a, b) {
  const counts = new Map()
  for (const v of a) counts.set(v, (counts.get(v) ?? 0) + 1)
  let common = 0
  for (const v of b) if (counts.get(v)) { common++; counts.set(v, counts.get(v) - 1) }
  return 2 * common / Math.max(a.length + b.length, 1)
}

export function similarity(first, second) {
  const a = comparisonWords(first), b = comparisonWords(second)
  const bigrams = (tokens) => tokens.slice(1).map((t, i) => `${tokens[i]} ${t}`)
  return a.length < 3 || b.length < 3 ? dice(a, b) : 0.4 * dice(a, b) + 0.6 * dice(bigrams(a), bigrams(b))
}

const smallNumbers = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize']
function frenchNumber(n) {
  if (n < 17) return smallNumbers[n]
  if (n < 20) return `dix ${smallNumbers[n - 10]}`
  if (n === 100) return 'cent'
  if (n >= 80) return n === 80 ? 'quatre vingts' : `quatre vingt ${frenchNumber(n - 80)}`
  if (n >= 70) return `soixante ${n === 71 ? 'et ' : ''}${frenchNumber(n - 60)}`
  const tens = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'][Math.floor(n / 10)], units = n % 10
  return units ? `${tens} ${units === 1 ? 'et ' : ''}${smallNumbers[units]}` : tens
}
const numberPhrases = new Map(Array.from({ length: 101 }, (_, n) => [frenchNumber(n), String(n)]))
numberPhrases.set('zero', '0'); numberPhrases.set('quatre vingt', '80')

/** Comparison only: preserve the printed spelling, OCR offsets and per-word
 * verification. Longest match handles both traditional and hyphenated forms. */
export function comparisonWords(text) {
  text = text.replace(/\b(\d{1,3})\s*h\b/giu, '$1 heures')
  const tokens = words(text), result = []
  for (let i = 0; i < tokens.length; i++) {
    let end = i + 1, value = tokens[i].normalized
    for (let size = Math.min(5, tokens.length - i); size >= 1; size--) {
      const run = tokens.slice(i, i + size)
      if (run.slice(1).some((t, k) => !/^[\s‐‑-]*$/u.test(text.slice(run[k].end, t.start)))) continue
      const number = numberPhrases.get(run.map((t) => t.normalized).join(' '))
      if (number !== undefined) { value = number; end = i + size; break }
    }
    if (/^(?:h|heure|heures)$/u.test(value) && /^\d+$/u.test(result.at(-1) ?? '')) value = 'heures'
    result.push(value); i = end - 1
  }
  return result
}

/** Spoken track announcements are metadata, not dialogue. Keep the original
 * ASR alongside this comparison view; never trim at a phrase inside the body. */
export function audioComparison(text) {
  const start = /^(?:unité|bienvenue|situation|atelier|bilan|phon[eé]tique|fon[eé]tique|[ée]preuve|lab|la blangue|activit[eé]|exercice)(?=$|[\s.,:!?])/iu
  if (start.test(text.trim())) {
    const activity = /\b(?:activit[eé]|exercice)\s*\d+(?:\s*[a-c](?=[\s.,]|$))?(?:\s*,?\s*page\s*\d+)?[\s.,:]*/iu.exec(text)
    if (activity && activity.index < 250) return { text: text.slice(activity.index + activity[0].length), removed: text.slice(0, activity.index + activity[0].length) }
  }
  const title = /^\s*jouons avec les sons[\s!.:]*/iu.exec(text)
  return title ? { text: text.slice(title[0].length), removed: title[0] } : { text, removed: '' }
}

/** Monotonic sequence alignment allows insertions; does not impose an offset. */
export function pairA1(transcripts, audios, { minimum = 0.62, margin = 0.04 } = {}) {
  const old = [...transcripts].sort((a, b) => a.piste - b.piste), newer = [...audios].sort((a, b) => a.piste - b.piste)
  const scores = old.map((o) => newer.map((n) => similarity(o.comparisonText ?? o.text, n.comparisonText ?? n.text)))
  const dp = Array.from({ length: old.length + 1 }, () => new Float64Array(newer.length + 1))
  const direction = Array.from({ length: old.length + 1 }, () => new Uint8Array(newer.length + 1))
  for (let i = 1; i <= old.length; i++) for (let j = 1; j <= newer.length; j++) {
    const match = scores[i - 1][j - 1] >= minimum ? dp[i - 1][j - 1] + scores[i - 1][j - 1] : -Infinity
    const skipOld = dp[i - 1][j], skipNew = dp[i][j - 1]
    dp[i][j] = Math.max(match, skipOld, skipNew)
    direction[i][j] = match >= skipOld && match >= skipNew ? 1 : skipOld >= skipNew ? 2 : 3
  }
  let i = old.length, j = newer.length
  const matches = [], issues = []
  while (i && j) {
    if (direction[i][j] === 1) {
      const score = scores[i - 1][j - 1]
      const alternative = Math.max(0, ...scores.map((row, k) => k === i - 1 ? 0 : row[j - 1]))
      const item = { oldPiste: old[i - 1].piste, newPiste: newer[j - 1].piste, offset: newer[j - 1].piste - old[i - 1].piste, similarity: score, rawSimilarity: similarity(old[i - 1].text, newer[j - 1].text), margin: score - alternative }
      if (score - alternative >= margin) matches.push(item)
      else issues.push({ type: 'ambiguous-pair', ...item })
      i--; j--
    } else if (direction[i][j] === 2) i--
    else j--
  }
  matches.sort((a, b) => a.oldPiste - b.oldPiste)
  const offsets = new Map()
  for (const m of matches) offsets.set(m.offset, (offsets.get(m.offset) ?? 0) + 1)
  const dominantOffset = [...offsets].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null
  for (const match of matches) if (match.offset !== dominantOffset) issues.push({ type: 'offset-anomaly', ...match })
  const unmatchedOld = old.filter((o) => !matches.some((m) => m.oldPiste === o.piste)).map((o) => o.piste)
  const unmatchedNew = newer.filter((n) => !matches.some((m) => m.newPiste === n.piste)).map((n) => n.piste)
  return { matches, dominantOffset, offsets: Object.fromEntries(offsets), unmatchedOld, unmatchedNew, issues }
}

/** Numbering is the default; only a clearly stronger, substantial alternative
 * rejects it. Short exercises and repeated prompts cannot identify a track. */
export function pairScans(transcripts, audios, { differentEdition = false } = {}) {
  const seed = differentEdition ? pairA1(transcripts, audios.filter((a) => !a.truncated)) : null
  const offset = seed?.dominantOffset ?? 0, matches = [], issues = []
  for (const transcript of transcripts) {
    const assumedPiste = transcript.piste + offset, reference = audios.find((a) => a.piste === assumedPiste)
    if (!reference) { issues.push({ type: 'pair-audio-missing', oldPiste: transcript.piste, assumedPiste }); continue }
    const printedWords = words(transcript.text).length
    const ranked = audios.filter((a) => !a.truncated).map((a) => ({ piste: a.piste, score: similarity(transcript.text, a.comparisonText ?? a.text) })).sort((a, b) => b.score - a.score || a.piste - b.piste)
    const best = ranked[0], runnerUp = ranked[1], gap = (best?.score ?? 0) - (runnerUp?.score ?? 0)
    const body = reference.comparisonText ?? reference.text
    const usable = !reference.truncated && words(body).length > 0
    const assumedScore = similarity(transcript.text, body), informative = usable && assumedScore > 0
    if (usable && printedWords >= 20 && best?.piste !== assumedPiste && best?.score >= 0.6 && best.score - assumedScore >= 0.3) {
      issues.push({ type: 'best-candidate-not-assumed', oldPiste: transcript.piste, assumedPiste, assumedScore, best, runnerUp, margin: best.score - assumedScore }); continue
    }
    matches.push({ oldPiste: transcript.piste, newPiste: assumedPiste, offset, similarity: assumedScore, margin: gap, confirmed: informative, evidence: informative ? 'number-and-content' : 'number-only-asr-uninformative' })
  }
  return { matches, dominantOffset: offset, offsets: matches.length ? { [offset]: matches.length } : {}, unmatchedOld: transcripts.filter((t) => !matches.some((m) => m.oldPiste === t.piste)).map((t) => t.piste), unmatchedNew: audios.filter((a) => !matches.some((m) => m.newPiste === a.piste)).map((a) => a.piste), issues }
}
