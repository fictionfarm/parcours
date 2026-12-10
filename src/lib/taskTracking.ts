import type { LearningTask, TaskStatus } from '@/types/domain'

export const MAX_TASK_ACTUAL_MINUTES = 1_440

export interface TaskQueues {
  overdue: LearningTask[]
  today: LearningTask[]
  thisWeek: LearningTask[]
}

function bySchedule(left: LearningTask, right: LearningTask): number {
  return left.scheduledDate.localeCompare(right.scheduledDate) || left.category.localeCompare(right.category)
}

export function classifyTaskQueues(
  tasks: LearningTask[],
  activeWeekId: number,
  today: string,
): TaskQueues {
  const unfinished = (task: LearningTask) => task.status !== 'completed' && task.status !== 'skipped'
  return {
    overdue: tasks.filter((task) => unfinished(task) && task.scheduledDate < today).sort(bySchedule),
    today: tasks.filter((task) => unfinished(task) && task.scheduledDate === today).sort(bySchedule),
    thisWeek: tasks
      .filter((task) => task.weekId === activeWeekId && task.scheduledDate > today && unfinished(task))
      .sort(bySchedule),
  }
}

export function taskStatusPatch(status: TaskStatus, now = new Date().toISOString()): Pick<LearningTask, 'status' | 'completedAt' | 'updatedAt'> {
  return {
    status,
    completedAt: status === 'completed' ? now : undefined,
    updatedAt: now,
  }
}

export function parseActualMinutes(raw: string | number): number | null {
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > MAX_TASK_ACTUAL_MINUTES) return null
  return value
}
