import { expect, it } from 'vitest'
import { planWordReviews, WORD_REVIEW_DAILY_NEW, wordReviewSentence, wordReviewStatus, wordReviewView } from './wordReviews.mjs'
import type { WordRecord } from './words.mjs'

// 查两次进复习: the queue rule. Every word and sentence here is authored for the test.
const TODAY = '2026-11-27'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function word(n: number, lookups: string[], extra: Partial<WordRecord> = {}): WordRecord {
  return { id: uuid(n), kind: 'word', lemma: `mot${n}`, partOfSpeech: '名词', gender: '', meaningZh: `词 ${n}`, ipa: '', starred: false, createdAt: lookups[0] ?? TODAY, updatedAt: TODAY,
    forms: lookups.map((at, index) => ({ form: `mot${n}`, context: `Voici le mot${n} numéro ${index}.`, source: '读书', at })), ...extra }
}

it('one lookup does not queue a word; the second does, from today', () => {
  expect(planWordReviews([word(1, ['2026-11-27T08:00:00Z'])], [], TODAY)).toEqual([])
  const added = planWordReviews([word(1, ['2026-11-26T08:00:00Z', '2026-11-27T08:00:00Z'])], [], TODAY, { at: '2026-11-27T09:00:00Z' })
  expect(added).toEqual([{ at: '2026-11-27T09:00:00Z', wordId: uuid(1), availableOn: TODAY }])
})

it('dictionary imports are not lookups', () => {
  const imported = word(1, ['2026-11-20T08:00:00Z', '2026-11-27T08:00:00Z'])
  imported.forms[0].source = 'frhelper'
  expect(planWordReviews([imported], [], TODAY)).toEqual([])
})

it('at most ten new words a day: the rest wait for the following days, in the order of their second lookup', () => {
  expect(WORD_REVIEW_DAILY_NEW).toBe(10)
  const words = Array.from({ length: 13 }, (_, n) => word(n, ['2026-11-20T08:00:00Z', `2026-11-27T08:${String(59 - n).padStart(2, '0')}:00Z`]))
  const added = planWordReviews(words, [], TODAY)
  expect(added.filter((entry) => entry.availableOn === TODAY)).toHaveLength(10)
  expect(added.filter((entry) => entry.availableOn === '2026-11-28').map((entry) => entry.wordId)).toEqual([uuid(2), uuid(1), uuid(0)])
  // Already queued words do not move; a later lookup joins after them.
  const next = planWordReviews([...words, word(20, ['2026-11-27T10:00:00Z', '2026-11-27T11:00:00Z'])], added, TODAY)
  expect(next).toEqual([expect.objectContaining({ wordId: uuid(20), availableOn: '2026-11-28' })])
})

it('an old profile’s backlog enters from today, ten a day, without being rewritten', () => {
  const backlog = Array.from({ length: 35 }, (_, n) => word(n, ['2026-09-01T08:00:00Z', `2026-09-${String(2 + (n % 25)).padStart(2, '0')}T08:00:00Z`]))
  const before = structuredClone(backlog)
  const added = planWordReviews(backlog, [], TODAY)
  const days = new Map<string, number>()
  for (const entry of added) days.set(entry.availableOn, (days.get(entry.availableOn) ?? 0) + 1)
  expect([...days]).toEqual([['2026-11-27', 10], ['2026-11-28', 10], ['2026-11-29', 10], ['2026-11-30', 5]])
  expect(backlog).toEqual(before)
  expect(planWordReviews(backlog, added, TODAY)).toEqual([])
})

it('a deleted word gives its day back', () => {
  const entries = Array.from({ length: 10 }, (_, n) => ({ at: '2026-11-27T08:00:00Z', wordId: uuid(n), availableOn: TODAY }))
  const remaining = [word(1, ['2026-11-26T08:00:00Z', '2026-11-27T08:00:00Z']), word(50, ['2026-11-26T08:00:00Z', '2026-11-27T09:00:00Z'])]
  expect(planWordReviews(remaining, entries, TODAY)).toEqual([expect.objectContaining({ wordId: uuid(50), availableOn: TODAY })])
})

it('finds the word in the sentence it was met in, as it was written there', () => {
  const met = word(1, ['2026-11-26T08:00:00Z', '2026-11-27T08:00:00Z'])
  met.forms[1] = { form: 'fenêtre', context: 'Par la Fenêtre, on voit le jardin.', source: '读书', at: '2026-11-27T08:00:00Z' }
  expect(wordReviewSentence(met)).toEqual({ before: 'Par la ', form: 'Fenêtre', after: ', on voit le jardin.' })
  // Not inside another word.
  met.forms = [{ form: 'or', context: 'Il sort dehors.', source: '读书', at: '2026-11-27T08:00:00Z' }]
  expect(wordReviewSentence(met)).toBeUndefined()
  expect(wordReviewView({ at: TODAY, wordId: uuid(1), availableOn: TODAY }, undefined)).toBeUndefined()
})

it('says what the queue says: nothing, pending, entered or later', () => {
  const once = word(1, ['2026-11-27T08:00:00Z']), twice = word(2, ['2026-11-26T08:00:00Z', '2026-11-27T08:00:00Z'])
  expect(wordReviewStatus(once, [], TODAY)).toEqual({ lookups: 1, state: 'none' })
  expect(wordReviewStatus(twice, [], TODAY)).toEqual({ lookups: 2, state: 'pending' })
  expect(wordReviewStatus(twice, [{ wordId: uuid(2), availableOn: TODAY }], TODAY)).toMatchObject({ state: 'entered' })
  expect(wordReviewStatus(twice, [{ wordId: uuid(2), availableOn: '2026-11-28' }], TODAY)).toMatchObject({ state: 'later', availableOn: '2026-11-28' })
})
