import { afterEach, describe, expect, it, vi } from 'vitest'
import { importFrhelper } from './importStream'

const report = { added: 40, merged: 0, skipped: 0, fallback: 0, totalBatches: 2, completedBatches: [1], failedBatches: [] }
const progress = { batch: 1, totalBatches: 2, phase: 'saved', report }
function stream(events: object[], close = true) {
  const bytes = new TextEncoder().encode(events.map((event) => JSON.stringify(event)).join('\n') + '\n')
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    // Deliberately split UTF-8 characters and JSON lines across chunks.
    for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7))
    if (close) controller.close()
  } }), { headers: { 'Content-Type': 'application/x-ndjson' } })
}
afterEach(() => vi.unstubAllGlobals())

describe('word import stream', () => {
  it('reads chunked progress and results, propagates selected batches and cancellation signal', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(stream([{ type: 'progress', progress }, { type: 'result', result: report }]))
    vi.stubGlobal('fetch', fetch)
    const onProgress = vi.fn()
    const signal = new AbortController().signal
    expect(await importFrhelper('自编 CSV', { signal, batches: [2], onProgress })).toEqual(report)
    expect(onProgress).toHaveBeenCalledWith(progress)
    expect(fetch.mock.calls[0][1]?.signal).toBe(signal)
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({ csv: '自编 CSV', batches: [2] })
  })
  it('retains delivered progress when a later error or interrupted stream prevents completion', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(stream([{ type: 'progress', progress }, { type: 'error', error: '这一批没有保存上。' }]))
      .mockResolvedValueOnce(stream([{ type: 'progress', progress }]))
    vi.stubGlobal('fetch', fetch)
    const onProgress = vi.fn()
    await expect(importFrhelper('test', { onProgress })).rejects.toThrow('这一批没有保存上')
    expect(onProgress).toHaveBeenCalledWith(progress)
    await expect(importFrhelper('test')).rejects.toThrow('连接中断')
  })
  it('stops reading on cancellation and never reports a completed result', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(stream([{ type: 'progress', progress }], false)))
    await expect(importFrhelper('test', { signal: controller.signal, onProgress: () => controller.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
