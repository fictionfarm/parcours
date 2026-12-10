import { expect, it } from 'vitest'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { BANK } from './bank'
import { calculateTodayPlan } from './useTodayPlan'
import type { Attempt } from './types'

const TODAY = '2026-10-29'
const wrong = (itemId: string): Attempt => ({ at: '2026-10-28T10:00:00', itemId, answer: '', correct: false, ms: 1000, kind: 'first', sessionId: 'old' })

it('counts due grammar from every answer, not from the grammar task of today’s round', () => {
  const records = emptyRecords()
  records.attempts = BANK.slice(0, 3).map((item) => wrong(item.id))
  const plan = calculateTodayPlan(records, TODAY, [fixtureBook()])
  expect(plan.dueReviews.grammar).toBe(3)
})

it('still counts due reviews when there is no textbook unit to study (after the last one)', () => {
  const records = emptyRecords()
  records.attempts = BANK.slice(0, 2).map((item) => wrong(item.id))
  const plan = calculateTodayPlan(records, TODAY, [])
  expect(plan.model?.current).toBeUndefined()
  expect(plan.model?.due).toBe(0)
  expect(plan.dueReviews.grammar).toBe(2)
})
