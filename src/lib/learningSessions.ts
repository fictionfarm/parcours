import { useCallback, useEffect, useRef, useState } from 'react'
import { db, type ParcoursDatabase } from '@/db/db'
import { createId } from '@/lib/ids'
import { recordEvidence } from '@/lib/learningEvidence'
import type { LearningSession, LearningSessionKind } from '@/types/domain'

const WRITE_INTERVAL_SECONDS = 15
const TAIPEI_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
})

function taipeiISODate(date: Date): string {
  const parts = TAIPEI_DATE_FORMATTER.formatToParts(date)
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

async function updateTaskFromSessions(taskId: string, markCompleted = false, database: ParcoursDatabase = db) {
  const sessions = await database.sessions.where('taskId').equals(taskId).toArray()
  const seconds = sessions.reduce((sum, session) => sum + Math.max(0, session.activeSeconds), 0)
  const actualMinutes = Math.min(1_440, Math.round(seconds / 60))
  // A pasted and saved draft can be real work before the first timer tick.
  // Only that writing task's week-bound text counts; an empty project does not.
  let hasWritingContent = false
  if (!markCompleted && seconds === 0) {
    const task = await database.tasks.get(taskId)
    if (task?.category === 'writing' && task.status !== 'completed') {
      const projects = await database.writingProjects.where('weekId').equals(task.weekId).toArray()
      const containsText = (body: string | undefined) => /[\p{L}\p{N}]/u.test(body ?? '')
      hasWritingContent = projects.some((project) => containsText(project.draftBody))
      if (!hasWritingContent && projects.length) {
        hasWritingContent = Boolean(await database.writingVersions.where('projectId')
          .anyOf(projects.map((project) => project.id))
          .filter((version) => containsText(version.body)).first())
      }
    }
  }
  const now = new Date().toISOString()
  let completedTask: { id: string; weekId: number; category: string; title: string; completedAt: string } | undefined
  await database.tasks.where('id').equals(taskId).modify((task) => {
    const completed = markCompleted || task.status === 'completed'
    const newlyCompleted = completed && task.status !== 'completed'
    const completedAt = completed ? task.completedAt ?? now : undefined
    task.actualMinutes = actualMinutes
    task.status = completed ? 'completed' : seconds > 0 || hasWritingContent ? 'in-progress' : 'planned'
    task.completedAt = completedAt
    task.updatedAt = now
    if (newlyCompleted && completedAt) {
      completedTask = { id: task.id, weekId: task.weekId, category: task.category, title: task.title, completedAt }
    }
  })
  if (completedTask) {
    await recordEvidence({
      kind: 'task-completed',
      domain: 'route',
      componentKey: `week-${completedTask.weekId}-${completedTask.category}`,
      contribution: 1,
      occurredAt: completedTask.completedAt,
      sourceTable: 'tasks',
      sourceId: completedTask.id,
      summary: `完成任务：${completedTask.title}`,
    }, database)
  }
}

export async function reconcileInterruptedSessions(
  database: ParcoursDatabase = db,
  endedAt = new Date().toISOString(),
) {
  const active = await database.sessions.where('status').equals('active').toArray()
  if (!active.length) return 0
  await database.sessions.bulkPut(active.map((session) => ({
    ...session,
    status: 'abandoned' as const,
    endedAt,
  })))
  for (const taskId of new Set(active.map((session) => session.taskId).filter((value): value is string => Boolean(value)))) {
    await updateTaskFromSessions(taskId, false, database)
  }
  return active.length
}

export async function completeTaskFromEvidence(taskId: string, database: ParcoursDatabase = db) {
  await updateTaskFromSessions(taskId, true, database)
}

async function persistSeconds(
  sessionId: string,
  seconds: number,
  activeSecondsByDate: Record<string, number>,
  lastActiveAt: string,
  taskId?: string,
) {
  let persisted = false
  await db.sessions.where('id').equals(sessionId).modify((current) => {
    if (current.status !== 'active' || seconds <= current.activeSeconds) return
    current.activeSeconds = seconds
    current.activeSecondsByDate = activeSecondsByDate
    current.lastActiveAt = lastActiveAt
    persisted = true
  })
  if (persisted && taskId) await updateTaskFromSessions(taskId)
}

async function finishSession(
  sessionId: string,
  seconds: number,
  activeSecondsByDate: Record<string, number>,
  lastActiveAt: string | undefined,
  end: Pick<LearningSession, 'endedAt' | 'status' | 'score'>,
) {
  await db.sessions.where('id').equals(sessionId).modify((current) => {
    if (current.status !== 'active') return
    current.endedAt = end.endedAt
    current.status = end.status
    if (end.score !== undefined) current.score = end.score
    if (seconds > current.activeSeconds && lastActiveAt) {
      current.activeSeconds = seconds
      current.activeSecondsByDate = activeSecondsByDate
      current.lastActiveAt = lastActiveAt
    }
  })
}

interface AutomaticSessionOptions {
  active: boolean
  kind: LearningSessionKind
  taskId?: string
  unitId?: string
  sourceId?: string
  countWhileHidden?: boolean
}

export function useAutomaticSession({ active, kind, taskId, unitId, sourceId, countWhileHidden = false }: AutomaticSessionOptions) {
  const [sessionId, setSessionId] = useState<string>()
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const idRef = useRef<string | undefined>(undefined)
  const secondsRef = useRef(0)
  const activeSecondsByDateRef = useRef<Record<string, number>>({})
  const lastActiveAtRef = useRef<string | undefined>(undefined)
  const completedRef = useRef(false)

  useEffect(() => {
    if (!active || idRef.current) return
    completedRef.current = false
    secondsRef.current = 0
    activeSecondsByDateRef.current = {}
    lastActiveAtRef.current = undefined
    setElapsedSeconds(0)
    let cancelled = false
    let interval: number | undefined
    const startTimer = window.setTimeout(() => {
      if (cancelled) return
      const id = createId('session')
      const now = new Date().toISOString()
      idRef.current = id
      setSessionId(id)
      void db.sessions.add({
        id, kind, taskId, unitId, sourceId, startedAt: now, lastActiveAt: now,
        activeSeconds: 0, activeSecondsByDate: {}, status: 'active',
      }).then(async () => {
        if (taskId) {
          const task = await db.tasks.get(taskId)
          if (task && task.status === 'planned') {
            await db.tasks.update(taskId, { status: 'in-progress', updatedAt: now })
          }
        }
      })
      interval = window.setInterval(() => {
        if ((!countWhileHidden && document.visibilityState !== 'visible') || completedRef.current) return
        const activeAt = new Date()
        const activityDate = taipeiISODate(activeAt)
        const lastActiveAt = activeAt.toISOString()
        secondsRef.current += 1
        activeSecondsByDateRef.current[activityDate] = (activeSecondsByDateRef.current[activityDate] ?? 0) + 1
        lastActiveAtRef.current = lastActiveAt
        setElapsedSeconds(secondsRef.current)
        if (secondsRef.current % WRITE_INTERVAL_SECONDS === 0) {
          void persistSeconds(
            id,
            secondsRef.current,
            { ...activeSecondsByDateRef.current },
            lastActiveAt,
            taskId,
          )
        }
      }, 1_000)
    }, 120)

    return () => {
      cancelled = true
      window.clearTimeout(startTimer)
      if (interval) window.clearInterval(interval)
      const id = idRef.current
      if (!id) return
      if (completedRef.current) {
        idRef.current = undefined
        completedRef.current = false
        secondsRef.current = 0
        activeSecondsByDateRef.current = {}
        lastActiveAtRef.current = undefined
        setSessionId(undefined)
        // Keep the completed duration available to the result screen. A new
        // activity resets it when its session starts.
        return
      }
      const endedAt = new Date().toISOString()
      void finishSession(
        id,
        secondsRef.current,
        { ...activeSecondsByDateRef.current },
        lastActiveAtRef.current,
        { endedAt, status: 'abandoned' },
      ).then(() => taskId ? updateTaskFromSessions(taskId) : undefined)
      idRef.current = undefined
      secondsRef.current = 0
      activeSecondsByDateRef.current = {}
      lastActiveAtRef.current = undefined
      setSessionId(undefined)
      setElapsedSeconds(0)
    }
  }, [active, countWhileHidden, kind, sourceId, taskId, unitId])

  const complete = useCallback(async (score?: number, markTaskCompleted = false) => {
    const id = idRef.current
    if (!id || completedRef.current) return undefined
    completedRef.current = true
    const ended = new Date()
    const endedAt = ended.toISOString()
    const completedSeconds = Math.max(1, secondsRef.current)
    const completedActivityByDate = { ...activeSecondsByDateRef.current }
    let completedLastActiveAt = lastActiveAtRef.current
    if (completedSeconds > secondsRef.current) {
      const activityDate = taipeiISODate(ended)
      completedActivityByDate[activityDate] = (completedActivityByDate[activityDate] ?? 0) + completedSeconds - secondsRef.current
      completedLastActiveAt = endedAt
    }
    try {
      await finishSession(
        id,
        completedSeconds,
        completedActivityByDate,
        completedLastActiveAt,
        { endedAt, status: 'completed', score },
      )
      if (taskId) await updateTaskFromSessions(taskId, markTaskCompleted)
      return id
    } catch (error) {
      completedRef.current = false
      throw error
    }
  }, [taskId])

  return { sessionId, elapsedSeconds, complete }
}

export function formatSessionTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}
