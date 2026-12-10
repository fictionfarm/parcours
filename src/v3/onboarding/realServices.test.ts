import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRealOnboardingServices } from './realServices'
import type { OnboardingServices } from './types'
import { generationServiceOf } from '../../../server/generationPreferences.mjs'

type Reply = { status?: number; body: unknown } | Error | 'hang'
const json = (body: unknown, status = 200) => ({ status, body })
const models = [
  { id: 'turbo', label: 'Whisper large-v3-turbo · Q5', description: '更准', recommended: true, expectedBytes: 619_628_192, installed: false },
  { id: 'base', label: 'Whisper Base · Q5', description: '更快', recommended: false, expectedBytes: 63_786_048, installed: false },
]
let routes: Record<string, Reply[]>
let calls: { method: string; url: string; body?: string }[]
const active: OnboardingServices[] = []

function reply(key: string): Reply {
  const queue = routes[key]
  if (!queue?.length) throw new Error(`unexpected request ${key}`)
  return queue.length > 1 ? queue.shift()! : queue[0]
}
beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  routes = {
    'GET /api/ai/reading/status': [json({ configured: false, model: 'deepseek-flash', message: '没有找到 DeepSeek 密钥，暂时不能翻译或讲解。' })],
    'GET /api/learn/records': [json({ settings: { dailyMinutes: 15, generationService: 'codex' } })],
    'GET /api/speech/status': [json({ available: true, message: '模型已准备好，首次朗读会加载到本机内存。' })],
    'GET /api/transcription/status': [json({ engine: { available: true }, models, download: null })],
  }
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET', key = `${method} ${url}`
    calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : undefined })
    const next = reply(key)
    if (next === 'hang') return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    if (next instanceof Error) return Promise.reject(next)
    return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status ?? 200 }))
  }))
})
afterEach(() => { active.splice(0).forEach((services) => services.dispose()); vi.useRealTimers(); vi.unstubAllGlobals() })
const create = (options?: Parameters<typeof createRealOnboardingServices>[0]) => { const services = createRealOnboardingServices(options); active.push(services); return services }
const settle = async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0) }

it('reads the four statuses once, keeps the services\' own reasons and never sends a credential', async () => {
  const services = create()
  expect(services.demo).toBeUndefined()
  expect(services.getSnapshot().connections.deepseek.state).toBe('checking')
  await settle()
  const snapshot = services.getSnapshot()
  expect(snapshot.connections.deepseek).toEqual({ state: 'unavailable', message: '没有找到 DeepSeek 密钥，暂时不能翻译或讲解。' })
  // A profile that chose Codex before: no Codex status is asked for; it is told to choose again.
  expect(snapshot.connections.generation).toEqual({ state: 'unavailable', service: 'codex', message: '以前选的 Codex 不再提供，请重选一个服务。' })
  expect(snapshot.speech).toEqual({ state: 'ready' })
  expect(snapshot.transcription).toMatchObject({ state: 'unavailable', message: '还没有下载转写模型。', download: null, busy: false })
  expect(snapshot.transcription.models.map((model) => [model.id, model.label, model.expectedBytes, model.recommended])).toEqual([
    ['turbo', 'Whisper large-v3-turbo · Q5', 619_628_192, true], ['base', 'Whisper Base · Q5', 63_786_048, false]])
  expect(calls.map((call) => call.method)).toEqual(['GET', 'GET', 'GET', 'GET'])
  expect(calls.some((call) => call.url.includes('codex'))).toBe(false)
  expect(calls.every((call) => call.body === undefined)).toBe(true)
})

it('re-checks one service on request and reports ready states', async () => {
  const services = create()
  await settle()
  routes['GET /api/ai/reading/status'] = [json({ configured: true, model: 'deepseek-flash', message: '已找到密钥；联网和额度尚未验证。' })]
  routes['GET /api/learn/records'] = [json({ settings: { generationService: 'claude' } })]
  routes['GET /api/ai/generation/status'] = [json({ deepseek: { configured: true, message: '已找到 DeepSeek 密钥。' }, claude: { configured: true, message: '已找到 Claude 密钥。' } })]
  services.check('deepseek')
  expect(services.getSnapshot().connections.deepseek.state).toBe('checking')
  services.check('generation')
  await settle()
  expect(services.getSnapshot().connections).toEqual({
    deepseek: { state: 'ready', message: '已找到密钥；联网和额度尚未验证。' },
    generation: { state: 'ready', service: 'claude', message: '已找到 Claude 密钥。' },
  })
  expect(calls.filter((call) => call.url === '/api/ai/reading/status')).toHaveLength(2)
})

