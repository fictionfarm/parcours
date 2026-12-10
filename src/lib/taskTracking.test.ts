import { describe, expect, it } from 'vitest'
import { classifyTaskQueues, parseActualMinutes, taskStatusPatch } from '@/lib/taskTracking'
import type { LearningTask } from '@/types/domain'

function task(id: string, scheduledDate: string, status: LearningTask['status'] = 'planned', weekId = 2): LearningTask {
  return {
    id, weekId, category: 'grammar', title: id, required: true, plannedMinutes: 120,
    actualMinutes: 17, scheduledDate, status, updatedAt: '2026-07-18T00:00:00.000Z',
  }
}

describe('task tracking invariants', () => {
  it('keeps overdue work visible and separates today from the rest of the week', () => {
    const queues = classifyTaskQueues([
      task('old', '2026-07-17', 'in-progress', 1),
      task('done-old', '2026-07-17', 'completed', 1),
      task('today', '2026-07-18'),
      task('skipped-today', '2026-07-18', 'skipped'),
      task('done-today', '2026-07-18', 'completed'),
      task('later', '2026-07-20'),
      task('later-other-week', '2026-07-20', 'planned', 3),
    ], 2, '2026-07-18')
    expect(queues.overdue.map(({ id }) => id)).toEqual(['old'])
    expect(queues.today.map(({ id }) => id)).toEqual(['today'])
    expect(queues.thisWeek.map(({ id }) => id)).toEqual(['later'])
  })

  it('never couples a status change to actual minutes', () => {
    expect(taskStatusPatch('completed', '2026-07-18T12:00:00.000Z')).toEqual({
      status: 'completed', completedAt: '2026-07-18T12:00:00.000Z', updatedAt: '2026-07-18T12:00:00.000Z',
    })
    expect(taskStatusPatch('planned', '2026-07-18T12:00:00.000Z')).not.toHaveProperty('actualMinutes')
  })

  it('accepts only bounded whole-minute entries', () => {
    expect(parseActualMinutes('0')).toBe(0)
    expect(parseActualMinutes('1440')).toBe(1440)
    expect(parseActualMinutes('-1')).toBeNull()
    expect(parseActualMinutes('1.5')).toBeNull()
    expect(parseActualMinutes('1441')).toBeNull()
  })
})
