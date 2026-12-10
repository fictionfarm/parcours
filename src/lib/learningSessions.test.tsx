import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storage = vi.hoisted(() => ({
  sessions: new Map<string, Record<string, unknown>>(),
  tasks: new Map<string, Record<string, unknown>>(),
}))
const recordEvidenceMock = vi.hoisted(() => vi.fn(() => Promise.resolve()))
const taskGetMock = vi.hoisted(() => vi.fn((id: string) => Promise.resolve(storage.tasks.get(id))))

vi.mock('@/lib/learningEvidence', () => ({
  recordEvidence: recordEvidenceMock,
}))

vi.mock('@/db/db', () => ({
  db: {
    writingProjects: { where: () => ({ equals: () => ({ toArray: () => Promise.resolve([]) }) }) },
    sessions: {
      add: vi.fn((record: Record<string, unknown>) => {
        storage.sessions.set(String(record.id), { ...record })
        return Promise.resolve()
      }),
      get: vi.fn((id: string) => Promise.resolve(storage.sessions.get(id))),
      update: vi.fn((id: string, patch: Record<string, unknown>) => {
        const current = storage.sessions.get(id)
        if (current) storage.sessions.set(id, { ...current, ...patch })
        return Promise.resolve()
      }),
      where: vi.fn((field: string) => ({
        equals: (value: string) => ({
          toArray: () => Promise.resolve([...storage.sessions.values()].filter((session) => session[field] === value)),
          modify: (mutator: (session: Record<string, unknown>) => void) => {
            const matches = [...storage.sessions.values()].filter((session) => session[field] === value)
            matches.forEach(mutator)
            return Promise.resolve(matches.length)
          },
        }),
      })),
    },
    tasks: {
      get: taskGetMock,
      update: vi.fn((id: string, patch: Record<string, unknown>) => {
        const current = storage.tasks.get(id)
        if (current) storage.tasks.set(id, { ...current, ...patch })
        return Promise.resolve()
      }),
      where: vi.fn(() => ({
        equals: (id: string) => ({
          modify: (mutator: (task: Record<string, unknown>) => void) => {
            const current = storage.tasks.get(id)
            if (current) mutator(current)
            return Promise.resolve(current ? 1 : 0)
          },
        }),
      })),
    },
  },
}))

import { completeTaskFromEvidence, formatSessionTime, useAutomaticSession } from '@/lib/learningSessions'

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
    await Promise.resolve()
  })
}

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value })
}

beforeEach(() => {
  storage.sessions.clear()
  storage.tasks.clear()
  recordEvidenceMock.mockClear()
  taskGetMock.mockReset()
  taskGetMock.mockImplementation((id: string) => Promise.resolve(storage.tasks.get(id)))
  vi.useFakeTimers()
  setVisibility('visible')
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  setVisibility('visible')
})

