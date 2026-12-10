import { normalizedQuote } from './writingText.mjs'
import { listeningWords } from './listeningRules.mjs'

/** Only normalize typography; restore the exact original bytes and UTF-16 range. */
export function quoteRange(text, quote) {
  if (typeof quote !== 'string' || !quote.trim()) return undefined
  const original = normalizedQuote(text), needle = normalizedQuote(quote.trim()).value
  const index = original.value.indexOf(needle)
  if (index < 0) return undefined
  const start = original.spans[index][0], end = original.spans[index + needle.length - 1][1]
  return { start, end, text: text.slice(start, end) }
}
const segmenter = new Intl.Segmenter('fr', { granularity: 'sentence' })
const sentences = (text) => [...segmenter.segment(text)].map(({ index, segment }) => ({
  start: index + segment.length - segment.trimStart().length, end: index + segment.trimEnd().length,
}))
const TERMINAL = /[.!?…][»”"')\]]*$/u
export function completeSentence(text, quote) {
  const range = quoteRange(text, quote)
  if (!range || !TERMINAL.test(range.text)) return undefined
  return sentences(text).some((s) => s.start === range.start && s.end === range.end) ? range : undefined
}

/**
 * The transcript as numbered sentences (id from 1) with numbered words (index from 0), all with UTF-16 ranges in the
 * transcript. The drafting model picks sentences and words by these numbers and the server fills in the original text,
 * so a question can no longer misquote the transcript (12-04: discrimination without a blank, sentences not in the text).
 * `complete` is false for a segment without final punctuation (a heading, a cut line): not usable as a whole sentence.
 */
export function numberedSentences(transcript) {
  let id = 0
  return sentences(transcript).flatMap(({ start, end }) => {
    const text = transcript.slice(start, end)
    const words = listeningWords(text).map((m) => ({ text: m[0], from: start + m.index, to: start + m.index + m[0].length }))
    return words.length ? [{ id: ++id, from: start, to: end, text, words, complete: TERMINAL.test(text) }] : []
  })
}
export const sentenceById = (numbered, id) => Number.isInteger(id) && id >= 1 ? numbered[id - 1] : undefined
const folded = (text) => normalizedQuote(text.trim()).value.toLocaleLowerCase('fr')
export const sameWords = (a, b) => typeof a === 'string' && typeof b === 'string' && folded(a) !== '' && folded(a) === folded(b)
const LETTER = /[\p{L}\p{M}\p{N}]/u
/**
 * Every place where `needle` stands in `text` as whole words (case and apostrophe/space typography ignored), as ranges
 * relative to `text`. Used to find a drafted key or word again when its number was off.
 */
export function wholeWordRanges(text, needle) {
  if (typeof needle !== 'string' || !needle.trim()) return []
  const haystack = normalizedQuote(text), wanted = folded(needle)
  // Lower case keeps the length for French letters; anything else is searched as written.
  const lower = haystack.value.toLocaleLowerCase('fr').length === haystack.value.length ? haystack.value.toLocaleLowerCase('fr') : haystack.value
  const found = []
  for (let index = lower.indexOf(wanted); index >= 0; index = lower.indexOf(wanted, index + 1)) {
    const from = haystack.spans[index][0], to = haystack.spans[index + wanted.length - 1][1]
    if (!LETTER.test(text[from - 1] ?? '') && !LETTER.test(text[to] ?? '')) found.push({ from, to })
  }
  return found
}
export function cleanListeningPoints(raw, transcript, policy) {
  if (!policy?.points || !Array.isArray(raw)) return []
  const seen = new Set()
  return raw.flatMap((point) => {
    if (typeof point?.summaryZh !== 'string' || !point.summaryZh.trim() || point.summaryZh.length > 600
      || !Array.isArray(point.evidence) || point.evidence.length < 1 || point.evidence.length > 2) return []
    const ranges = point.evidence.map((quote) => completeSentence(transcript, quote))
    if (ranges.some((range) => !range || policy.allowEvidence && !policy.allowEvidence(range.start, range.end))) return []
    const key = ranges.map((r) => r.start).join(':')
    if (seen.has(key)) return []
    seen.add(key)
    return [{ id: `point-${seen.size}`, summaryZh: point.summaryZh.trim(), evidence: ranges.map((r) => r.text),
      positions: ranges.map(({ start, end }) => ({ start, end })) }]
  }).slice(0, policy.points)
}
/** `reject(reason)` is told why a drafted item did not pass (a fixed word, no text): see cleanListeningQuestions. */
export function cleanSentenceDictations(raw, transcript, policy, reject = () => {}) {
  if (!policy?.sentences || !Array.isArray(raw)) return []
  const seen = new Set(), numbered = numberedSentences(transcript), slots = Array.isArray(policy.sentenceSlots) ? new Set(policy.sentenceSlots) : undefined
  const drop = (reason) => { reject(reason); return [] }
  return raw.flatMap((q) => {
    if (!q || typeof q.cue !== 'string' || !q.cue.trim() || q.cue.length > 300 || typeof q.explanationZh !== 'string') return drop('shape')
    let range
    if (slots && q.slot !== undefined) {
      // Picked by slot number (1..N in policy.sentenceSlots); a number outside the list is notInSlots.
      const sentence = Number.isInteger(q.slot) && q.slot >= 1 ? sentenceById(numbered, policy.sentenceSlots[q.slot - 1]) : undefined
      if (!sentence) return drop('notInSlots')
      range = { start: sentence.from, end: sentence.to, text: sentence.text }
    } else if (q.sentenceId !== undefined) {
      // Picked by number: the server copies the sentence, the model never does.
      const sentence = sentenceById(numbered, q.sentenceId)
      if (!sentence) return drop('notFound')
      if (!sentence.complete) return drop('notWholeSentence')
      range = { start: sentence.from, end: sentence.to, text: sentence.text }
    } else {
      // Older drafts and saved groups quote the sentence.
      range = completeSentence(transcript, q.answer)
      if (!range) return drop(quoteRange(transcript, q.answer) ? 'notWholeSentence' : 'notFound')
    }
    // Only sentences offered as sentenceSlots (complete, checked, short enough); tooLong stays for drafts without slots.
    if (slots && !slots.has(numbered.find((s) => s.from === range.start)?.id)) return drop('notInSlots')
    if (listeningWords(range.text).length > policy.sentenceMaxWords) return drop('tooLong')
    if (seen.has(range.start)) return drop('duplicate')
    if (policy.allowEvidence && !policy.allowEvidence(range.start, range.end)) return drop('unreliableAudio')
    // The cue is a listening locator, never a visible copy of the answer.
    if (normalizedQuote(q.cue).value.includes(normalizedQuote(range.text).value)) return drop('cueLeak')
    seen.add(range.start)
    return [{ kind: 'sentence', answer: range.text, evidence: range.text, cue: q.cue.trim(), explanationZh: q.explanationZh.trim(),
      position: { start: range.start, end: range.end } }]
  }).sort((a, b) => a.position.start - b.position.start).slice(0, policy.sentenceCandidates)
}

/** Where the key goes back: the numbered words when they spell the key, else the key's only whole-word place. */
function numberedKey(sentence, q, key) {
  const count = q.wordCount === undefined ? 1 : q.wordCount
  if (Number.isInteger(q.wordIndex) && Number.isInteger(count) && count >= 1) {
    const first = sentence.words[q.wordIndex], last = sentence.words[q.wordIndex + count - 1]
    if (first && last && sameWords(transcriptSlice(sentence, first.from, last.to), key)) return { from: first.from - sentence.from, to: last.to - sentence.from }
  }
  const places = wholeWordRanges(sentence.text, key)
  return places.length === 1 ? places[0] : undefined
}
const transcriptSlice = (sentence, from, to) => sentence.text.slice(from - sentence.from, to - sentence.from)

/** `reject(reason)` is told why a drafted item did not pass (a fixed word, no text): see cleanListeningQuestions. */
export function cleanDiscrimination(raw, transcript, policy, reject = () => {}) {
  if (!policy?.discrimination || !Array.isArray(raw)) return []
  const seen = new Set(), numbered = numberedSentences(transcript)
  const drop = (reason) => { reject(reason); return [] }
  return raw.flatMap((q) => {
    const byNumber = q?.sentenceId !== undefined
    if (!q || (!byNumber && typeof q.sentence !== 'string')
      || typeof q.explanationZh !== 'string' || !q.explanationZh.trim()
      || !Array.isArray(q.options) || q.options.length !== 3 || q.options.some((o) => typeof o !== 'string' || !o.trim())
      || !Number.isInteger(q.answer) || q.answer < 0 || q.answer > 2) return drop('shape')
    if (q.options.some((o) => listeningWords(o).length > 5)) return drop('optionTooLong')
    if (new Set(q.options.map((o) => normalizedQuote(o.trim()).value.toLocaleLowerCase('fr'))).size !== 3) return drop('sameOptions')
    const options = q.options.map((o) => o.trim())
    let range, from, to
    if (byNumber) {
      const sentence = sentenceById(numbered, q.sentenceId)
      if (!sentence) return drop('notFound')
      if (!sentence.complete) return drop('notWholeSentence')
      const key = numberedKey(sentence, q, options[q.answer])
      if (!key) return drop('keyNotInSentence')
      range = { start: sentence.from, end: sentence.to, text: sentence.text }
      ;({ from, to } = key)
    } else {
      let sentence = q.sentence
      // A quoted sentence without its blank (12-04: a whole batch of 8): blank the key when it stands there exactly once.
      if (sentence.split('___').length === 1) {
        const places = wholeWordRanges(sentence, options[q.answer])
        if (places.length !== 1) return drop('shape')
        sentence = `${sentence.slice(0, places[0].from)}___${sentence.slice(places[0].to)}`
      }
      if (sentence.split('___').length !== 2) return drop('shape')
      const restored = sentence.replace('___', options[q.answer])
      // The sentence with the key put back must be one whole transcript sentence (not part of one, not two).
      range = completeSentence(transcript, restored)
      if (!range) return drop(quoteRange(transcript, restored) ? 'notWholeSentence' : 'keyNotInSentence')
      // Saved groups and older drafts carry the restored sentence as evidence; when present it must match.
      const evidence = q.evidence === undefined ? range : quoteRange(transcript, q.evidence)
      if (!evidence || evidence.start !== range.start || evidence.end !== range.end) return drop('evidenceMismatch')
      const prefix = normalizedQuote(sentence.split('___')[0]).value.length
      const mapping = normalizedQuote(range.text)
      from = mapping.spans[prefix]?.[0]; to = mapping.spans[prefix + normalizedQuote(options[q.answer]).value.length - 1]?.[1]
      if (from === undefined || to === undefined) return drop('keyNotInSentence')
    }
    if (seen.has(range.start)) return drop('duplicate')
    if (policy.allowEvidence && !policy.allowEvidence(range.start, range.end)) return drop('unreliableAudio')
    if (LETTER.test(range.text[from - 1] ?? '') || LETTER.test(range.text[to] ?? '')) return drop('partOfWord')
    options[q.answer] = range.text.slice(from, to)
    seen.add(range.start)
    return [{ kind: 'discrimination', sentence: `${range.text.slice(0, from)}___${range.text.slice(to)}`, options, answer: q.answer,
      evidence: range.text, explanationZh: q.explanationZh.trim(), position: { start: range.start, end: range.end } }]
  }).sort((a, b) => a.position.start - b.position.start).slice(0, policy.discriminationCandidates)
}
