import { afterEach, describe, expect, it, vi } from 'vitest'
import { installSpeakingMedia } from '../../../tests/e2e/support/speakingMedia'

afterEach(() => { vi.unstubAllGlobals() })
describe('speaking browser test microphone', () => {
  it('rejects the denial scenario through the real recorder API boundary instead of silently keeping a granted mock', async () => {
    const context = vi.fn()
    const mediaDevices = { getUserMedia: vi.fn() }
    const fakeWindow = { AudioContext: context }
    vi.stubGlobal('window', fakeWindow)
    vi.stubGlobal('navigator', { mediaDevices })
    vi.stubGlobal('AudioContext', context)
    vi.stubGlobal('URL', { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() })
    vi.stubGlobal('HTMLMediaElement', class { play() { return Promise.resolve() } pause() { /* mock */ } })
    installSpeakingMedia()
    expect(Object.getOwnPropertyDescriptor(mediaDevices, 'getUserMedia')?.writable).toBe(true)
    window.__speakingMedia.denied = true
    await expect(mediaDevices.getUserMedia()).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(window.__speakingMedia.requests).toBe(1)
    expect(window.__speakingMedia.deniedRequests).toBe(1)
    expect(window.__speakingMedia.snapshot()).toEqual({ contexts: 0, tracks: 0, urls: 0 })
    expect(context).not.toHaveBeenCalled()
  })
})
