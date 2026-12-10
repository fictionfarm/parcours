import type { WordReview } from '@/learn/wordReviews.mjs'
import { itemExcluded, practiceExclusions } from '@/learn/pruning.mjs'
import { itemStates, localDate } from './schedule'
import type { LearnRecords } from './types'
import { dayName } from './wordReviews'
import { writingReviewItems } from './writing'

/* 今日复利: what earlier study pays back today, read from the records and from nothing else.
   Four kinds, in this order: words looked up twice that joined review, corrections from the
   learner's own writing that are due, items answered wrong before and right at the first try
   today, and the reviews that are due. At most three are shown; the rest are counted. */

export type CompoundItem =
  | { kind: 'word'; id: string; review: WordReview; note: string }
  | { kind: 'correction'; id: string; original: string; corrected: string }
  | { kind: 'fixed'; id: 'fixed'; count: number; itemIds: string[] }
  | { kind: 'due'; id: 'due'; grammar: number; chunks: number }

export interface Compound { shown: CompoundItem[]; rest: number; total: number }

const dated = <T extends { at: string }>(list: T[] | undefined) => (list ?? []).filter((record) => Number.isFinite(Date.parse(record.at)))

/** Items whose first answer today was right, when the first answer before today was wrong. */
export function fixedToday(records: Pick<LearnRecords, 'attempts'>, today: string) { return fixedItemsToday(records, today).length }
/** The same items by id, in the order they were answered, so a page can say what they were about. */
export function fixedItemsToday(records: Pick<LearnRecords, 'attempts'>, today: string) {
  const before = new Map<string, boolean>(), fixed = new Set<string>()
  for (const attempt of dated(records.attempts).filter((entry) => entry.kind === 'first').sort((a, b) => a.at.localeCompare(b.at))) {
    const day = localDate(attempt.at)
    if (day < today) before.set(attempt.itemId, attempt.correct)
    else if (day === today && attempt.correct && before.get(attempt.itemId) === false) fixed.add(attempt.itemId)
  }
  return [...fixed]
}

/** Items the learner reported as wrong, or set aside in 取舍, are not offered again (planSession does the same). */
const setAside = (records: Pick<LearnRecords, 'flags' | 'pruning'>) => practiceExclusions((records.flags ?? []).map((flag) => flag.itemId), records.pruning)

/** Grammar and exercise items from `pool` whose review is due by `today`, from every answer ever given. */
export function dueGrammar(records: Pick<LearnRecords, 'attempts' | 'flags' | 'pruning'>, today: string, pool: { id: string }[]) {
  const states = itemStates(records.attempts), skip = setAside(records)
  return new Set(pool.filter((item) => !skip.has(item.id) && !itemExcluded(records.pruning, item.id) && (states.get(item.id)?.dueOn ?? '9999') <= today).map((item) => item.id)).size
}

export function compoundOf(records: LearnRecords, today: string, due: { grammar: number; chunks: number }, limit = 3): Compound {
  const words: CompoundItem[] = (records.wordReviews ?? [])
    .filter((review) => review.lookups >= 2 && (review.availableOn === today || review.availableOn > today && localDate(review.at) === today))
    .sort((a, b) => a.availableOn.localeCompare(b.availableOn) || b.at.localeCompare(a.at))
    .map((review) => ({ kind: 'word', id: review.itemId, review,
      note: `查过 ${review.lookups} 次 · ${review.availableOn === today ? '今天进复习' : `${dayName(review.availableOn, today)}进复习`}` }))
  const states = itemStates(records.attempts), skip = setAside(records)
  const corrections: CompoundItem[] = writingReviewItems(records.writing)
    .filter((item) => item.correction && !skip.has(item.id) && !itemExcluded(records.pruning, item.id) && (states.get(item.id)?.dueOn ?? item.correction.availableOn) <= today)
    .map((item) => ({ kind: 'correction', id: item.id, original: item.prompt.slice(item.correction!.start, item.correction!.end), corrected: item.answer }))
  const fixed = fixedItemsToday(records, today)
  const all: CompoundItem[] = [...words, ...corrections,
    ...(fixed.length > 0 ? [{ kind: 'fixed', id: 'fixed', count: fixed.length, itemIds: fixed } as const] : []),
    ...(due.grammar + due.chunks > 0 ? [{ kind: 'due', id: 'due', ...due } as const] : [])]
  return { shown: all.slice(0, limit), rest: Math.max(0, all.length - limit), total: all.length }
}

/** First answers right out of all first answers on the days from `from` to `to`, both included. */
function firstRate(records: Pick<LearnRecords, 'attempts'>, from: string, to: string) {
  const first = dated(records.attempts).filter((attempt) => attempt.kind === 'first').filter((attempt) => { const day = localDate(attempt.at); return day >= from && day <= to })
  return first.length ? { rate: first.filter((attempt) => attempt.correct).length / first.length, count: first.length } : undefined
}
const shift = (day: string, by: number) => { const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() + by); return localDate(date) }

export interface Evidence { id: 'words' | 'fixed' | 'rate' | 'reading'; title: string; text: string }

/** What the finished day leaves behind, each line countable from the records; a line with nothing to count is left out. */
export function evidenceOf(records: LearnRecords, today: string, wordsLine: string): Evidence[] {
  const list: Evidence[] = []
  if ((records.wordReviews ?? []).some((review) => review.availableOn === today || localDate(review.at) === today)) list.push({ id: 'words', title: '查词进复习', text: wordsLine })
  const fixed = fixedToday(records, today)
  if (fixed > 0) list.push({ id: 'fixed', title: '旧错题一次改对', text: `${fixed} 道以前答错的题，今天第一次就答对了` })
  const now = firstRate(records, shift(today, -13), today), then = firstRate(records, shift(today, -27), shift(today, -14))
  if (now && now.count >= 5) list.push({ id: 'rate', title: '首答正确率', text: `近 14 天 ${Math.round(now.rate * 100)}%（${now.count} 题）${then && then.count >= 5 ? ` · 再往前 14 天 ${Math.round(then.rate * 100)}%` : ''}` })
  const month = today.slice(0, 7), read = dated(records.reading).filter((entry) => localDate(entry.at).startsWith(month))
  const words = read.reduce((sum, entry) => sum + (entry.words || 0), 0), lookups = read.reduce((sum, entry) => sum + (entry.lookups || 0), 0)
  if (words > 0) list.push({ id: 'reading', title: '本月阅读', text: `${words} 词 · 每百词查 ${(lookups / words * 100).toFixed(1)} 次` })
  return list
}
