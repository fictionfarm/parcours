import { describe, expect, it } from 'vitest'
import { studyMinutesOnDate } from './dailyActivity'
import type { LearningSession } from '@/types/domain'

const session: LearningSession = {
  id: 'learning', kind: 'reading', startedAt: '2026-09-04T15:58:00Z',
  lastActiveAt: '2026-09-04T16:02:00Z', activeSeconds: 240, status: 'completed',
}

describe('daily study time', () => {
  it('counts actual activity on the chosen day including independent and cross-midnight study', () => {
    expect(studyMinutesOnDate([
      { ...session, taskId: 'old-week', activeSecondsByDate: { '2026-09-04': 120, '2026-09-05': 120 } },
      { ...session, id: 'free-reading', activeSeconds: 180, activeSecondsByDate: { '2026-09-05': 180 } },
    ], '2026-09-05')).toBe(5)
  })
  it('does not carry old activity into today or double count dated records', () => {
    expect(studyMinutesOnDate([{ ...session, activeSecondsByDate: { '2026-09-04': 240 } }], '2026-09-05')).toBe(0)
    expect(studyMinutesOnDate([], '2026-09-05')).toBe(0)
  })
  it('does not guess either day for a legacy session spanning local midnight', () => {
    const legacy = {
      ...session,
      startedAt: new Date(2026, 8, 4, 23, 58).toISOString(),
      lastActiveAt: new Date(2026, 8, 5, 0, 2).toISOString(),
    }
    expect(studyMinutesOnDate([legacy], '2026-09-04')).toBe(0)
    expect(studyMinutesOnDate([legacy], '2026-09-05')).toBe(0)
  })
  it('preserves legacy same-day minutes on their actual local date', () => {
    const legacy = {
      ...session,
      startedAt: new Date(2026, 8, 5, 10, 0).toISOString(),
      lastActiveAt: new Date(2026, 8, 5, 10, 4).toISOString(),
    }
    expect(studyMinutesOnDate([legacy], '2026-09-05')).toBe(4)
    expect(studyMinutesOnDate([legacy], '2026-09-06')).toBe(0)
  })
})
