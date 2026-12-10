import { afterEach, expect, it, vi } from 'vitest'
import { requestMaterialQuestions } from './questionsStream'
const input = { kind: 'cahiers' as const, id: 'article-invented' }
afterEach(() => vi.unstubAllGlobals())
it('sends identifiers only, decodes split UTF-8 progress/results, and separates cache lookup', async () => {
  const bytes = new TextEncoder().encode(`${JSON.stringify({ type: 'progress', progress: { stage: 'checking' } })}\n${JSON.stringify({ type: 'result', result: { status: 'empty', material: { label: '自编' } } })}\n`)
  const fetcher = vi.fn(() => Promise.resolve(new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.slice(0, 7)); controller.enqueue(bytes.slice(7)); controller.close() } }), { headers: { 'content-type': 'application/x-ndjson' } })))
  vi.stubGlobal('fetch', fetcher)
  const progress = vi.fn()
  expect(await requestMaterialQuestions(input, true, undefined, progress)).toMatchObject({ status: 'empty' })
  expect(fetcher.mock.calls[0]).toEqual(['/api/material-questions/cache', expect.objectContaining({ body: JSON.stringify(input) })])
  expect(progress).toHaveBeenCalledWith({ stage: 'checking' })
})
it('rejects truncated streams and provider errors', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"type":"progress","progress":{"stage":"drafting"}}\n', { headers: { 'content-type': 'application/x-ndjson' } }))
    .mockResolvedValueOnce(new Response('{"type":"error","error":"请重试核对"}\n', { headers: { 'content-type': 'application/x-ndjson' } }))
  vi.stubGlobal('fetch', fetcher)
  await expect(requestMaterialQuestions(input)).rejects.toThrow('连接中断')
  await expect(requestMaterialQuestions(input)).rejects.toThrow('请重试核对')
})
