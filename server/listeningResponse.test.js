// @vitest-environment node
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { listeningResponse } from './listeningResponse.mjs'

function fixture(streaming = true) {
  const request = { headers: { accept: streaming ? 'application/x-ndjson' : 'application/json' } }
  const response = Object.assign(new EventEmitter(), { writableEnded: false, writeHead: vi.fn(), write: vi.fn(), end: vi.fn() })
  response.end.mockImplementation(() => { response.writableEnded = true; response.emit('close') })
  return { request, response }
}
describe('listening progress response', () => {
  it('stays under way until a detached run is over, even after the page left (an export or a restore waits for it)', async () => {
    const { request, response } = fixture()
    let complete
    let settled = false
    const pending = listeningResponse(request, response, () => new Promise((resolve) => { complete = resolve }), { detached: true }).then(() => { settled = true })
    response.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 10))
    // index.mjs counts the request's promise in writeActivity: it is not over while the run may still write.
    expect(settled).toBe(false)
    complete({ questions: [] }); await pending
    expect(settled).toBe(true)
  })
  it('delivers progress before generation completes and ends with the result', async () => {
    const { request, response } = fixture()
    const result = { questions: [], filtered: true }
    let complete
    const pending = listeningResponse(request, response, async ({ onProgress }) => {
      onProgress({ stage: 'drafting', reasoningEffort: 'high' })
      return new Promise((resolve) => { complete = resolve })
    })
    expect(response.write.mock.calls.map(([s]) => JSON.parse(s))).toEqual([{ type: 'progress', progress: { stage: 'drafting', reasoningEffort: 'high' } }])
    expect(response.end).not.toHaveBeenCalled()
    complete(result); await pending
    expect(JSON.parse(response.write.mock.lastCall[0])).toEqual({ type: 'result', result })
    expect(response.writableEnded).toBe(true)
    expect(response.listenerCount('close')).toBe(0)
  })
  it('sends errors through an already-started stream and preserves JSON errors for older clients', async () => {
    const stream = fixture(), json = fixture(false)
    const run = async () => { throw new Error('自编核对失败') }
    await listeningResponse(stream.request, stream.response, run)
    expect(JSON.parse(stream.response.write.mock.lastCall[0])).toEqual({ type: 'error', error: '自编核对失败' })
    await expect(listeningResponse(json.request, json.response, run)).rejects.toThrow('自编核对失败')
    expect(json.response.listenerCount('close')).toBe(0)
  })
  it('keeps unrelated material requests cancellable on disconnect and never sends a late result', async () => {
    const { request, response } = fixture()
    await listeningResponse(request, response, async ({ signal, onProgress }) => {
      response.emit('close')
      expect(signal.aborted).toBe(true)
      onProgress({ stage: 'saving' })
      return { questions: [] }
    })
    expect(response.write).not.toHaveBeenCalled()
    expect(response.end).not.toHaveBeenCalled()
  })
  it('keeps ordinary JSON clients compatible', async () => {
    const { request, response } = fixture(false), result = { questions: [], listenOnly: true }
    await listeningResponse(request, response, async ({ onProgress }) => { expect(onProgress).toBeUndefined(); return result })
    expect(JSON.parse(response.end.mock.lastCall[0])).toEqual(result)
  })
})
