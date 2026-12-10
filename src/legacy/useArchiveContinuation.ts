import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db/db'
import { nextLearningTask } from '@/legacy/taskOrder'
import { learningTaskLaunch } from '@/legacy/taskNavigation'
import type { TaskCategory } from '@/types/domain'

/** Read the next activity only after the current course task is saved as complete. */
export function useCourseContinuation({ enabled, taskId, weekIds, fallbackCategory }: {
  enabled: boolean
  taskId?: string
  weekIds: number[]
  fallbackCategory?: TaskCategory
}) {
  const weekKey = weekIds.join(',')
  return useLiveQuery(async () => {
    if (!enabled) return undefined
    const weeks = weekKey ? weekKey.split(',').map(Number) : []
    // Extra practice has no taskId. Its explicit, single-course fallback only
    // reads the previous completion; it never attaches new work to that task.
    const candidates = taskId ? [await db.tasks.get(taskId)] : fallbackCategory && weeks.length === 1
      ? (await db.tasks.where('weekId').equals(weeks[0]).toArray()).filter((task) => task.category === fallbackCategory && task.required)
      : []
    const completedTask = candidates.length === 1 ? candidates[0] : undefined
    if (!completedTask || !weeks.includes(completedTask.weekId) || completedTask.status !== 'completed') return undefined
    const tasks = await db.tasks.where('weekId').equals(completedTask.weekId).toArray()
    const next = nextLearningTask(tasks)
    return next ? learningTaskLaunch(next) : {
      to: `/curriculum/${completedTask.weekId}`, actionLabel: '查看本课完成记录',
    }
  }, [enabled, taskId, weekKey, fallbackCategory])
}
