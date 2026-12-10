import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { speakFrench, splitFrenchSpeech, stopFrenchSpeech } from '@/legacy/speechPreview'

vi.mock('@/lib/api', () => ({ api: { frenchSpeech: vi.fn() } }))
const preference = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/db/db', () => ({ db: { preferences: preference } }))
const revoke = vi.fn()
const audios: FakeAudio[] = []
class FakeAudio {
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(() => Promise.resolve())
  pause = vi.fn()
  constructor() { audios.push(this) }
}
beforeEach(() => {
  audios.length = 0
  preference.get.mockResolvedValue(undefined)
  vi.mocked(api.frenchSpeech).mockResolvedValue(new Blob(['wave']))
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('URL', Object.assign(class {}, { createObjectURL: vi.fn(() => 'blob:speech'), revokeObjectURL: revoke }))
})
afterEach(() => { stopFrenchSpeech(); vi.unstubAllGlobals(); vi.resetAllMocks() })

describe('French speech playback', () => {
  it.each([undefined, 1, 0.85, 1.15])('uses the saved speed %s, with unprocessed original speed as the default', async (speed) => {
    preference.get.mockResolvedValue(speed === undefined ? undefined : { speechSpeed: speed })
    const pending = speakFrench('Bonjour.')
    await vi.waitFor(() => expect(audios).toHaveLength(1))
    expect(api.frenchSpeech).toHaveBeenCalledWith('Bonjour.', speed ?? 1, expect.any(AbortSignal))
    audios[0].onended?.()
    await pending
  })

  it('preserves all words when splitting a long paragraph into bounded complete sentences', () => {
    const text = 'Je prends le temps de lire cette phrase. '.repeat(40).trim()
    const chunks = splitFrenchSpeech(text)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every(chunk => chunk.length <= 500 && chunk.endsWith('.'))).toBe(true)
    expect(chunks.join(' ')).toBe(text)
    expect(() => splitFrenchSpeech('x'.repeat(501))).toThrow(/分句/)
  })

  it('plays every chunk and cleans up each audio URL', async () => {
    const text = 'Nous allons apprendre ensemble. '.repeat(25).trim()
    const chunks = splitFrenchSpeech(text)
    const pending = speakFrench(text, 0.85)
    for (let i = 0; i < chunks.length; i += 1) {
      await vi.waitFor(() => expect(audios).toHaveLength(i + 1))
      audios[i].onended?.()
    }
    await pending
    expect(vi.mocked(api.frenchSpeech).mock.calls.map(call => call[0])).toEqual(chunks)
    expect(vi.mocked(api.frenchSpeech).mock.calls.every(call => call[1] === 0.85 && call[2] instanceof AbortSignal)).toBe(true)
    expect(revoke).toHaveBeenCalledTimes(chunks.length)
  })

  it('cancels an in-flight synthesis when stop is pressed', async () => {
    let signal: AbortSignal | undefined
    vi.mocked(api.frenchSpeech).mockImplementation((_text, _speed, abort) => {
      signal = abort
      return new Promise((_resolve, reject) => abort?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true }))
    })
    const pending = speakFrench('Bonjour.')
    await vi.waitFor(() => expect(signal).toBeDefined())
    stopFrenchSpeech()
    await pending
    expect(signal?.aborted).toBe(true)
    expect(audios).toHaveLength(0)
  })

  it('ignores late audio from a cancelled generation after a new reading starts', async () => {
    let deliverOld!: (blob: Blob) => void
    vi.mocked(api.frenchSpeech).mockImplementationOnce(() => new Promise(resolve => { deliverOld = resolve }))
    const old = speakFrench('Ancien texte.')
    await vi.waitFor(() => expect(deliverOld).toBeDefined())
    const current = speakFrench('Nouveau texte.')
    await vi.waitFor(() => expect(audios).toHaveLength(1))
    deliverOld(new Blob(['old']))
    await old
    expect(audios).toHaveLength(1)
    audios[0].onended?.()
    await current
  })
})
