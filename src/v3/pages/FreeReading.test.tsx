import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { learnApi, mainlineApi } from '../api'
import * as free from '../learn/freeReading'
import { LITERATURE } from '../learn/reading'
import type { ReadingInput, ReadingRecord } from '../learn/types'

let read!: (number: number) => void
const saved: ReadingRecord[] = []
beforeEach(() => {
  HTMLElement.prototype.scrollTo = vi.fn()
  HTMLElement.prototype.scrollIntoView = vi.fn()
  saved.length = 0
  vi.spyOn(mainlineApi, 'catalogue').mockResolvedValue([])
  vi.spyOn(free, 'observeFreeReading').mockImplementation((_root, _article, onRead) => { read = onRead; return vi.fn() })
  vi.spyOn(learnApi, 'records').mockResolvedValue({ directory: '/tmp/free-reading-test', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] })
  vi.spyOn(learnApi, 'addReading').mockImplementation((input) => {
    const record = { ...input, at: new Date().toISOString() }
    saved.push(record)
    return Promise.resolve(record)
  })
  window.location.hash = `/library/literature/${LITERATURE[0].id}`
})
afterEach(async () => { await act(async () => { cleanup(); await Promise.resolve() }); vi.restoreAllMocks(); window.location.hash = '' })
const enter = async () => {
  render(<StrictMode><App /></StrictMode>)
  await screen.findByRole('heading', { name: LITERATURE[0].title })
  if (!window.location.hash.includes('source=today')) await waitFor(() => expect(free.observeFreeReading).toHaveBeenCalled())
  return userEvent.setup()
}

describe('free reading persistence through the shell', () => {
  it('saves once on leaving and updates the list from the saved response', async () => {
    const user = await enter()
    expect(learnApi.addReading).not.toHaveBeenCalled()
    act(() => { read(1); read(2) })
    await user.click(screen.getByRole('link', { name: '返回文学' }))
    expect(await within(await screen.findByRole('region', { name: '正在读' })).findByText(`${LITERATURE[0].author} · 第 2 段 / ${LITERATURE[0].paragraphs.length}`)).toBeVisible()
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ kind: 'free', docId: LITERATURE[0].id, from: 1, to: 2 })
  })
  it('retains a failed leaving save, retries it at quit (blocking quit while it still fails), and retries exactly that record', async () => {
    // The leaving save fails, and so does the retry that quit makes on its own.
    vi.mocked(learnApi.addReading).mockRejectedValueOnce(new Error('磁盘暂时不可写。')).mockRejectedValueOnce(new Error('磁盘暂时不可写。'))
    const user = await enter()
    act(() => { read(3) })
    await user.click(screen.getByRole('link', { name: '返回文学' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('自己阅读的进度没有保存上')
    expect(saved).toHaveLength(0)
    await act(async () => { expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'failed', stage: 'draft' }) })
    expect(vi.mocked(learnApi.addReading).mock.calls[1][0]).toEqual(vi.mocked(learnApi.addReading).mock.calls[0][0])
    await user.click(screen.getByRole('button', { name: '重试保存阅读进度' }))
    expect(await within(await screen.findByRole('region', { name: '正在读' })).findByText(`${LITERATURE[0].author} · 第 3 段 / ${LITERATURE[0].paragraphs.length}`)).toBeVisible()
    expect(vi.mocked(learnApi.addReading).mock.calls[2][0]).toEqual(vi.mocked(learnApi.addReading).mock.calls[0][0])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it('lets quit succeed once its own retry of a failed leaving save goes through', async () => {
    vi.mocked(learnApi.addReading).mockRejectedValueOnce(new Error('磁盘暂时不可写。'))
    const user = await enter()
    act(() => { read(3) })
    await user.click(screen.getByRole('link', { name: '返回文学' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('自己阅读的进度没有保存上')
    await act(async () => { expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'saved' }) })
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ kind: 'free', docId: LITERATURE[0].id, to: 3 })
  })
  it('flushes a mounted reader before quit and can continue reading after a canceled quit', async () => {
    const user = await enter()
    act(() => { read(1) })
    await act(async () => { expect(await window.__parcoursPrepareToQuit?.()).toEqual({ status: 'saved' }) })
    expect(saved).toHaveLength(1)
    window.__parcoursCancelQuit?.()
    act(() => { read(2) })
    await user.click(screen.getByRole('link', { name: '返回文学' }))
    expect(await within(await screen.findByRole('region', { name: '正在读' })).findByText(`${LITERATURE[0].author} · 第 2 段 / ${LITERATURE[0].paragraphs.length}`)).toBeVisible()
    expect(saved.map(({ from, to }) => [from, to])).toEqual([[1, 1], [2, 2]])
  })
  it('does not start a free-reading observer for a daily section', async () => {
    window.location.hash += '?source=today'
    const user = await enter()
    expect(free.observeFreeReading).not.toHaveBeenCalled()
    // The main line's reading was opened from 今天, so the way back leads there.
    await user.click(screen.getByRole('link', { name: '返回今天' }))
    expect(learnApi.addReading).not.toHaveBeenCalled()
  })
  it('joins an in-flight quit check and page leave without duplicating the saved record', async () => {
    let finish!: (record: ReadingRecord) => void
    let input!: ReadingInput
    vi.mocked(learnApi.addReading).mockImplementationOnce((value) => { input = value; return new Promise((resolve) => { finish = resolve }) })
    const user = await enter()
    act(() => { read(1) })
    let quitting!: ReturnType<NonNullable<typeof window.__parcoursPrepareToQuit>>
    act(() => { quitting = window.__parcoursPrepareToQuit!() })
    await user.click(screen.getByRole('link', { name: '返回文学' }))
    await act(async () => { finish({ ...input, at: new Date().toISOString() }); await quitting })
    expect(learnApi.addReading).toHaveBeenCalledOnce()
    expect(await within(await screen.findByRole('region', { name: '正在读' })).findByText(`${LITERATURE[0].author} · 第 1 段 / ${LITERATURE[0].paragraphs.length}`)).toBeVisible()
  })
})