it('turns failed and hanging requests into a visible reason instead of an endless check', async () => {
  routes['GET /api/learn/records'] = [json({ settings: { generationService: 'claude' } })]
  routes['GET /api/ai/generation/status'] = [new TypeError('offline')]
  routes['GET /api/speech/status'] = ['hang']
  routes['GET /api/transcription/status'] = [json({ error: '转写状态读取失败。' }, 500)]
  const services = create({ timeoutMs: 5000 })
  await settle()
  expect(services.getSnapshot().connections.generation).toEqual({ state: 'unavailable', service: 'claude', message: '本机服务没有响应，请稍后再试。' })
  expect(services.getSnapshot().transcription).toMatchObject({ state: 'unavailable', message: '转写状态读取失败。', models: [] })
  expect(services.getSnapshot().speech.state).toBe('checking')
  await vi.advanceTimersByTimeAsync(5000)
  expect(services.getSnapshot().speech).toEqual({ state: 'unavailable', message: '检查超时，请重试。' })
  routes['GET /api/speech/status'] = [json({ available: false, message: '本地语音运行环境不可用，需要 Apple Silicon Mac。' })]
  services.check('speech')
  await settle()
  expect(services.getSnapshot().speech).toEqual({ state: 'unavailable', message: '本地语音运行环境不可用，需要 Apple Silicon Mac。' })
})

it('starts a download, follows progress by polling and stops polling once installed', async () => {
  const services = create({ pollMs: 1000 })
  await settle()
  routes['POST /api/transcription/models/download'] = [json({ modelId: 'base', state: 'downloading', receivedBytes: 0, totalBytes: 63_786_048 })]
  routes['GET /api/transcription/status'] = [
    json({ engine: { available: true }, models, download: { modelId: 'base', state: 'downloading', receivedBytes: 0, totalBytes: 100 } }),
    json({ engine: { available: true }, models, download: { modelId: 'base', state: 'downloading', receivedBytes: 40, totalBytes: 100 } }),
    json({ engine: { available: true }, models: [models[0], { ...models[1], installed: true }], download: { modelId: 'base', state: 'completed', receivedBytes: 100, totalBytes: 100 } }),
  ]
  services.startDownload('base')
  expect(services.getSnapshot().transcription.busy).toBe(true)
  await settle()
  expect(calls.find((call) => call.method === 'POST')?.body).toBe(JSON.stringify({ modelId: 'base' }))
  expect(services.getSnapshot().transcription).toMatchObject({ busy: false, download: { modelId: 'base', state: 'downloading', progress: 0 } })
  await vi.advanceTimersByTimeAsync(1000); await settle()
  expect(services.getSnapshot().transcription.download).toEqual({ modelId: 'base', state: 'downloading', progress: 40 })
  await vi.advanceTimersByTimeAsync(1000); await settle()
  const done = services.getSnapshot().transcription
  expect(done).toMatchObject({ state: 'ready', message: undefined, download: null })
  expect(done.models.find((model) => model.id === 'base')?.installed).toBe(true)
  const requests = calls.length
  await vi.advanceTimersByTimeAsync(5000)
  expect(calls).toHaveLength(requests)
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels a running download and shows a refused request as an action error', async () => {
  routes['GET /api/transcription/status'] = [json({ engine: { available: true }, models, download: { modelId: 'turbo', state: 'downloading', receivedBytes: 10, totalBytes: 100 } })]
  const services = create()
  await settle()
  expect(services.getSnapshot().transcription.download).toEqual({ modelId: 'turbo', state: 'downloading', progress: 10 })
  routes['DELETE /api/transcription/models/download'] = [json({ modelId: 'turbo', state: 'cancelling' })]
  routes['GET /api/transcription/status'] = [json({ engine: { available: true }, models, download: { modelId: 'turbo', state: 'cancelled', receivedBytes: 10, totalBytes: 100, error: '模型下载已取消。' } })]
  services.cancelDownload()
  await settle()
  expect(calls.some((call) => call.method === 'DELETE')).toBe(true)
  expect(services.getSnapshot().transcription.download).toEqual({ modelId: 'turbo', state: 'cancelled', progress: 0 })
  routes['POST /api/transcription/models/download'] = [json({ error: '已有模型正在下载，请等待完成或先取消。' }, 400)]
  services.startDownload('turbo')
  await settle()
  expect(services.getSnapshot().transcription).toMatchObject({ busy: false, actionError: '已有模型正在下载，请等待完成或先取消。' })
  // Installed or unknown models are never requested.
  const before = calls.length
  services.startDownload('nope')
  expect(calls).toHaveLength(before)
})

