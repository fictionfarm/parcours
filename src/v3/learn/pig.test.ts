import { expect, it } from 'vitest'
import { emptyRecords } from '@/learn/mainlineFixture'
import { pigOf, pigStage, pigTimePeriod, skillDays } from './pig'
import type { LearnRecords } from './types'

const at = (day: number) => new Date(2026, 11, day, 10).toISOString()

it('counts the days the day summary counts, lighting a skill only where there is one', () => {
  const records = emptyRecords()
  records.tasks = [{ type: 'completed', taskId: 't', ladderId: 'A2-1', rung: 2, at: at(9), method: 'ai', score: 8, total: 10 }] as LearnRecords['tasks']
  records.attempts = [{ at: at(8), itemId: 'x', answer: 'y', correct: false, ms: 900, kind: 'first', sessionId: 's' }, { at: at(7), itemId: 'z', answer: 'z', correct: true, ms: 900, kind: 'first', sessionId: 's' }]
  records.mainline = [{ type: 'core-complete', at: at(6) } as unknown as NonNullable<LearnRecords['mainline']>[number]]
  const days = skillDays(records)
  expect([...days.keys()].sort()).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'])
  expect([...days.get('2026-12-09')!]).toEqual([])
  expect([...days.get('2026-12-08')!]).toEqual([])
  expect([...days.get('2026-12-07')!]).toEqual(['写'])
  // A day with only a ladder task is a day studied: the pig is not waiting, and nothing is lit.
  expect(pigOf(records, '2026-12-09')).toEqual({ mood: 'happy', away: 0, today: { 听: false, 说: false, 读: false, 写: false } })
})

it('classifies morning/afternoon/evening periods and idle/partial/done/tired stages without levels or scores', () => {
  expect(pigTimePeriod(new Date(2026, 11, 9, 7, 30))).toBe('morning')
  expect(pigTimePeriod(new Date(2026, 11, 9, 14, 0))).toBe('afternoon')
  expect(pigTimePeriod(new Date(2026, 11, 9, 21, 0))).toBe('evening')
  expect(pigTimePeriod(new Date(2026, 11, 9, 2, 0))).toBe('evening')

  const none = { 听: false, 说: false, 读: false, 写: false }
  const all = { 听: true, 说: true, 读: true, 写: true }
  expect(pigStage({ mood: 'waiting', away: 0, today: none })).toBe('idle')
  expect(pigStage({ mood: 'tired', away: 4, today: none })).toBe('tired')
  expect(pigStage({ mood: 'happy', away: 0, today: { ...none, 读: true } })).toBe('partial')
  expect(pigStage({ mood: 'happy', away: 0, today: { ...none, 读: true } }, true)).toBe('done')
  expect(pigStage({ mood: 'happy', away: 0, today: all })).toBe('done')
})
