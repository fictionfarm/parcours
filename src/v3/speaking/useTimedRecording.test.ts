import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startSpeechRecorder, type RecordedSpeech, type SpeechRecorder } from './recorder'
import { useTimedRecording } from './useTimedRecording'

vi.mock('./recorder', () => ({ startSpeechRecorder: vi.fn() }))
const audio: RecordedSpeech = { wav: new Blob(['wav']), playback: new Blob(['pcm']), durationMs: 1000, metrics: { durationMs: 1000, voicedMs: 0, pauseCount: 0, pauseRatio: 0 } }
const stop = vi.fn<SpeechRecorder['stop']>()
const cancel = vi.fn<SpeechRecorder['cancel']>()
let recorder: SpeechRecorder
beforeEach(() => {
  vi.useFakeTimers()
  recorder = { stop: stop.mockReset().mockResolvedValue(audio), cancel: cancel.mockReset(), level: () => 0 }
  vi.mocked(startSpeechRecorder).mockReset().mockResolvedValue(recorder)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('session-only recording timer', () => {
  it.each([60, 180, 240])('automatically stops at %i seconds and completes exactly once', async (maximum) => {
    const done = vi.fn()
    const { result } = renderHook(() => useTimedRecording(maximum, done))
    await act(() => result.current.start())
    expect(startSpeechRecorder).toHaveBeenCalledWith(maximum, expect.any(AbortSignal))
    await act(() => vi.advanceTimersByTimeAsync(maximum * 1000 + 500))
    expect(result.current.running).toBe(false)
    expect(done).toHaveBeenCalledExactlyOnceWith({ seconds: maximum, audio })
    await act(() => result.current.stop())
    expect(stop).toHaveBeenCalledOnce()
  })
  it('can time without touching the microphone and uses actual early-finish time', async () => {
    const done = vi.fn()
    const { result } = renderHook(() => useTimedRecording(240, done))
    await act(() => result.current.start(false))
    await act(() => vi.advanceTimersByTimeAsync(12500))
    await act(() => result.current.stop())
    expect(done).toHaveBeenCalledExactlyOnceWith({ seconds: 12.5, audio: undefined })
    expect(startSpeechRecorder).not.toHaveBeenCalled()
  })
  it('cancels an active stream on unmount without calling complete', async () => {
    const done = vi.fn()
    const { result, unmount } = renderHook(() => useTimedRecording(60, done))
    await act(() => result.current.start())
    unmount()
    expect(cancel).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60000)
    expect(done).not.toHaveBeenCalled()
  })
  it('releases a microphone granted after navigation and blocks repeated permission requests', async () => {
    let grant!: (recorder: SpeechRecorder) => void
    vi.mocked(startSpeechRecorder).mockImplementation(() => new Promise((resolve) => { grant = resolve }))
    const done = vi.fn()
    const { result, unmount } = renderHook(() => useTimedRecording(60, done))
    let pending!: Promise<void>
    act(() => { pending = result.current.start(); void result.current.start() })
    expect(startSpeechRecorder).toHaveBeenCalledOnce()
    const signal = vi.mocked(startSpeechRecorder).mock.calls[0][1]
    unmount()
    expect(signal?.aborted).toBe(true)
    await act(async () => { grant(recorder); await pending })
    expect(cancel).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
  })
  it('keeps permission errors visible and allows retry', async () => {
    vi.mocked(startSpeechRecorder).mockRejectedValueOnce(new Error('麦克风权限被拒绝。'))
    const { result } = renderHook(() => useTimedRecording(60, vi.fn()))
    await act(() => result.current.start())
    expect(result.current.error).toBe('麦克风权限被拒绝。')
    expect(result.current.running).toBe(false)
    await act(() => result.current.start())
    expect(result.current.error).toBeUndefined()
    expect(result.current.running).toBe(true)
  })
  it('ends a pending microphone request at 15 seconds and cancels a late grant', async () => {
    let grant!: (recorder: SpeechRecorder) => void
    vi.mocked(startSpeechRecorder).mockImplementation(() => new Promise((resolve) => { grant = resolve }))
    const done = vi.fn()
    const { result } = renderHook(() => useTimedRecording(60, done))
    let pending!: Promise<void>
    act(() => { pending = result.current.start() })
    const signal = vi.mocked(startSpeechRecorder).mock.calls[0][1]
    await act(() => vi.advanceTimersByTimeAsync(14999))
    expect(result.current.busy).toBe(true)
    expect(result.current.timedOut).toBe(false)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(result.current.busy).toBe(false)
    expect(result.current.timedOut).toBe(true)
    expect(signal?.aborted).toBe(true)
    await act(async () => { grant(recorder); await pending })
    expect(cancel).toHaveBeenCalledOnce()
    expect(result.current.running).toBe(false)
    expect(result.current.timedOut).toBe(true)
    expect(done).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does not let a late rejection from the timed-out request unlock a retry', async () => {
    let rejectOld!: (reason: Error) => void
    let grantNew!: (recorder: SpeechRecorder) => void
    vi.mocked(startSpeechRecorder)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject }))
      .mockImplementationOnce(() => new Promise((resolve) => { grantNew = resolve }))
    const { result } = renderHook(() => useTimedRecording(60, vi.fn()))
    let old!: Promise<void>, retry!: Promise<void>
    act(() => { old = result.current.start() })
    await act(() => vi.advanceTimersByTimeAsync(15000))
    act(() => { retry = result.current.start() })
    await act(async () => { rejectOld(new Error('late denial')); await old })
    expect(result.current.busy).toBe(true)
    expect(result.current.error).toBeUndefined()
    expect(result.current.timedOut).toBe(false)
    await act(() => result.current.start())
    expect(startSpeechRecorder).toHaveBeenCalledTimes(2)
    await act(async () => { grantNew(recorder); await retry })
    await act(() => vi.advanceTimersByTimeAsync(15000))
    expect(result.current.running).toBe(true)
    expect(result.current.timedOut).toBe(false)
  })
})
