import { useCallback, useEffect, useState } from 'react'
import { tasksApi } from './api'
import type { TaskOverview } from './types'

export function useTasksOverview() {
  const [overview, setOverview] = useState<TaskOverview>(), [error, setError] = useState(''), [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    void tasksApi.overview(controller.signal).then((value) => { if (!controller.signal.aborted) { setOverview(value); setError('') } })
      .catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '任务暂时无法读取。') })
    return () => controller.abort()
  }, [revision])
  useEffect(() => {
    window.addEventListener('parcours:learning-changed', refresh)
    return () => window.removeEventListener('parcours:learning-changed', refresh)
  }, [refresh])
  return { overview, error, refresh }
}
