import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ListeningPreparation } from './ListeningPreparation'

beforeEach(() => vi.useFakeTimers())
afterEach(() => { cleanup(); vi.useRealTimers() })
describe('listening preparation estimates', () => {
  it('restores the server start time immediately after remount instead of waiting from zero', () => {
    const progress = { stage: 'drafting' as const, startedAt: Date.now() - 65_000 }
    const first = render(<ListeningPreparation progress={progress} onListenOnly={vi.fn()} />)
    expect(screen.getByRole('timer')).toHaveTextContent('已等待 65 秒')
    first.unmount(); act(() => { vi.advanceTimersByTime(5000) })
    render(<ListeningPreparation progress={progress} onListenOnly={vi.fn()} />)
    expect(screen.getByRole('timer')).toHaveTextContent('已等待 70 秒')
  })
  it.each([['low', 1], ['medium', 2], ['high', 3], ['xhigh', 5], ['max', 7], ['ultra', 10], [undefined, 1]] as const)(
    'shows the %s estimate and elapsed seconds independently of audio', (effort, minutes) => {
      render(<ListeningPreparation effort={effort} onListenOnly={vi.fn()} />)
      expect(screen.getByRole('status')).toHaveTextContent(`预计约 ${minutes} 分钟`)
      expect(screen.getByRole('timer')).toHaveTextContent('已等待 0 秒')
      act(() => { vi.advanceTimersByTime(7000) })
      expect(screen.getByRole('timer')).toHaveTextContent('已等待 7 秒')
    })
  it('uses the server effort, preserves elapsed time across stages, and offers listening only after twice the estimate', () => {
    const listen = vi.fn()
    const { rerender, unmount } = render(<ListeningPreparation effort="low" progress={{ stage: 'drafting', reasoningEffort: 'high' }} onListenOnly={listen} />)
    expect(screen.getByRole('status')).toHaveTextContent('起草题目…按当前推理强度，预计约 3 分钟')
    act(() => { vi.advanceTimersByTime(360_000) })
    expect(screen.queryByRole('button', { name: '先只听' })).toBeNull()
    rerender(<ListeningPreparation effort="low" progress={{ stage: 'filtering', reasoningEffort: 'high' }} onListenOnly={listen} />)
    expect(screen.getByRole('status')).toHaveTextContent('盲猜过滤')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('timer')).toHaveTextContent('已等待 361 秒')
    expect(screen.getByText(/比平常慢/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '先只听' }))
    expect(listen).toHaveBeenCalledOnce()
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