it('shows a failed download with the service\'s reason and the engine reason when it is missing', async () => {
  routes['GET /api/transcription/status'] = [json({ engine: { available: false, message: '本机转写引擎不可用。' }, models: [{ ...models[1], installed: true }], download: { modelId: 'turbo', state: 'failed', receivedBytes: 5, totalBytes: 100, error: '模型文件 SHA-256 完整性校验失败。' } })]
  const services = create()
  await settle()
  expect(services.getSnapshot().transcription).toMatchObject({
    state: 'unavailable', message: '本机转写引擎不可用。',
    download: { modelId: 'turbo', state: 'failed', message: '模型文件 SHA-256 完整性校验失败。' },
  })
})

it('dispose aborts requests and stops polling; later calls do nothing', async () => {
  routes['GET /api/transcription/status'] = [json({ engine: { available: true }, models, download: { modelId: 'turbo', state: 'downloading', receivedBytes: 1, totalBytes: 100 } })]
  const services = create(), listener = vi.fn()
  services.subscribe(listener)
  await settle()
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  services.dispose()
  expect(vi.getTimerCount()).toBe(0)
  const last = services.getSnapshot(), requests = calls.length, notified = listener.mock.calls.length
  services.check('deepseek'); services.startDownload('base'); services.cancelDownload()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(services.getSnapshot()).toBe(last)
  expect(calls).toHaveLength(requests)
  expect(listener).toHaveBeenCalledTimes(notified)
})

it('checks the drafting service the saved settings choose: DeepSeek and Claude by their key, none saved by the service default', async () => {
  const keys = json({ deepseek: { configured: true, message: '已找到 DeepSeek 密钥。' }, claude: { configured: false, message: '没有找到 Claude 密钥。' } })
  routes['GET /api/learn/records'] = [json({ settings: { generationService: 'deepseek' } })]
  routes['GET /api/ai/generation/status'] = [keys]
  const deepseek = create()
  await settle()
  expect(deepseek.getSnapshot().connections.generation).toEqual({ state: 'ready', service: 'deepseek', message: '已找到 DeepSeek 密钥。' })
  expect(calls.some((call) => call.url === '/api/ai/codex/status')).toBe(false)
  routes['GET /api/learn/records'] = [json({ settings: { generationService: 'claude' } })]
  deepseek.check('generation')
  await settle()
  expect(deepseek.getSnapshot().connections.generation).toEqual({ state: 'unavailable', service: 'claude', message: '没有找到 Claude 密钥。' })
  // Given the settings already read at start-up, the guide does not read the records again.
  const settings = vi.fn(() => Promise.resolve({}))
  calls = []
  const fallback = create({ settings })
  await settle()
  expect(settings).toHaveBeenCalledOnce()
  expect(calls.some((call) => call.url === '/api/learn/records')).toBe(false)
  expect(fallback.getSnapshot().connections.generation.service).toBe(generationServiceOf({}))
})

it('reads the saved start level with the settings and saves a new one as a setting only', async () => {
  routes['GET /api/learn/records'] = [json({ settings: { generationService: 'codex', startLevel: 'A2' } })]
  routes['PUT /api/learn/settings'] = [json({ generationService: 'codex', startLevel: 'B1' })]
  const services = create()
  await settle()
  expect(services.getSnapshot().startLevel).toBe('A2')
  await services.saveStartLevel('B1')
  expect(services.getSnapshot().startLevel).toBe('B1')
  expect(calls.filter((call) => call.method !== 'GET')).toEqual([{ method: 'PUT', url: '/api/learn/settings', body: JSON.stringify({ startLevel: 'B1' }) }])
})

it('leaves the start level unset for an archive without one, and reports a failed save', async () => {
  routes['PUT /api/learn/settings'] = [json({ error: '起点级别无效，请重新选择。' }, 400)]
  const services = create()
  await settle()
  expect(services.getSnapshot().startLevel).toBeUndefined()
  await expect(services.saveStartLevel('B2')).rejects.toThrow()
  expect(services.getSnapshot().startLevel).toBeUndefined()
})
