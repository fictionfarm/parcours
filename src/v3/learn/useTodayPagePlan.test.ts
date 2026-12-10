import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { mainlineApi } from '../api'
import { useTodayPagePlan } from './useTodayPagePlan'

vi.mock('../api', () => ({ mainlineApi: { start: vi.fn(), sync: vi.fn() } }))
const reload = vi.fn(), addMainlineEvent = vi.fn()
vi.mock('./recordsContext', () => ({ useRecords: () => ({ reload, addMainlineEvent }) }))
const sourceRef = { kind: 'textbook', id: 'latelier-a1', unit: '0', label: 'Livre inventé' }
vi.mock('./useTodayPlan', () => ({ useTodayPlan: () => ({ ready: true, today: '2026-11-05', records: { mainline: [{ type: 'core-complete', sessionId: 'core-1', at: '2026-11-05T11:00:00.000Z' }] },
  model: { current: { sourceRef }, candidates: { reviewIds: ['xx'], itemIds: [] }, core: { sessionId: 'core-1', complete: true } } }) }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('puts a started extra session into the records before the session page opens (QA 21b)', async () => {
  const focus = { line: 'focus', kind: 'grammar', activityId: 'extra-1:focus', sourceRef, pages: [], media: [], reviewIds: ['yy'], itemIds: [] }
  const saved = { type: 'session-started', sessionId: 'extra-1', at: '2026-11-05T12:00:00.000Z', mode: 'extra', tasks: [focus] }
  vi.mocked(mainlineApi.start).mockResolvedValue(saved as never)
  const { result } = renderHook(() => useTodayPagePlan())
  let to: string | undefined
  await act(async () => { to = await result.current.startExtra('focus') })
  expect(addMainlineEvent).toHaveBeenCalledWith(saved)
  expect(addMainlineEvent.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0])
  expect(to).toContain('extra-1%3Afocus')
})
