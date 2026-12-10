import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlindListening } from '../learn/listening'
import { requestListeningQuestions } from './questionsStream'

const material: BlindListening = { source: { id: 'latelier-a1', name: '自编', minutes: 0 }, textbook: 'latelier-a1', media: 'synthetic',
  episode: { id: 'authored', title: '自编音轨', pageUrl: '', audioUrl: '/synthetic.wav', duration: '', publishedAt: '' } }
const result = { questions: [], filtered: true, level: 'A1', transcript: { text: 'Mina est là.', accuracy: 'ocr-verified' } }
const progress = { stage: 'drafting', reasoningEffort: 'high' }
function stream(events: object[], close = true) {
  const bytes = new TextEncoder().encode(events.map((event) => JSON.stringify(event)).join('\n'))
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
    if (close) controller.close()
  } }), { headers: { 'Content-Type': 'application/x-ndjson' } })
}
afterEach(() => vi.unstubAllGlobals())
describe('listening questions stream', () => {
  it('decodes split UTF-8, progress and the final unterminated JSON line', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(stream([{ type: 'progress', progress }, { type: 'result', result }]))
    vi.stubGlobal('fetch', fetch)
    const report = vi.fn(), signal = new AbortController().signal
    expect(await requestListeningQuestions(material, 'high', signal, report)).toEqual(result)
    expect(report).toHaveBeenCalledWith(progress)
    expect(fetch.mock.calls[0][1]?.signal).toBe(signal)
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toMatchObject({ textbook: 'latelier-a1', media: 'synthetic', reasoningEffort: 'high' })
  })
  it('surfaces streamed errors and incomplete streams without accepting a partial result', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(stream([{ type: 'progress', progress }, { type: 'error', error: '自编核对失败' }]))
      .mockResolvedValueOnce(stream([{ type: 'progress', progress }])))
    await expect(requestListeningQuestions(material)).rejects.toThrow('自编核对失败')
    await expect(requestListeningQuestions(material)).rejects.toThrow('连接中断')
  })
  it('does not return a late result after cancellation', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(stream([{ type: 'progress', progress }, { type: 'result', result }])))
    await expect(requestListeningQuestions(material, 'high', controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('accepts existing JSON fixture responses and reports HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(JSON.stringify(result)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: '本机出题失败' }), { status: 502 })))
    expect(await requestListeningQuestions(material)).toEqual(result)
    await expect(requestListeningQuestions(material)).rejects.toThrow('本机出题失败')
  })
})
