import { fetchJson, type GenerationServicesStatus, type ReadingProviderStatus, type TranscriptionStatus } from '../api'
import { generationServiceOf, GENERATION_SERVICE_NAMES } from '../../../server/generationPreferences.mjs'
import type { LearnSettings } from '../learn/types'
import { LEVELS } from '@/learn/unitSteps.mjs'
import type { CheckKind, GenerationCheck, GenerationServiceKind, OnboardingServices, OnboardingSnapshot, ServiceCheck, StartLevel, TranscriptionCheck, TranscriptionDownload } from './types'

interface SpeechStatus { available: boolean; message?: string }
export interface RealServiceOptions {
  /** How long one status request may take before the guide offers a retry. */
  timeoutMs?: number
  /** How often a running download is polled. */
  pollMs?: number
  /** The saved settings, as the service reads them (GET /api/learn/records). The start-up check for
      existing records passes the same request, so the guide does not read the records twice. */
  settings?: () => Promise<Partial<LearnSettings> | undefined>
}

const NO_MODEL = '还没有下载转写模型。'
/** The same words 设置 › AI 服务 shows for a profile that chose Codex before. */
export const CODEX_RETIRED = '以前选的 Codex 不再提供，请重选一个服务。'
const failure = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

/** Reads the local service's status endpoints. Nothing here writes keys or changes which service a feature uses. */
export function createRealOnboardingServices({ timeoutMs = 20_000, pollMs = 1000, settings }: RealServiceOptions = {}): OnboardingServices {
  const checking: ServiceCheck = { state: 'checking' }
  let snapshot: OnboardingSnapshot = {
    connections: { deepseek: checking, generation: checking },
    speech: checking,
    transcription: { state: 'checking', models: [], download: null, busy: false },
  }
  let disposed = false
  const listeners = new Set<() => void>()
  const controllers = new Map<CheckKind, AbortController>()
  const timeouts = new Set<ReturnType<typeof setTimeout>>()
  const sequence: Record<CheckKind, number> = { deepseek: 0, generation: 0, speech: 0, transcription: 0 }
  let poll: ReturnType<typeof setTimeout> | undefined
  const publish = (next: OnboardingSnapshot) => {
    if (disposed) return
    snapshot = next
    listeners.forEach((listener) => listener())
  }
  const setCheck = (kind: CheckKind, value: ServiceCheck | GenerationCheck) => {
    if (kind === 'speech') publish({ ...snapshot, speech: value })
    else if (kind === 'deepseek' || kind === 'generation') publish({ ...snapshot, connections: { ...snapshot.connections, [kind]: value } })
  }
  const setTranscription = (changes: Partial<TranscriptionCheck>) => publish({ ...snapshot, transcription: { ...snapshot.transcription, ...changes } })

  /** One request per service at a time; a newer check makes the older answer stale. */
  const request = async <T>(kind: CheckKind, url: string): Promise<{ value: T } | { error: string } | undefined> => {
    controllers.get(kind)?.abort()
    const controller = new AbortController(), id = ++sequence[kind]
    controllers.set(kind, controller)
    let timedOut = false
    const timer = setTimeout(() => { timeouts.delete(timer); timedOut = true; controller.abort() }, timeoutMs)
    timeouts.add(timer)
    try {
      const value = await fetchJson<T>(url, { signal: controller.signal })
      return disposed || id !== sequence[kind] ? undefined : { value }
    } catch (error) {
      if (disposed || id !== sequence[kind]) return undefined
      return { error: timedOut ? '检查超时，请重试。' : failure(error, '本机服务没有响应，请稍后再试。') }
    } finally {
      clearTimeout(timer); timeouts.delete(timer)
      if (controllers.get(kind) === controller) controllers.delete(kind)
    }
  }

  const checkDeepSeek = async () => {
    setCheck('deepseek', checking)
    const result = await request<ReadingProviderStatus>('deepseek', '/api/ai/reading/status')
    if (!result) return
    setCheck('deepseek', 'error' in result ? { state: 'unavailable', message: result.error }
      : { state: result.value.configured ? 'ready' : 'unavailable', message: result.value.message })
  }
  /** The service the saved settings choose (generationServiceOf: the service's own default when none is
      saved), then that service's status: the API-key services have a key in the Keychain; Codex, no longer offered, asks for a new choice. */
  let generationToken = 0
  const readSettings = async (): Promise<{ value: Partial<LearnSettings> | undefined } | { error: string } | undefined> => {
    if (!settings) {
      const result = await request<{ settings?: Partial<LearnSettings> }>('generation', '/api/learn/records')
      return result && ('error' in result ? result : { value: result.value.settings })
    }
    try { return { value: await settings() } } catch (error) { return { error: failure(error, '学习设置没有读出来，请稍后再试。') } }
  }
  const checkGeneration = async () => {
    const token = ++generationToken
    const stale = () => disposed || token !== generationToken
    const previous = snapshot.connections.generation.service
    setCheck('generation', { state: 'checking', service: previous })
    const saved = await readSettings()
    if (!saved || stale()) return
    if ('error' in saved) { setCheck('generation', { state: 'unavailable', service: previous, message: saved.error }); return }
    // The same read tells the start-level page what is saved, unless a choice was made meanwhile.
    const level = saved.value?.startLevel
    if (level && LEVELS.includes(level) && !snapshot.startLevel) publish({ ...snapshot, startLevel: level })
    const service: GenerationServiceKind = generationServiceOf(saved.value)
    if (!Object.hasOwn(GENERATION_SERVICE_NAMES, service)) { setCheck('generation', { state: 'unavailable', message: '设置里的出题服务无效，请到设置 › AI 服务重新选择。' }); return }
    setCheck('generation', { state: 'checking', service })
    let next: GenerationCheck
    if (service === 'codex') {
      // The app no longer offers Codex. A profile that chose it is told to choose again, as 设置 says; nothing is chosen for it.
      next = { state: 'unavailable', service, message: CODEX_RETIRED }
    } else {
      const result = await request<GenerationServicesStatus>('generation', '/api/ai/generation/status')
      if (!result || stale()) return
      const status = 'error' in result ? undefined : result.value[service]
      next = !status ? { state: 'unavailable', service, message: 'error' in result ? result.error : `${GENERATION_SERVICE_NAMES[service]} 状态没有读出来。` }
        : { state: status.configured ? 'ready' : 'unavailable', service, message: status.message }
    }
    setCheck('generation', next)
  }
  const checkSpeech = async () => {
    setCheck('speech', checking)
    const result = await request<SpeechStatus>('speech', '/api/speech/status')
    if (!result) return
    setCheck('speech', 'error' in result ? { state: 'unavailable', message: result.error }
      : result.value.available ? { state: 'ready' } : { state: 'unavailable', message: result.value.message ?? '本机朗读不可用。' })
  }

  const stopPolling = () => { clearTimeout(poll); poll = undefined }
  const readDownload = (download: TranscriptionStatus['download']): TranscriptionDownload | null => {
    if (!download) return null
    const total = download.totalBytes || 0
    const progress = total > 0 ? Math.max(0, Math.min(100, (download.receivedBytes / total) * 100)) : 0
    // The service briefly reports 'cancelling' while the transfer stops; it is still running until then.
    if (download.state === 'downloading' || download.state === 'cancelling') return { modelId: download.modelId, state: 'downloading', progress }
    if (download.state === 'failed') return { modelId: download.modelId, state: 'failed', progress, message: download.error ?? '模型下载失败，请重试。' }
    if (download.state === 'cancelled') return { modelId: download.modelId, state: 'cancelled', progress: 0 }
    return null
  }
  const checkTranscription = async (quiet = false) => {
    stopPolling()
    // Polls during a download keep the current view instead of flashing back to "checking".
    if (!quiet) setTranscription({ state: 'checking', message: undefined })
    const result = await request<TranscriptionStatus>('transcription', '/api/transcription/status')
    if (!result) return
    if ('error' in result) {
      setTranscription({ state: 'unavailable', message: result.error })
      return
    }
    const status = result.value
    const models = status.models.map((model) => ({ id: model.id, label: model.label, expectedBytes: model.expectedBytes, recommended: model.recommended, installed: model.installed }))
    const download = readDownload(status.download)
    const engineReady = status.engine.available
    const ready = engineReady && models.some((model) => model.installed)
    setTranscription({
      state: ready ? 'ready' : 'unavailable',
      message: !engineReady ? status.engine.message ?? '本机转写引擎不可用，请检查应用安装。' : ready ? undefined : NO_MODEL,
      models, download,
    })
    if (download?.state === 'downloading' && !disposed) poll = setTimeout(() => void checkTranscription(true), pollMs)
  }

  const act = async (run: () => Promise<unknown>, fallback: string) => {
    if (disposed || snapshot.transcription.busy) return
    setTranscription({ busy: true, actionError: undefined })
    try {
      await run()
      if (disposed) return
      setTranscription({ busy: false })
      await checkTranscription(true)
    } catch (error) {
      if (disposed) return
      setTranscription({ busy: false, actionError: failure(error, fallback) })
      await checkTranscription(true)
    }
  }

  const checks: Record<CheckKind, () => Promise<void>> = {
    deepseek: checkDeepSeek, generation: checkGeneration, speech: checkSpeech, transcription: () => checkTranscription(),
  }
  ;(Object.keys(checks) as CheckKind[]).forEach((kind) => void checks[kind]())

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => { if (!disposed) listeners.add(listener); return () => { listeners.delete(listener) } },
    check: (kind) => { if (!disposed) void checks[kind]() },
    startDownload: (modelId) => {
      if (!snapshot.transcription.models.some((model) => model.id === modelId && !model.installed)) return
      void act(() => fetchJson('/api/transcription/models/download', { method: 'POST', body: JSON.stringify({ modelId }) }), '模型下载失败。')
    },
    cancelDownload: () => {
      if (snapshot.transcription.download?.state !== 'downloading') return
      void act(() => fetchJson('/api/transcription/models/download', { method: 'DELETE' }), '没能取消下载。')
    },
    saveStartLevel: async (level: StartLevel) => {
      const saved = await fetchJson<Partial<LearnSettings>>('/api/learn/settings', { method: 'PUT', body: JSON.stringify({ startLevel: level }) })
      publish({ ...snapshot, startLevel: saved.startLevel ?? level })
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      stopPolling()
      timeouts.forEach(clearTimeout); timeouts.clear()
      controllers.forEach((controller) => controller.abort())
      controllers.clear(); listeners.clear()
    },
  }
}
