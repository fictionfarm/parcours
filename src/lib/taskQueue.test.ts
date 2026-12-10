import { describe, expect, it } from 'vitest'
import { activeLearningWeekId, completedLearningPathWeekId, nextLearningTask, orderLearningTasks } from '@/legacy/taskOrder'
import type { LearningTask, TaskCategory, TaskStatus } from '@/types/domain'

function task(
  category: TaskCategory,
  scheduledDate: string,
  status: TaskStatus = 'planned',
): LearningTask {
  return {
    id: `task-${category}`,
    weekId: 3,
    category,
    title: category,
    required: true,
    plannedMinutes: 60,
    actualMinutes: 0,
    scheduledDate,
    status,
    updatedAt: '2026-08-04T00:00:00.000Z',
  }
}

describe('shared learning route queue', () => {
  it('keeps the actual final course after a B2 placement path finishes, including the following day', () => {
    const tasks = Array.from({ length: 64 }, (_, index) => ({ ...task('grammar', '2026-09-05', index < 36 ? 'skipped' : 'completed'),
      id: `w${index + 1}`, weekId: index + 1, required: index >= 36 }))
    expect(completedLearningPathWeekId(tasks)).toBe(64)
    for (const today of ['2026-09-05', '2026-09-06', '2027-01-05']) expect(activeLearningWeekId(tasks, '2026-09-05', today)).toBe(64)
    expect(tasks.filter((item) => item.status === 'completed')).toHaveLength(28)
    const unfinished = tasks.map((item) => item.weekId === 63 ? { ...item, status: 'in-progress' as const } : item)
    expect(completedLearningPathWeekId(unfinished)).toBeUndefined()
    expect(activeLearningWeekId(unfinished, '2026-09-05', '2026-09-06')).toBe(63)
  })

  it('uses the last actual required course, without promoting optional later work to the path end', () => {
    const tasks = [{ ...task('grammar', '2026-09-05', 'completed'), weekId: 10 },
      { ...task('grammar', '2026-09-05'), weekId: 64, required: false }, task('review', '2026-09-05')]
    expect(completedLearningPathWeekId(tasks)).toBe(10)
    expect(activeLearningWeekId(tasks, '2026-09-05', '2026-09-06')).toBe(10)
  })

  it.each([
    [], [task('review', '2026-09-05')], [{ ...task('grammar', '2026-09-05', 'skipped'), required: false }],
    [task('grammar', '2026-09-05', 'skipped')],
    [task('grammar', '2026-09-05', 'completed'), { ...task('writing', '2026-09-05', 'skipped'), weekId: 64 }],
  ].map((tasks) => ({ tasks })))('keeps empty/uninitialized or skipped-only data from becoming learning completion', ({ tasks }) => {
    expect(completedLearningPathWeekId(tasks)).toBeUndefined()
    expect(activeLearningWeekId(tasks, '2026-09-05', '2026-09-13')).toBe(2)
  })

  it('keeps the learner on the earliest unfinished required week instead of silently advancing by date', () => {
    const tasks = [
      { ...task('grammar', '2026-08-01', 'completed'), id: 'w1', weekId: 1 },
      { ...task('grammar', '2026-08-08', 'skipped'), id: 'w2', weekId: 2 },
      { ...task('grammar', '2026-08-15', 'planned'), id: 'w3', weekId: 3 },
      { ...task('grammar', '2026-08-22', 'planned'), id: 'w4', weekId: 4 },
    ]
    expect(activeLearningWeekId(tasks, '2026-08-01', '2026-09-05')).toBe(3)
    expect(activeLearningWeekId(tasks.map((item) => item.weekId === 3 ? { ...item, status: 'completed' } : item), '2026-08-01', '2026-09-05')).toBe(4)
  })

  it('advances to the next unfinished course without waiting for a calendar week or setup chores', () => {
    const tasks = [
      { ...task('grammar', '2026-09-05', 'completed'), weekId: 1 },
      { ...task('input', '2026-09-05'), weekId: 1 },
      { ...task('grammar', '2026-09-12'), weekId: 2 },
      { ...task('grammar', '2026-09-19'), weekId: 3 },
    ]
    expect(activeLearningWeekId(tasks, '2026-09-05', '2026-09-05')).toBe(3)
    expect(nextLearningTask([task('review', '2026-09-05')])).toBeUndefined()
  })

  it('uses one stable product order on the dashboard and route page', () => {
    const tasks = [
      task('review', '2026-08-05'),
      task('input', '2026-08-03'),
      task('grammar', '2026-08-02'),
      task('writing', '2026-08-04'),
      task('vocabulary', '2026-08-01'),
    ]

    expect(orderLearningTasks(tasks).map((item) => item.category)).toEqual([
      'grammar',
      'input',
      'vocabulary',
      'writing',
      'review',
    ])
    expect(nextLearningTask(tasks)?.category).toBe('grammar')
  })

  it('keeps the second setup week in its guided library order', () => {
    const tasks = [
      task('review', '2026-08-05'),
      task('input', '2026-08-03'),
      task('grammar', '2026-08-02'),
      task('writing', '2026-08-04'),
      task('vocabulary', '2026-08-01'),
    ].map((item) => ({ ...item, weekId: 2 }))

    expect(orderLearningTasks(tasks).map((item) => item.category)).toEqual([
      'vocabulary', 'grammar', 'input', 'writing', 'review',
    ])
  })

  it('keeps the first diagnostic week in its real dependency order', () => {
    const tasks = [
      task('review', '2026-08-05'),
      task('input', '2026-08-03'),
      task('grammar', '2026-08-02'),
      task('writing', '2026-08-04'),
      task('vocabulary', '2026-08-01'),
    ].map((item) => ({ ...item, weekId: 1 }))

    expect(orderLearningTasks(tasks).map((item) => item.category)).toEqual([
      'grammar',
      'writing',
      'review',
      'vocabulary',
      'input',
    ])
    expect(nextLearningTask(tasks)?.category).toBe('grammar')
  })

  it('ignores completed and diagnostic-exempt tasks before choosing the next item', () => {
    const tasks = [
      task('vocabulary', '2026-08-01', 'completed'),
      task('grammar', '2026-08-02', 'skipped'),
      task('input', '2026-08-05'),
      task('writing', '2026-08-08'),
    ]

    expect(nextLearningTask(tasks)?.category).toBe('input')
  })
})
