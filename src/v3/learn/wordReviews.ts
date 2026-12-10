import type { WordReview, WordReviewState } from '@/learn/wordReviews.mjs'
import { addDays } from '@/learn/wordReviews.mjs'
import type { BankItem, LearnRecords } from './types'
import { localDate } from './schedule'

/* 查两次进复习 in 语言聚焦: each queued word becomes a bank item that the session shows and
   grades like any other (answers.ts), and whose answers the usual intervals schedule.
   With the sentence the word was met in, the word is blanked out of it, with its meaning beside;
   without one, the meaning is the question and the word (its lemma) the answer. */

const ARTICLE = /^(?:(?:le|la|les|un|une|des)\s+|l’)/u

export function wordReviewItem(review: WordReview): BankItem {
  const meaning = [review.meaningZh, review.partOfSpeech].filter(Boolean).join(' · ') || '（还没有释义）'
  const base = { id: review.itemId, point: 'words', level: 'A1' as const, source: 'words', word: { wordId: review.wordId, availableOn: review.availableOn },
    explanationZh: `${review.lemma}：${review.meaningZh || '还没有释义'}。查过 ${review.lookups} 次。` }
  if (review.sentence) {
    return { ...base, type: 'cloze', prompt: `${review.sentence.before}___${review.sentence.after}`, answer: review.sentence.form, accept: [], hint: meaning }
  }
  // The lemma with or without its article: « la fenêtre » or « fenêtre ».
  const bare = review.lemma.replace(ARTICLE, '')
  return { ...base, type: 'form', prompt: review.lemma, answer: review.lemma, accept: bare && bare !== review.lemma ? [bare] : [], hint: meaning }
}

export const wordReviewItems = (records: Pick<LearnRecords, 'wordReviews'>): BankItem[] => (records.wordReviews ?? []).map(wordReviewItem)

/** The margin's words for a looked-up word, true to the queue: nothing until it is queued. */
export function wordReviewNote(status: WordReviewState, today: string) {
  if (status.lookups < 2) return undefined
  const times = `查过 ${status.lookups} 次`
  if (status.state === 'entered') return `${times} · 已进复习`
  if (status.state === 'later') return `${times} · ${dayName(status.availableOn, today)}进复习`
  return times
}

/** 明天, 后天, otherwise 11 月 30 日. */
export function dayName(day: string, today: string) {
  if (day === addDays(today, 1)) return '明天'
  if (day === addDays(today, 2)) return '后天'
  return `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`
}

/** The settlement's line: the words that joined review today, and those today's limit moved on. */
export function settlementLine(reviews: WordReview[] | undefined, today: string) {
  const list = reviews ?? []
  const entered = list.filter((review) => review.availableOn === today).length
  const later = list.filter((review) => review.availableOn > today && localDate(review.at) === today)
  const tomorrow = later.length > 0 && later.every((review) => review.availableOn === addDays(today, 1))
  const moved = later.length ? `${later.length} 个${tomorrow ? '明天进复习' : '排到之后几天'}` : ''
  if (!entered) return moved ? moved : '今天没有新词进复习'
  return `${entered} 个查过两次的词进了复习${moved ? ` · ${moved}` : ''}`
}
