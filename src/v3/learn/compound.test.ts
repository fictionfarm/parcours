import { expect, it } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { compoundOf, dueGrammar, evidenceOf, fixedItemsToday, fixedToday } from './compound'
import type { Attempt, WritingRecord } from './types'

const TODAY = '2026-10-29'
const attempt = (itemId: string, at: string, correct: boolean, kind: Attempt['kind'] = 'first'): Attempt => ({ at, itemId, answer: '', correct, ms: 1000, kind, sessionId: 's' })
const word = (n: number, availableOn: string, at = `${TODAY}T08:00:00`) => ({ at, wordId: `w${n}`, itemId: `w-w${n}`, availableOn, lemma: `mot${n}`, meaningZh: '', partOfSpeech: '', lookups: 2 })

it('holds nothing when the records hold nothing', () => {
  expect(compoundOf(emptyRecords(), TODAY, { grammar: 0, chunks: 0 })).toEqual({ shown: [], rest: 0, total: 0 })
})

it('lists words that joined review today or were queued today for a later day, and no others', () => {
  const records = emptyRecords()
  records.wordReviews = [word(1, TODAY, '2026-10-27T08:00:00'), word(2, '2026-10-30'), word(3, '2026-11-02', '2026-10-20T08:00:00'), { ...word(4, TODAY), lookups: 1 }]
  const { shown } = compoundOf(records, TODAY, { grammar: 0, chunks: 0 })
  expect(shown.map((item) => item.kind === 'word' && [item.review.lemma, item.note])).toEqual([['mot1', '查过 2 次 · 今天进复习'], ['mot2', '查过 2 次 · 明天进复习']])
})

it('counts an old mistake as fixed only when today’s first answer is right after an earlier first answer was wrong', () => {
  const records = emptyRecords()
  records.attempts = [
    attempt('a', '2026-10-20T10:00:00', false), attempt('a', `${TODAY}T10:00:00`, true),
    attempt('b', '2026-10-20T10:00:00', true), attempt('b', `${TODAY}T10:00:00`, true),
    attempt('c', '2026-10-20T10:00:00', false), attempt('c', `${TODAY}T10:00:00`, true, 'retry'),
    attempt('d', `${TODAY}T09:00:00`, false), attempt('d', `${TODAY}T10:00:00`, true),
  ]
  expect(fixedToday(records, TODAY)).toBe(1)
  expect(fixedItemsToday(records, TODAY)).toEqual(['a'])
})

it('puts an accepted correction from the learner’s writing in once it is due, shows three rows and counts the rest', () => {
  const records = emptyRecords()
  const piece: WritingRecord = { at: '2026-10-22T10:00:00', kind: 'piece', mode: 'daily', sujetId: 'authored', text: 'Hier je suis aller au marché.', words: 6, seconds: 60, provider: 'deepseek', sessionId: 'w',
    corrections: [{ original: 'aller', corrected: 'allé', type: 'accord', explanationZh: '', accepted: true }],
    structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } }
  records.writing = [piece]
  records.wordReviews = [word(1, TODAY), word(2, TODAY)]
  records.attempts = [attempt('a', '2026-10-20T10:00:00', false), attempt('a', `${TODAY}T10:00:00`, true)]
  const all = compoundOf(records, TODAY, { grammar: 4, chunks: 2 })
  expect(all.shown.map((item) => item.kind)).toEqual(['word', 'word', 'correction'])
  expect(all.shown[2]).toMatchObject({ original: 'aller', corrected: 'allé' })
  expect([all.rest, all.total]).toEqual([2, 5])
})

it('leaves out of the settlement every line with nothing to count', () => {
  const records = emptyRecords()
  expect(evidenceOf(records, TODAY, '今天没有新词进复习')).toEqual([])
  records.reading.push({ at: `${TODAY}T10:00:00`, sessionId: 'r', kind: 'section', source: 'literature', lookups: 3, docId: 'invented', from: 0, to: 1, seconds: 60, words: 200 })
  expect(evidenceOf(records, TODAY, '').map((entry) => [entry.id, entry.text])).toEqual([['reading', '200 词 · 每百词查 1.5 次']])
})

it('counts every due grammar review from all answers, leaving out reported and set-aside items', () => {
  const records = emptyRecords()
  // Right once, two days ago: due again a day later. Wrong yesterday: due at once.
  records.attempts = [attempt('g1', '2026-10-27T10:00:00', true), attempt('g2', '2026-10-28T10:00:00', false), attempt('g3', '2026-10-28T10:00:00', false), attempt('g4', `${TODAY}T09:00:00`, true)]
  records.flags = [{ at: '2026-10-28T11:00:00', itemId: 'g3' }]
  const pool = ['g1', 'g2', 'g3', 'g4', 'unseen'].map((id) => ({ id }))
  expect(dueGrammar(records, TODAY, pool)).toBe(2)
  expect(dueGrammar(records, TODAY, [...pool, { id: 'g1' }])).toBe(2)
})

it('drops a writing correction the learner reported as wrong', () => {
  const records = emptyRecords()
  records.writing = [{ at: '2026-10-22T10:00:00', kind: 'piece', mode: 'daily', sujetId: 'authored', text: 'Hier je suis aller au marché.', words: 6, seconds: 60, provider: 'deepseek', sessionId: 'w',
    corrections: [{ original: 'aller', corrected: 'allé', type: 'accord', explanationZh: '', accepted: true }],
    structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } }]
  const [item] = compoundOf(records, TODAY, { grammar: 0, chunks: 0 }).shown
  expect(item).toMatchObject({ kind: 'correction' })
  records.flags = [{ at: `${TODAY}T08:00:00`, itemId: item.id }]
  expect(compoundOf(records, TODAY, { grammar: 0, chunks: 0 }).total).toBe(0)
})
