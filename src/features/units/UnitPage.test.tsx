import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { db } from '@/db/db'
import { lessonContentFor } from '@/data/lessonContent'
import { useLessonStudy } from '@/legacy/useArchiveLessonStudy'
import { flushLessonStudyWrites } from '@/lib/lessonStudyPersistence'

afterEach(async () => { cleanup(); await flushLessonStudyWrites(); await db.lessonStudies.clear(); await db.tasks.clear(); sessionStorage.clear() })

it('returns from formal practice to the same guided answer, feedback and reading position without completing its task', async () => {
  const lesson = lessonContentFor('grammar-week-21')!, id = lesson.activities[1].id
  await db.tasks.put({ id: 'task-w21-grammar', weekId: 21, category: 'grammar', title: 'grammar', required: true,
    plannedMinutes: 30, actualMinutes: 0, scheduledDate: '2026-09-05', status: 'planned', updatedAt: '2026-09-05T00:00:00Z' })
  const first = renderHook(() => useLessonStudy(lesson))
  await waitFor(() => expect(first.result.current.loading).toBe(false))
  act(() => first.result.current.update((state) => ({ ...state, phase: 2, activityIndex: 1, sourceStart: 1,
    answers: { [id]: 'attendais / est arrivé' }, checked: { [id]: true } })))
  await waitFor(() => expect(first.result.current.saveStatus).toBe('saved'))
  first.unmount()
  const second = renderHook(() => useLessonStudy(lesson))
  await waitFor(() => expect(second.result.current.loading).toBe(false))
  expect(second.result.current.study).toMatchObject({ phase: 2, activityIndex: 1, sourceStart: 1,
    answers: { [id]: 'attendais / est arrivé' }, checked: { [id]: true } })
  expect((await db.tasks.get('task-w21-grammar'))?.status).toBe('planned')
})
