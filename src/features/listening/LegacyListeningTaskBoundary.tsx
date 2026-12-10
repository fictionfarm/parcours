import type { ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Navigate, useSearchParams } from 'react-router-dom'
import { db } from '@/db/db'

/** Old bookmarks must not let unrelated radio satisfy a lesson input task. */
export function LegacyListeningTaskBoundary({ children }: { children: (taskId?: string) => ReactNode }) {
  const [params] = useSearchParams()
  const requested = params.get('task')
  const task = useLiveQuery(async () => requested ? (await db.tasks.get(requested)) ?? null : null, [requested])
  if (requested && (task === undefined || (task && task.id !== requested))) return <p role="status">正在确认听读任务…</p>
  if (task?.category === 'input' && task.weekId >= 3 && task.weekId <= 64) {
    return <Navigate replace to={`/listening/lesson/${task.weekId}?task=${encodeURIComponent(task.id)}`} />
  }
  const week = Number(params.get('week'))
  const historicalTaskId = task?.category === 'input' && task.weekId <= 2 && (!params.has('week') || task.weekId === week) ? task.id : undefined
  return children(historicalTaskId)
}
