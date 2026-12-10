import { describe, expect, it, vi } from 'vitest'
import { createNextSpeech } from './nextSpeech'
import type { frenchSpeech } from '../api'

describe('one-sentence local speech prefetch', () => {
  it('reuses a prepared or in-flight sentence and never prefetches more than the requested next one', async () => {
    const blob = new Blob(['audio'])
    let resolve!: (blob: Blob) => void
    const speak = vi.fn<typeof frenchSpeech>().mockImplementationOnce(() => new Promise((r) => { resolve = r }))
    const speech = createNextSpeech(speak)
    speech.prefetch('La suite.', 1)
    speech.prefetch('La suite.', 1)
    const load = speech.load('La suite.', 1)
    expect(speak).toHaveBeenCalledOnce()
    resolve(blob)
    expect(await load).toBe(blob)
    speech.prefetch(undefined, 1)
    expect(speak).toHaveBeenCalledOnce()
  })
  it('silently drops a failed prefetch, retries on demand and never uses the wrong speed', async () => {
    const blob = new Blob(['audio'])
    const speak = vi.fn<typeof frenchSpeech>().mockRejectedValueOnce(new Error('not ready')).mockResolvedValue(blob)
    const speech = createNextSpeech(speak)
    speech.prefetch('La suite.', 1)
    expect(await speech.load('La suite.', 1)).toBe(blob)
    expect(speak).toHaveBeenCalledTimes(2)
    speech.prefetch('Encore.', 1)
    expect(await speech.load('Encore.', 0.85)).toBe(blob)
    expect(speak).toHaveBeenLastCalledWith('Encore.', 0.85, undefined)
    expect(speak.mock.calls[2][2]?.aborted).toBe(true)
  })
  it('cancels unused prefetch on leaving and does not play a canceled in-flight sentence', async () => {
    let resolve!: (blob: Blob) => void
    const speak = vi.fn<typeof frenchSpeech>().mockImplementation(() => new Promise((r) => { resolve = r }))
    const speech = createNextSpeech(speak)
    speech.prefetch('Next.', 1)
    speech.clear()
    expect(speak.mock.calls[0][2]?.aborted).toBe(true)
    speech.prefetch('Later.', 1)
    const controller = new AbortController()
    const load = speech.load('Later.', 1, controller.signal)
    controller.abort()
    resolve(new Blob(['late']))
    await expect(load).rejects.toThrow()
    expect(speak.mock.calls[1][2]?.aborted).toBe(true)
    expect(speak).toHaveBeenCalledTimes(2)
  })
})
