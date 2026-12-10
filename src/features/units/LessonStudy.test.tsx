import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { db } from '@/db/db'
import { flushLessonStudyWrites, loadLessonStudy } from '@/lib/lessonStudyPersistence'
import { lessonContentFor, type LessonContent } from '@/data/lessonContent'
import { useLessonStudy } from '@/legacy/useArchiveLessonStudy'
import { initialLessonStudyState } from './lessonStudyState'

afterEach(async () => { cleanup(); vi.restoreAllMocks(); await flushLessonStudyWrites(); await db.lessonStudies.clear(); await db.tasks.clear(); sessionStorage.clear() })
async function open(lesson: LessonContent) {
  const hook = renderHook(() => useLessonStudy(lesson))
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  return hook
}

it('migrates an existing window draft once and prefers later durable input over that stale cache', async () => {
  const lesson = lessonContentFor('grammar-week-22')!, id = lesson.activities[1].id
  const key = `parcours.lesson.ui.1.${lesson.unitId}`
  sessionStorage.setItem(key, JSON.stringify({ ...initialLessonStudyState(lesson), phase: 2, activityIndex: 1, expanded: true,
    answers: { [id]: 'J’avais' }, checked: { [id]: false } }))
  const first = await open(lesson)
  expect(first.result.current.study.answers[id]).toBe('J’avais')
  act(() => first.result.current.update((state) => ({ ...state, answers: { [id]: 'J’avais oublié' } })))
  await waitFor(() => expect(first.result.current.saveStatus).toBe('saved'))
  first.unmount()
  const second = await open(lesson)
  expect(second.result.current.study.answers[id]).toBe('J’avais oublié')
  expect(await db.lessonStudies.count()).toBe(1)
})

it('restores an unfinished answer and then its checked feedback after the window cache is gone', async () => {
  const lesson = lessonContentFor('grammar-week-22')!, id = lesson.activities[1].id
  const first = await open(lesson)
  act(() => first.result.current.update((state) => ({ ...state, phase: 2, activityIndex: 1, sourceStart: 1, answers: { [id]: 'J’avais oublié' } })))
  await waitFor(() => expect(first.result.current.saveStatus).toBe('saved'))
  first.unmount(); sessionStorage.clear()
  const second = await open(lesson)
  expect(second.result.current.study).toMatchObject({ phase: 2, activityIndex: 1, sourceStart: 1, answers: { [id]: 'J’avais oublié' } })
  expect(second.result.current.study.checked[id]).toBeUndefined()
  act(() => second.result.current.update((state) => ({ ...state, answers: { [id]: 'J’avais oublié l’horaire.' }, checked: { [id]: true } })))
  await waitFor(() => expect(second.result.current.saveStatus).toBe('saved'))
  second.unmount(); sessionStorage.clear()
  const third = await open(lesson)
  expect(third.result.current.study).toMatchObject({ answers: { [id]: 'J’avais oublié l’horaire.' }, checked: { [id]: true } })
})

it('keeps failed input visible and retries saving without replacing it with an older response', async () => {
  const lesson = lessonContentFor('grammar-week-22')!, id = lesson.activities[1].id
  const hook = await open(lesson)
  const write = vi.spyOn(db.lessonStudies, 'put').mockRejectedValue(new Error('unavailable'))
  act(() => hook.result.current.update((state) => ({ ...state, answers: { [id]: 'Mon brouillon' } })))
  await waitFor(() => expect(hook.result.current.saveStatus).toBe('error'))
  expect(hook.result.current.study.answers[id]).toBe('Mon brouillon')
  write.mockRestore()
  await act(() => hook.result.current.retrySave())
  expect(hook.result.current.saveStatus).toBe('saved')
  expect((await loadLessonStudy(lesson))?.answers[id]).toBe('Mon brouillon')
})

it('does not open an empty editor over unreadable stored work and allows a read retry', async () => {
  const lesson = lessonContentFor('grammar-week-22')!
  vi.spyOn(db.lessonStudies, 'where').mockImplementationOnce(() => { throw new Error('read unavailable') })
  const hook = await open(lesson)
  expect(hook.result.current.loadError).toBe(true)
  act(() => hook.result.current.update((state) => ({ ...state, answers: { [lesson.activities[1].id]: 'must not overwrite' } })))
  expect(await db.lessonStudies.count()).toBe(0)
  act(() => hook.result.current.retryLoad())
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  expect(hook.result.current.loadError).toBe(false)
  expect(await db.lessonStudies.count()).toBe(0)
})

it('starts changed content without old feedback, preserves the old draft and ignores a corrupt window cache', async () => {
  const lesson = lessonContentFor('grammar-week-3')!, id = lesson.activities[0].id
  const first = await open(lesson)
  act(() => first.result.current.update((state) => ({ ...state, phase: 2, answers: { [id]: 'Elle a vingt ans.' }, checked: { [id]: true } })))
  await waitFor(() => expect(first.result.current.saveStatus).toBe('saved'))
  first.unmount()
  const revised = structuredClone(lesson); revised.activities[0].explanation = '更新后的教学说明。'
  const second = await open(revised)
  expect(second.result.current.study).toMatchObject({ phase: 0, answers: {}, checked: {} })
  second.unmount()
  expect((await loadLessonStudy(lesson))?.checked[id]).toBe(true)
  const fresh = lessonContentFor('grammar-week-4')!
  sessionStorage.setItem(`parcours.lesson.ui.1.${fresh.unitId}`, JSON.stringify({ revision: JSON.stringify(fresh), phase: 9 }))
  const third = await open(fresh)
  expect(third.result.current.study).toEqual(initialLessonStudyState(fresh))
})
