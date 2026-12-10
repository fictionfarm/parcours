import type { LearningTask, Level } from '@/types/domain'

export const LESSON_INPUT_TASK_TITLE = '阅读与听力 · 听懂本课短段并确认要点'

export const FIRST_COURSE_WEEK: Record<Level, number> = {
  diagnostic: 1, A1: 3, A2: 11, B1: 21, B2: 37,
}

/** These were instructions for building the app, not activities for its learner. */
export function isRetiredLearningTask(task: Pick<LearningTask, 'weekId' | 'category'>) {
  return (task.weekId === 1 && task.category === 'input') ||
    (task.weekId === 2 && ['input', 'grammar', 'review'].includes(task.category))
}

export function isCoreLearningTask(task: Pick<LearningTask, 'weekId' | 'category'>) {
  if (task.weekId <= 2) return task.weekId === 1 && task.category === 'grammar'
  // Review is driven by actual errors; an empty queue must not block a course.
  return task.category !== 'review'
}

export function visibleLearningTasks(tasks: LearningTask[]) {
  return tasks.filter((task) => !isRetiredLearningTask(task) || task.status === 'completed')
}
