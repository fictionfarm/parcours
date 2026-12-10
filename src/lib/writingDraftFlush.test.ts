import { describe, expect, it, vi } from 'vitest'
import { flushWritingDraftWrites, registerWritingDraftFlush } from './writingDraftFlush'

describe('writing draft flush registry', () => {
  it('keeps an unmounted editor write visible to a later backup or quit', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const writer = vi.fn(() => pending)
    const unregister = registerWritingDraftFlush(writer)
    unregister()

    let settled = false
    const flush = flushWritingDraftWrites().then(() => { settled = true })
    await Promise.resolve()
    expect(writer).toHaveBeenCalled()
    expect(settled).toBe(false)

    finish()
    await flush
    expect(settled).toBe(true)
  })

  it('does not clear a detached failed write until a later retry succeeds', async () => {
    let shouldFail = true
    const writer = vi.fn(() => shouldFail
      ? Promise.reject(new Error('storage unavailable'))
      : Promise.resolve())
    registerWritingDraftFlush(writer)()
    await expect(flushWritingDraftWrites()).rejects.toThrow('storage unavailable')

    shouldFail = false
    await expect(flushWritingDraftWrites()).resolves.toBeUndefined()
    expect(writer).toHaveBeenCalledTimes(3)
  })
})
