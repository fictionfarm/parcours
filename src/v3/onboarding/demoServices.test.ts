import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDemoOnboardingServices } from '../../../scripts/demo/mockApi'
import type { OnboardingServices } from './types'

const active: OnboardingServices[] = []
const create = () => { const services = createDemoOnboardingServices(); active.push(services); return services }
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { active.splice(0).forEach((services) => services.dispose()); vi.useRealTimers(); vi.restoreAllMocks() })

it('marks itself as the demo and settles every check without fetching or writing storage', () => {
  const fetch = vi.spyOn(window, 'fetch'), setItem = vi.spyOn(Storage.prototype, 'setItem')
  const services = create(), listener = vi.fn(), original = services.getSnapshot()
  expect(services.demo).toBe(true)
  services.subscribe(listener)
  expect(services.getSnapshot()).toBe(original)
  expect(original.connections.deepseek.state).toBe('checking')
  vi.advanceTimersByTime(700)
  const settled = services.getSnapshot()
  expect(settled.connections).toEqual({ deepseek: { state: 'ready' }, generation: { state: 'ready', service: 'deepseek' } })
  expect(settled.speech.state).toBe('ready')
  expect(settled.transcription.state).toBe('unavailable')
  // One local model, as server/transcription.mjs offers one (用户 2026-12-11 定).
  expect(settled.transcription.models.map((model) => model.recommended ?? false)).toEqual([true])
  services.check('generation')
  expect(services.getSnapshot().connections.generation.state).toBe('checking')
  vi.advanceTimersByTime(700)
  expect(services.getSnapshot().connections.generation.state).toBe('ready')
  expect(fetch).not.toHaveBeenCalled()
  expect(setItem).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('downloads one model at a time, cancels, and installs on completion', () => {
  const services = create()
  vi.advanceTimersByTime(700)
  const [recommended] = services.getSnapshot().transcription.models
  services.startDownload(recommended.id)
  vi.advanceTimersByTime(500)
  const running = services.getSnapshot().transcription.download!
  expect(running.progress).toBeGreaterThan(0)
  // Asking again while it runs does not start a second download.
  services.startDownload(recommended.id)
  expect(services.getSnapshot().transcription.download).toBe(running)
  services.cancelDownload()
  const cancelled = services.getSnapshot()
  expect(cancelled.transcription.download).toEqual({ modelId: recommended.id, state: 'cancelled', progress: 0 })
  vi.advanceTimersByTime(1000)
  expect(services.getSnapshot()).toBe(cancelled)
  services.startDownload(recommended.id)
  vi.advanceTimersByTime(5000)
  const done = services.getSnapshot().transcription
  expect(done.state).toBe('ready')
  expect(done.download).toBeNull()
  expect(done.models.find((model) => model.id === recommended.id)?.installed).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('disposes every timer and subscription; later actions cannot restart the simulation', () => {
  const services = create(), listener = vi.fn()
  services.subscribe(listener)
  vi.advanceTimersByTime(700)
  services.startDownload(services.getSnapshot().transcription.models[0].id)
  services.check('deepseek')
  services.dispose()
  const last = services.getSnapshot(), calls = listener.mock.calls.length
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(10_000)
  services.check('generation'); services.startDownload(last.transcription.models[0].id); services.cancelDownload()
  expect(services.getSnapshot()).toBe(last)
  expect(listener).toHaveBeenCalledTimes(calls)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not leave a timer behind when a subscriber closes the overlay during an update', () => {
  const services = create()
  services.subscribe(() => services.dispose())
  services.check('generation')
  expect(vi.getTimerCount()).toBe(0)
})
