import { expect, it } from 'vitest'
import type { WordReview } from '@/learn/wordReviews.mjs'
import { emptyRecords, fixtureBooks } from '@/learn/mainlineFixture'
import { mainlinePosition } from '@/learn/mainline.mjs'
import { grade } from './answers'
import { candidatesFor, taskDescription } from './mainline'
import { itemStates } from './schedule'
import type { Attempt } from './types'
import { dayName, settlementLine, wordReviewItem, wordReviewNote } from './wordReviews'

// 查两次进复习 in the app: questions, scheduling and the words on 今天 and in the margins. Authored data only.
const TODAY = '2026-11-27'
const review = (n: number, availableOn = TODAY, at = `${TODAY}T08:00:00`, sentence = true): WordReview => ({ at, wordId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  itemId: `w-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, availableOn, lemma: 'la fenêtre', meaningZh: '窗户', partOfSpeech: '名词', lookups: 2,
  ...(sentence ? { sentence: { before: 'Elle ouvre la ', form: 'fenêtre', after: '.' } } : {}) })

it('asks the word as a blank in its sentence, graded like other answers (case ignored, accents a near miss)', () => {
  const item = wordReviewItem(review(1))
  expect(item).toMatchObject({ type: 'cloze', prompt: 'Elle ouvre la ___.', answer: 'fenêtre', hint: '窗户 · 名词' })
  expect(grade(item, 'Fenêtre')).toEqual({ correct: true })
  expect(grade(item, 'fenetre')).toEqual({ correct: false, nearMiss: 'accents' })
})

it('without a sentence asks from the meaning, with or without the article', () => {
  const item = wordReviewItem(review(1, TODAY, `${TODAY}T08:00:00`, false))
  expect(item).toMatchObject({ type: 'form', hint: '窗户 · 名词' })
  expect(grade(item, 'la fenêtre').correct).toBe(true)
  expect(grade(item, 'fenêtre').correct).toBe(true)
  expect(grade(item, 'porte').correct).toBe(false)
})

it('a right answer moves the word to the usual next interval; a wrong one keeps it due', () => {
  const id = review(1).itemId
  const answer = (correct: boolean, at: string): Attempt => ({ at, itemId: id, answer: 'x', correct, ms: 100, kind: 'first', sessionId: at })
  expect(itemStates([answer(true, `${TODAY}T09:00:00`)]).get(id)?.dueOn).toBe('2026-11-28')
  expect(itemStates([answer(true, `${TODAY}T09:00:00`), answer(true, '2026-11-28T09:00:00')]).get(id)?.dueOn).toBe('2026-12-01')
  expect(itemStates([answer(false, `${TODAY}T09:00:00`)]).get(id)?.dueOn).toBe(TODAY)
})

it('a queued word is due in 语言聚焦 from its day, not before, and the task says so', () => {
  const books = fixtureBooks(), records = emptyRecords(), current = mainlinePosition(books, records).current!
  records.wordReviews = [review(1), review(2, '2026-11-28')]
  const candidates = candidatesFor(current, records, TODAY)
  expect(candidates.reviewIds).toContain(review(1).itemId)
  expect(candidates.reviewIds).not.toContain(review(2).itemId)
  expect(taskDescription({ kind: 'grammar', line: 'focus', activityId: 'a', sourceRef: current.sourceRef, pages: [], media: [], reviewIds: candidates.reviewIds!, itemIds: [] }))
    .toContain('查过的词 1 个')
})

it('the margin says what the queue says', () => {
  expect(wordReviewNote({ lookups: 1, state: 'none' }, TODAY)).toBeUndefined()
  expect(wordReviewNote({ lookups: 2, state: 'pending' }, TODAY)).toBe('查过 2 次')
  expect(wordReviewNote({ lookups: 2, state: 'entered', availableOn: TODAY }, TODAY)).toBe('查过 2 次 · 已进复习')
  expect(wordReviewNote({ lookups: 3, state: 'later', availableOn: '2026-11-28' }, TODAY)).toBe('查过 3 次 · 明天进复习')
  expect(dayName('2026-12-03', TODAY)).toBe('12 月 3 日')
})

it('the settlement counts the queue: words due for the first time today and those moved on', () => {
  expect(settlementLine([], TODAY)).toBe('今天没有新词进复习')
  expect(settlementLine([review(1), review(2)], TODAY)).toBe('2 个查过两次的词进了复习')
  expect(settlementLine([review(1), review(2, '2026-11-28')], TODAY)).toBe('1 个查过两次的词进了复习 · 1 个明天进复习')
  expect(settlementLine([review(1), review(2, '2026-11-28'), review(3, '2026-11-29')], TODAY)).toBe('1 个查过两次的词进了复习 · 2 个排到之后几天')
  // Queued earlier and due later is not today's news.
  expect(settlementLine([review(2, '2026-11-28', '2026-11-20T08:00:00')], TODAY)).toBe('今天没有新词进复习')
})
