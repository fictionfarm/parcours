import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodexRetiredError, explainParagraph } from './api'

afterEach(() => { vi.unstubAllGlobals() })

describe('explanation provider status and generation', () => {
  it('announces the saved provider before waiting for generation, using one cancellation signal', async () => {
    const status = { provider: 'claude', cacheKey: 'b'.repeat(64) }
    const answer = { ...status, meaningZh: '他来了。', notes: [] }
    let finish!: (response: Response) => void
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(status))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    vi.stubGlobal('fetch', fetch)
    const onProvider = vi.fn()
    const signal = new AbortController().signal
    const pending = explainParagraph('Il vient.', 'Titre', signal, onProvider)
    await vi.waitFor(() => expect(onProvider).toHaveBeenCalledWith('claude', undefined))
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/reading/explain/status', '/api/reading/explain'])
    expect(fetch.mock.calls.every(([, init]) => init?.signal === signal)).toBe(true)
    expect(JSON.parse(fetch.mock.calls[1][1]?.body as string)).toEqual({ text: 'Il vient.', context: 'Titre' })
    finish(Response.json(answer))
    expect(await pending).toEqual(answer)
  })
  it('sends nothing when a marked paragraph would be redone by Codex, which is no longer offered', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ provider: 'codex', cacheKey: 'b'.repeat(64), redo: true }))
    vi.stubGlobal('fetch', fetch)
    const onProvider = vi.fn()
    await expect(explainParagraph('Il vient.', 'Titre', undefined, onProvider)).rejects.toBeInstanceOf(CodexRetiredError)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/reading/explain/status'])
    expect(onProvider).not.toHaveBeenCalled()
  })
  it('does not generate when local provider status cannot be read', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ error: '标记记录读取失败。' }, { status: 500 }))
    vi.stubGlobal('fetch', fetch)
    await expect(explainParagraph('Il vient.', 'Titre')).rejects.toThrow('标记记录读取失败')
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('does not start generation or update provider state after leaving during the status request', async () => {
    const controller = new AbortController()
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => {
      controller.abort()
      return Promise.resolve(Response.json({ provider: 'claude', cacheKey: 'b'.repeat(64) }))
    })
    vi.stubGlobal('fetch', fetch)
    const onProvider = vi.fn()
    await expect(explainParagraph('Il vient.', 'Titre', controller.signal, onProvider)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(onProvider).not.toHaveBeenCalled()
  })
})

describe('speaking local API boundaries', () => {
  it('posts WAVE directly only to local transcription and sends confirmed text as JSON to debate', async () => {
    const { speakingApi } = await import('./api')
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => Promise.resolve(Response.json({ text: 'Oui.' })))
    vi.stubGlobal('fetch', fetch)
    const wav = new Blob(['RIFF'], { type: 'audio/wav' })
    const signal = new AbortController().signal
    await speakingApi.transcribe(wav, signal)
    expect(fetch.mock.calls[0]).toEqual(['/api/speaking/transcribe', { method: 'POST', body: wav, signal, headers: { 'Content-Type': 'audio/wav' } }])
    await speakingApi.debate('Matériel', 'Pourquoi ?', 'Texte confirmé.', signal)
    const [url, init] = fetch.mock.calls[1]
    expect(url).toBe('/api/speaking/debate')
    expect(init?.signal).toBe(signal)
    expect(JSON.parse(init?.body as string)).toEqual({ document: 'Matériel', question: 'Pourquoi ?', transcript: 'Texte confirmé.' })
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
  })
})
