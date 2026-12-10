import { describe, expect, it } from 'vitest'
import cases from '../../tests/fixtures/learning-week-contract.json'
import { activeLearningWeekId } from '@/legacy/taskOrder'
import type { LearningTask, TaskCategory, TaskStatus } from '@/types/domain'

// The native DashboardSummaryWriter tests load this same fixture file.
describe('shared frontend and native learning-week contract', () => {
  it.each(cases)('$name', ({ tasks, startDate, today, expectedWeek }) => {
    const records: LearningTask[] = tasks.map((task, index) => ({
      ...task,
      id: `contract-${index}`,
      title: 'Contract activity',
      category: task.category as TaskCategory,
      status: task.status as TaskStatus,
      scheduledDate: today,
      updatedAt: `${today}T04:00:00Z`,
      plannedMinutes: 20,
      actualMinutes: 0,
    }))
    expect(activeLearningWeekId(records, startDate, today)).toBe(expectedWeek)
  })
})
