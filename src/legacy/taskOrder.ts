import type { LearningTask, TaskCategory } from '@/types/domain'
import { currentWeekId } from '@/lib/dates'
import { isCoreLearningTask } from '@/lib/learningPath'

export const LEARNING_ROUTE_CATEGORY_ORDER: TaskCategory[] = [
  'grammar',
  'input',
  'vocabulary',
  'writing',
  'review',
]

const SETUP_ROUTE_CATEGORY_ORDER: TaskCategory[] = [
  'vocabulary',
  'grammar',
  'input',
  'writing',
  'review',
]

const DIAGNOSTIC_ROUTE_CATEGORY_ORDER: TaskCategory[] = [
  'grammar',
  'writing',
  'review',
  'vocabulary',
  'input',
]

export function orderLearningTasks(tasks: LearningTask[]) {
  return tasks
    .slice()
    .sort(
      (left, right) =>
        left.weekId - right.weekId ||
        (left.weekId === 1
          ? DIAGNOSTIC_ROUTE_CATEGORY_ORDER
          : left.weekId === 2
            ? SETUP_ROUTE_CATEGORY_ORDER
            : LEARNING_ROUTE_CATEGORY_ORDER
        ).indexOf(left.category) -
          (right.weekId === 1
            ? DIAGNOSTIC_ROUTE_CATEGORY_ORDER
            : right.weekId === 2
              ? SETUP_ROUTE_CATEGORY_ORDER
              : LEARNING_ROUTE_CATEGORY_ORDER
          ).indexOf(right.category),
    )
}

export function nextLearningTask(tasks: LearningTask[]) {
  const openTasks = orderLearningTasks(tasks).filter(
    (task) => task.required && isCoreLearningTask(task) && task.status !== 'completed' && task.status !== 'skipped',
  )
  return openTasks[0]
}

/** Placement-exempt tasks do not count as learned; required skips are not passes. */
export function completedLearningPathWeekId(tasks: LearningTask[]): number | undefined {
  const core = tasks.filter((task) => task.required && isCoreLearningTask(task))
  return core.length > 0 && core.every((task) => task.status === 'completed')
    ? Math.max(...core.map((task) => task.weekId))
    : undefined
}

export function activeLearningWeekId(
  tasks: LearningTask[],
  startDate: string,
  today: string,
) {
  const calendarWeek = currentWeekId(startDate, today)
  const openWeeks = tasks
    .filter((task) => task.required && isCoreLearningTask(task) && task.status !== 'completed' && task.status !== 'skipped')
    .map((task) => task.weekId)
  return openWeeks.length ? Math.min(...openWeeks) : completedLearningPathWeekId(tasks) ?? calendarWeek
}
