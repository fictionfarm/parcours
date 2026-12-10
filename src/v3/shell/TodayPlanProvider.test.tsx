import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TodayPlanProvider } from './TodayPlanProvider'
import { useTodayPlan } from '../learn/useTodayPlan'
import { RecordsContext } from '../learn/recordsContext'
import { emptyRecords, fixtureBook } from '../../learn/mainlineFixture'
import { acfleApi, mainlineApi, booksApi } from '../api'
import { acfleCache, prefetchAcfle } from '../learn/acfle'
import { booksCache, prefetchBooks } from '../learn/books'
import authoredBooks from '../../../server/books/fixtures/mainline.json'
import type { BookItem } from '@/learn/books.mjs'
import authored from '../../../server/acfle/fixtures/mainline.json'
import type { AcfleItem } from '@/learn/acfle.mjs'
import type { LearnRecords } from '../learn/types'

beforeEach(() => { acfleCache.clear(); booksCache.clear(); vi.spyOn(booksApi, 'exercises').mockResolvedValue([]) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); acfleCache.clear(); booksCache.clear() })
function Status() {
  const plan = useTodayPlan()
  return <p>{plan.error ?? (plan.ready ? plan.tasks[1]?.description ?? '已加载' : '正在加载')}</p>
}
function content(records: LearnRecords) {
  return <RecordsContext.Provider value={{ records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }}>
    <TodayPlanProvider><Status /></TodayPlanProvider>
  </RecordsContext.Provider>
}
it('waits for reviewed questions before exposing a selectable plan, then serves updates from cache', async () => {
  vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue([fixtureBook('latelier-a1', ['0'])])
  let finish!: (items: AcfleItem[]) => void
  const fetch = vi.spyOn(acfleApi, 'exercises').mockReturnValue(new Promise((resolve) => { finish = resolve }))
  const records = emptyRecords(), view = render(content(records))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('latelier-a1', '0'))
  expect(screen.getByText('正在加载')).toBeVisible()
  finish(authored as AcfleItem[])
  expect(await screen.findByText('这一轮：本单元 10 题 · 到期复习 0 题')).toBeVisible()
  view.rerender(content({ ...records, flags: [] }))
  expect(fetch).toHaveBeenCalledOnce()
})
it('deduplicates concurrent prefetches, and failed requests remain retryable', async () => {
  const fetch = vi.spyOn(acfleApi, 'exercises').mockRejectedValueOnce(new Error('读取失败')).mockResolvedValue(authored as AcfleItem[])
  const first = prefetchAcfle('latelier-a1', '1'), second = prefetchAcfle('latelier-a1', '1')
  expect(first).toBe(second)
  await expect(first).rejects.toThrow('读取失败')
  expect(acfleCache.has('latelier-a1', '1')).toBe(false)
  await prefetchAcfle('latelier-a1', '1')
  await prefetchAcfle('latelier-a1', '1')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('keeps the plan unavailable on a books read failure and allows a later retry', async () => {
  vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue([fixtureBook('latelier-a1', ['0'])])
  vi.spyOn(acfleApi, 'exercises').mockResolvedValue([])
  vi.mocked(booksApi.exercises).mockRejectedValueOnce(new Error('练习书读取失败')).mockResolvedValue(authoredBooks as BookItem[])
  render(content(emptyRecords()))
  expect(await screen.findByText('练习书读取失败')).toBeVisible()
  expect(booksCache.has('latelier-a1', '0')).toBe(false)
  const first = prefetchBooks('latelier-a1', '0'), second = prefetchBooks('latelier-a1', '0')
  expect(first).toBe(second)
  await first
  expect(booksCache.has('latelier-a1', '0')).toBe(true)
  expect(booksApi.exercises).toHaveBeenCalledTimes(2)
})
