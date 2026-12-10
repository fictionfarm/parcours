// 查两次进复习 (product-v7-design.md, section 5.1): a word looked up a second time while
// reading or listening joins the spaced review of 语言聚焦. The queue is an append-only record
// of when each word joined (word-reviews.jsonl in the learn folder); its answers are ordinary
// attempts on the item `w-<word id>`, scheduled by the same intervals as every bank item
// (schedule.mjs). Shared by the server, the app and the demo, with no file access here.
import { sourceKey } from './sourceRef.mjs'
import { normalizeLemma } from './words.mjs'

export const WORD_REVIEW_DAILY_NEW = 10
const ITEM_ID = /^[a-z0-9][a-z0-9-]{1,40}$/u
const DAY = /^\d{4}-\d{2}-\d{2}$/u

export const wordReviewId = (wordId) => `w-${wordId}`
/** Only ids the attempt store accepts can be reviewed; other words are left out, never renamed. */
export const reviewableWordId = (wordId) => typeof wordId === 'string' && ITEM_ID.test(wordReviewId(wordId))

/** Lookups made while reading or listening: dictionary imports (法语助手) are not lookups here. */
export const wordLookups = (word) => (word.forms ?? []).filter((form) => form.source !== 'frhelper' && Number.isFinite(Date.parse(form.at)))
  .sort((a, b) => a.at.localeCompare(b.at))

const localDay = (at) => {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const placeOf = (entry) => {
  try { if (entry.sourceRef) return sourceKey(entry.sourceRef) } catch { /* An unreadable reference falls back to its label. */ }
  return String(entry.source ?? '')
}

/**
 * Every lookup of a word, oldest first: the encounters saved on the word (each one counts, as before)
 * and the lookup events of lookups.jsonl for its lemma. An event counts once per place (出处) and
 * local day: looking the same word up again in the same paragraph on the same day (a double click,
 * a second look) is still one lookup; another place, or another day, is a second one.
 */
export function lookupHistory(word, events = []) {
  const forms = wordLookups(word)
  const seen = new Set(forms.map((form) => `${placeOf(form)}\u0000${localDay(form.at)}`))
  const extra = []
  for (const event of [...events].filter((event) => normalizeLemma(event.lemma) === word.lemma && Number.isFinite(Date.parse(event.at))).sort((a, b) => a.at.localeCompare(b.at))) {
    const key = `${placeOf(event)}\u0000${localDay(event.at)}`
    if (seen.has(key)) continue
    seen.add(key); extra.push(event)
  }
  return [...forms, ...extra].sort((a, b) => a.at.localeCompare(b.at))
}

export function addDays(day, days) {
  const [year, month, date] = day.split('-').map(Number)
  const next = new Date(year, month - 1, date + days)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
}

export function validWordReviewEntry(entry) {
  return Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry) && reviewableWordId(entry.wordId)
    && typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at)) && typeof entry.availableOn === 'string' && DAY.test(entry.availableOn)
}

/**
 * The words that join the queue now. Every word looked up at least twice and not yet queued,
 * in the order of its second lookup, gets the first day from `today` on that still has room
 * under the daily limit; the rest wait for the following days. Old profiles go through the
 * same rule, so a backlog enters a few a day instead of all at once. Nothing already queued moves.
 */
export function planWordReviews(words, entries, today, { at = new Date().toISOString(), limit = WORD_REVIEW_DAILY_NEW, lookups = [] } = {}) {
  const living = new Set(words.map((word) => word.id))
  const queued = new Set(entries.map((entry) => entry.wordId))
  const taken = new Map()
  for (const entry of entries) if (living.has(entry.wordId)) taken.set(entry.availableOn, (taken.get(entry.availableOn) ?? 0) + 1)
  const history = new Map(words.map((word) => [word.id, lookupHistory(word, lookups)]))
  const waiting = words.filter((word) => !queued.has(word.id) && reviewableWordId(word.id) && history.get(word.id).length >= 2)
    .sort((a, b) => history.get(a.id)[1].at.localeCompare(history.get(b.id)[1].at) || a.lemma.localeCompare(b.lemma))
  const added = []
  let day = today
  for (const word of waiting) {
    while ((taken.get(day) ?? 0) >= limit) day = addDays(day, 1)
    taken.set(day, (taken.get(day) ?? 0) + 1)
    added.push({ at, wordId: word.id, availableOn: day })
  }
  return added
}

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
/** The sentence a word was met in, with the word as it appeared there: the latest lookup whose sentence holds it. */
export function wordReviewSentence(word) {
  for (const form of [...wordLookups(word)].reverse()) {
    const context = form.context?.trim()
    if (!context || !form.form.trim()) continue
    const match = new RegExp(`(?<![\\p{L}\\p{M}])${escape(form.form.trim().normalize('NFC'))}(?![\\p{L}\\p{M}])`, 'iu').exec(context.normalize('NFC'))
    if (match) return { form: match[0], before: context.normalize('NFC').slice(0, match.index), after: context.normalize('NFC').slice(match.index + match[0].length) }
  }
  return undefined
}

/** A queue entry with what the review question needs from its word; undefined once the word is deleted. */
export function wordReviewView(entry, word, lookups = []) {
  if (!word) return undefined
  const sentence = wordReviewSentence(word)
  return { ...entry, itemId: wordReviewId(entry.wordId), lemma: word.lemma, meaningZh: word.meaningZh, partOfSpeech: word.partOfSpeech,
    lookups: lookupHistory(word, lookups).length, ...(sentence ? { sentence } : {}) }
}

/** What a page may say about a word: nothing for one lookup, otherwise when it joins (or joined) review. */
export function wordReviewStatus(word, reviews, today, events = []) {
  const lookups = lookupHistory(word, events).length
  const entry = reviews?.find((review) => review.wordId === word.id)
  if (!entry) return { lookups, state: lookups >= 2 ? 'pending' : 'none' }
  return { lookups, state: entry.availableOn <= today ? 'entered' : 'later', availableOn: entry.availableOn }
}

/** One line of lookups.jsonl: a word looked up (翻译) while reading or listening, saved or not. */
export function validLookupEvent(event) {
  const text = (value, max, required = false) => typeof value === 'string' && value.length <= max && (!required || value.trim().length > 0)
  return Boolean(event) && typeof event === 'object' && !Array.isArray(event) && text(event.lemma, 200, true) && text(event.form, 800, true)
    && text(event.context ?? '', 1800) && text(event.source ?? '', 300) && typeof event.at === 'string' && Number.isFinite(Date.parse(event.at))
}
