import { afterEach, describe, expect, it, vi } from 'vitest'

interface SaveRequest {
  type: 'saveJSON'
  requestId: string
  filename: string
  contents: string
}

describe('macOS save bridge', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/')
    delete window.webkit
    delete window.__parcoursResolveMacSave
    vi.resetModules()
    vi.restoreAllMocks()
  })

  async function loadMacBridge() {
    window.history.replaceState({}, '', '/?platform=macos')
    const postMessage = vi.fn<(message: SaveRequest) => void>()
    window.webkit = { messageHandlers: { parcours: { postMessage } } }
    vi.resetModules()
    const platform = await import('@/lib/platform')
    return { requestMacJSONSave: platform.requestMacJSONSave, postMessage }
  }

  it('waits for macOS to confirm that the file was saved', async () => {
    const { requestMacJSONSave, postMessage } = await loadMacBridge()
    const resultPromise = requestMacJSONSave('archive.json', '{"ok":true}')
    expect(resultPromise).toBeDefined()
    expect(postMessage).toHaveBeenCalledOnce()
    const request = postMessage.mock.calls.at(0)?.[0]
    expect(request).toBeDefined()
    if (!request) throw new Error('macOS save request was not posted')
    expect(request).toMatchObject({ type: 'saveJSON', filename: 'archive.json', contents: '{"ok":true}' })

    window.__parcoursResolveMacSave?.({ requestId: request.requestId, status: 'saved' })

    await expect(resultPromise).resolves.toEqual({ requestId: request.requestId, status: 'saved' })
  })

  it('returns cancellation without pretending that an export succeeded', async () => {
    const { requestMacJSONSave, postMessage } = await loadMacBridge()
    const resultPromise = requestMacJSONSave('archive.json', '{}')
    const request = postMessage.mock.calls.at(0)?.[0]
    if (!request) throw new Error('macOS save request was not posted')

    window.__parcoursResolveMacSave?.({ requestId: request.requestId, status: 'cancelled' })

    await expect(resultPromise).resolves.toEqual({ requestId: request.requestId, status: 'cancelled' })
  })

  it('preserves the native save error for the settings page', async () => {
    const { requestMacJSONSave, postMessage } = await loadMacBridge()
    const resultPromise = requestMacJSONSave('archive.json', '{}')
    const request = postMessage.mock.calls.at(0)?.[0]
    if (!request) throw new Error('macOS save request was not posted')

    window.__parcoursResolveMacSave?.({ requestId: request.requestId, status: 'failed', message: '磁盘已满' })

    await expect(resultPromise).resolves.toEqual({
      requestId: request.requestId,
      status: 'failed',
      message: '磁盘已满',
    })
  })
})