describe('automatic learning sessions', () => {
  it('starts, periodically persists, completes, and derives task time and status', async () => {
    storage.tasks.set('task-1', {
      id: 'task-1', weekId: 1, category: 'grammar', title: '语法练习', status: 'planned', actualMinutes: 0, updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const { result, unmount } = renderHook(() => useAutomaticSession({
      active: true, kind: 'practice', taskId: 'task-1', unitId: 'grammar-week-1',
    }))

    await advance(121)
    expect(result.current.sessionId).toMatch(/^session-/)
    expect(storage.tasks.get('task-1')?.status).toBe('in-progress')

    await advance(15_000)
    expect(result.current.elapsedSeconds).toBe(15)
    expect([...storage.sessions.values()][0]).toMatchObject({ activeSeconds: 15, status: 'active' })
    expect(Object.values([...storage.sessions.values()][0].activeSecondsByDate as Record<string, number>)).toEqual([15])

    await act(async () => {
      await result.current.complete(0.8, true)
    })
    expect([...storage.sessions.values()][0]).toMatchObject({ activeSeconds: 15, status: 'completed', score: 0.8 })
    expect(storage.tasks.get('task-1')).toMatchObject({ actualMinutes: 0, status: 'completed' })
    expect(storage.tasks.get('task-1')?.completedAt).toEqual(expect.any(String))
    expect(recordEvidenceMock).toHaveBeenCalledOnce()
    expect(recordEvidenceMock).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'task-completed',
      sourceId: 'task-1',
      componentKey: 'week-1-grammar',
    }), expect.any(Object))

    unmount()
    expect([...storage.sessions.values()][0].status).toBe('completed')
  })

  it('pauses while hidden and marks an unfinished session abandoned on cleanup', async () => {
    storage.tasks.set('task-2', {
      id: 'task-2', status: 'planned', actualMinutes: 0, updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const { result, unmount } = renderHook(() => useAutomaticSession({
      active: true, kind: 'writing', taskId: 'task-2', sourceId: 'draft-1',
    }))
    await advance(121)

    setVisibility('hidden')
    await advance(3_000)
    expect(result.current.elapsedSeconds).toBe(0)

    setVisibility('visible')
    await advance(2_000)
    expect(result.current.elapsedSeconds).toBe(2)

    await act(async () => {
      unmount()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect([...storage.sessions.values()][0]).toMatchObject({ activeSeconds: 2, status: 'abandoned' })
    expect(storage.tasks.get('task-2')).toMatchObject({ actualMinutes: 0, status: 'in-progress' })
  })

  it('keeps counting verified background audio while the document is hidden', async () => {
    const { result, unmount } = renderHook(() => useAutomaticSession({
      active: true, kind: 'listening', sourceId: 'episode-background', countWhileHidden: true,
    }))
    await advance(121)
    setVisibility('hidden')
    await advance(3_000)
    expect(result.current.elapsedSeconds).toBe(3)
    unmount()
  })

  it('attributes actual timer ticks to their Asia/Taipei calendar day', async () => {
    vi.setSystemTime(new Date('2026-08-29T15:59:58.000Z'))
    const { result, unmount } = renderHook(() => useAutomaticSession({ active: true, kind: 'reading' }))
    await advance(121)
    await advance(3_000)
    expect(result.current.elapsedSeconds).toBe(3)

    await act(async () => {
      unmount()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect([...storage.sessions.values()][0]).toMatchObject({
      activeSeconds: 3,
      activeSecondsByDate: { '2026-08-29': 1, '2026-08-30': 2 },
      lastActiveAt: '2026-08-29T16:00:01.120Z',
      status: 'abandoned',
    })
  })

  it('does not move last activity to the next day when cleanup adds no seconds', async () => {
    vi.setSystemTime(new Date('2026-08-29T15:59:30.000Z'))
    const { unmount } = renderHook(() => useAutomaticSession({ active: true, kind: 'reading' }))
    await advance(121)
    await advance(15_000)
    const beforeCleanup = { ...[...storage.sessions.values()][0] }
    expect(beforeCleanup).toMatchObject({
      activeSeconds: 15,
      activeSecondsByDate: { '2026-08-29': 15 },
      lastActiveAt: '2026-08-29T15:59:45.120Z',
    })

    setVisibility('hidden')
    await advance(20_000)
    await act(async () => {
      unmount()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect([...storage.sessions.values()][0]).toMatchObject({
      activeSeconds: 15,
      activeSecondsByDate: { '2026-08-29': 15 },
      lastActiveAt: '2026-08-29T15:59:45.120Z',
      endedAt: '2026-08-29T16:00:05.121Z',
      status: 'abandoned',
    })
  })

  it('does not move last activity to the next day when completion adds no seconds', async () => {
    vi.setSystemTime(new Date('2026-08-29T15:59:30.000Z'))
    const { result, unmount } = renderHook(() => useAutomaticSession({ active: true, kind: 'reading' }))
    await advance(121)
    await advance(15_000)
    setVisibility('hidden')
    await advance(20_000)

    await act(async () => {
      await result.current.complete(0.9)
    })
    expect([...storage.sessions.values()][0]).toMatchObject({
      activeSeconds: 15,
      activeSecondsByDate: { '2026-08-29': 15 },
      lastActiveAt: '2026-08-29T15:59:45.120Z',
      endedAt: '2026-08-29T16:00:05.121Z',
      status: 'completed',
      score: 0.9,
    })
    unmount()
  })

  it('does nothing when inactive and does not complete twice', async () => {
    const inactive = renderHook(() => useAutomaticSession({ active: false, kind: 'reading' }))
    await advance(500)
    await expect(inactive.result.current.complete()).resolves.toBeUndefined()
    expect(storage.sessions).toHaveLength(0)
    inactive.unmount()

    const active = renderHook(() => useAutomaticSession({ active: true, kind: 'listening' }))
    await advance(121)
    await expect(active.result.current.complete()).resolves.toMatch(/^session-/)
    await expect(active.result.current.complete()).resolves.toBeUndefined()
    const completedSession = [...storage.sessions.values()][0]
    expect(completedSession).toMatchObject({ activeSeconds: 1, status: 'completed' })
    expect(Object.values(completedSession.activeSecondsByDate as Record<string, number>)).toEqual([1])
    active.unmount()
  })

  it('starts a fresh session after a completed activity becomes active again', async () => {
    const { result, rerender, unmount } = renderHook(
      ({ active }) => useAutomaticSession({ active, kind: 'listening', sourceId: 'episode-1' }),
      { initialProps: { active: true } },
    )
    await advance(121)
    const firstId = result.current.sessionId
    await advance(6_000)
    await act(async () => {
      await result.current.complete(0.8)
    })

    rerender({ active: false })
    await advance(1)
    expect(result.current.sessionId).toBeUndefined()
    expect(result.current.elapsedSeconds).toBe(6)
    await advance(2_000)
    expect(result.current.elapsedSeconds).toBe(6)

    rerender({ active: true })
    await advance(121)
    expect(result.current.sessionId).toMatch(/^session-/)
    expect(result.current.sessionId).not.toBe(firstId)
    expect(result.current.elapsedSeconds).toBe(0)
    expect(storage.sessions).toHaveLength(2)
    unmount()
  })

  it('does not let an abandoned-session cleanup overwrite a concurrently completed task', async () => {
    storage.tasks.set('task-writing-race', {
      id: 'task-writing-race', weekId: 3, category: 'writing', title: '写作定稿',
      status: 'planned', actualMinutes: 0, updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const { unmount } = renderHook(() => useAutomaticSession({
      active: true, kind: 'writing', taskId: 'task-writing-race', sourceId: 'draft-1',
    }))
    await advance(121)

    let releaseCleanup!: () => void
    const cleanupGate = new Promise<void>((resolve) => { releaseCleanup = resolve })
    taskGetMock.mockImplementationOnce(async (id: string) => {
      const snapshot = { ...storage.tasks.get(id) }
      await cleanupGate
      return snapshot
    })

    unmount()
    await Promise.resolve()
    await completeTaskFromEvidence('task-writing-race')
    expect(storage.tasks.get('task-writing-race')?.status).toBe('completed')

    releaseCleanup()
    await Promise.resolve()
    await Promise.resolve()
    expect(storage.tasks.get('task-writing-race')?.status).toBe('completed')
  })

  it('formats the timer as minutes and zero-padded seconds', () => {
    expect(formatSessionTime(0)).toBe('00:00')
    expect(formatSessionTime(65)).toBe('01:05')
    expect(formatSessionTime(3_661)).toBe('61:01')
  })
})
