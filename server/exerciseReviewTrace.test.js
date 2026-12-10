import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { appendFile } from 'node:fs/promises'
import { exerciseReviewTrace } from './exerciseReviewTrace.mjs'

vi.mock('node:fs/promises', () => {
  const appendFile = vi.fn()
  return { appendFile, default: { appendFile } }
})
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-18T05:00:00Z')) })
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

it('does not open a diagnostic file unless a local directory was explicitly configured', async () => {
  await exerciseReviewTrace('')({ event: 'input' })
  expect(appendFile).not.toHaveBeenCalled()
})

it('serializes overlapping events and records their invocation order in one private JSONL file', async () => {
  const first = deferred(), second = deferred()
  vi.mocked(appendFile).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const trace = exerciseReviewTrace('/explicit-local-review')
  const input = trace({ event: 'input' })
  const request = trace({ event: 'audit-request' })
  expect(appendFile).toHaveBeenCalledTimes(1)
  first.resolve()
  await input
  expect(appendFile).toHaveBeenCalledTimes(2)
  const calls = vi.mocked(appendFile).mock.calls
  expect(calls[0][0]).toBe(calls[1][0])
  expect(calls[0][0]).toMatch(/^\/explicit-local-review\/exercise-review-[a-f0-9-]+\.jsonl$/)
  expect(calls.map((call) => JSON.parse(call[1]))).toEqual([
    { event: 'input', observedAt: '2026-09-18T05:00:00.000Z', traceSequence: 1 },
    { event: 'audit-request', observedAt: '2026-09-18T05:00:00.000Z', traceSequence: 2 },
  ])
  expect(calls.every((call) => call[1].endsWith('\n') && call[2].mode === 0o600)).toBe(true)
  second.resolve()
  await request
})

it('releases all callers within 100ms when appendFile never settles, aborts and permanently disables that trace', async () => {
  const stalled = deferred()
  vi.mocked(appendFile).mockReturnValue(stalled.promise)
  const trace = exerciseReviewTrace('/explicit-local-review')
  let released = 0
  const first = trace({ event: 'input' }).then(() => { released += 1 })
  const queued = trace({ event: 'audit-request' }).then(() => { released += 1 })
  await vi.advanceTimersByTimeAsync(99)
  expect(released).toBe(0)
  await vi.advanceTimersByTimeAsync(1)
  await Promise.all([first, queued])
  expect(released).toBe(2)
  expect(vi.mocked(appendFile).mock.calls[0][2].signal.aborted).toBe(true)
  await trace({ event: 'accepted' })
  expect(appendFile).toHaveBeenCalledTimes(1)
  stalled.resolve()
  await stalled.promise
  await trace({ event: 'late-event' })
  expect(appendFile).toHaveBeenCalledTimes(1)
})

it('counts time waiting behind another event toward the same 100ms bound', async () => {
  const first = deferred(), second = deferred()
  vi.mocked(appendFile).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const trace = exerciseReviewTrace('/explicit-local-review')
  const input = trace({ event: 'input' }), request = trace({ event: 'audit-request' })
  await vi.advanceTimersByTimeAsync(90)
  first.resolve()
  await input
  expect(appendFile).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(10)
  await request
  expect(vi.mocked(appendFile).mock.calls[1][2].signal.aborted).toBe(true)
  await trace({ event: 'accepted' })
  expect(appendFile).toHaveBeenCalledTimes(2)
})

it('absorbs write failures and does not retry or queue further diagnostic events', async () => {
  vi.mocked(appendFile).mockRejectedValue(new Error('diagnostic folder unavailable'))
  const trace = exerciseReviewTrace('/explicit-local-review')
  await Promise.all([trace({ event: 'input' }), trace({ event: 'audit-request' })])
  await trace({ event: 'accepted' })
  expect(appendFile).toHaveBeenCalledTimes(1)
})

it('disables only this trace when an event cannot be serialized', async () => {
  const event = { event: 'input' }; event.circular = event
  await exerciseReviewTrace('/explicit-local-review')(event)
  expect(appendFile).not.toHaveBeenCalled()
  vi.mocked(appendFile).mockResolvedValue(undefined)
  await exerciseReviewTrace('/another-explicit-review')({ event: 'input' })
  expect(appendFile).toHaveBeenCalledTimes(1)
})
