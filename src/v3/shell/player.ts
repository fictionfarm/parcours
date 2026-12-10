import type { SourceRef } from '@/learn/sourceRef.mjs'
import { listenedEnough } from '@/learn/mainline.mjs'

export type PlayerStatus = 'loading' | 'ready' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error'
export function createPlaybackBudget(initialLimit: number, onCount?: (count: number) => void, initialCount = 0) {
  let limit = initialLimit, count = initialCount, submitted = false
  return {
    get limit() { return limit }, get count() { return count }, get submitted() { return submitted },
    setLimit: (value: number) => { limit = value },
    submit: () => { submitted = true },
    begin: () => {
      if (submitted) return true
      if (count >= limit) return false
      count++; onCount?.(count); return true
    },
  }
}
export type PlaybackBudget = ReturnType<typeof createPlaybackBudget>
export interface AudioSource {
  src: string; title: string; subtitle?: string; key?: string
  playLabel?: string; errorMessage?: string
  sourceRef?: SourceRef; sessionId?: string
  playbackBudget?: PlaybackBudget
  examMode?: boolean; initialTime?: number; resumePass?: boolean
  onStarted?: () => void; onEnded?: () => void; onInterrupted?: () => void; onError?: () => void; onClose?: () => void
}
export interface PlayerState {
  source?: AudioSource; status: PlayerStatus; time: number; duration: number; rate: number; error?: string; progressError?: string; playBlocked?: boolean; playCount?: number
}
export interface ListenedInput { sourceRef: SourceRef; sessionId: string; played: number; duration: number }

export const PLAYBACK_RATES = [0.75, 1, 1.25] as const
const validRate = (rate: unknown): rate is number => PLAYBACK_RATES.includes(rate as 0.75)

/** One media element, with request tokens to ignore late play() failures after switching tracks.
    `rate` is the starting speed (设置 · 朗读默认速度); a mock exam plays at 1 and the next
    ordinary track goes back to the speed from before it. */
export function createPlayer(audio: HTMLAudioElement, onListened?: (input: ListenedInput) => Promise<void>, options: { rate?: number } = {}) {
  let state: PlayerState = { status: 'ready', time: 0, duration: 0, rate: validRate(options.rate) ? options.rate : 1 }
  let rateBeforeExam: number | undefined
  let request = 0, wanted = false, suspended = false
  let needsPass = true
  const listeners = new Set<() => void>()
  let reported = false
  const failedProgress = new Map<string, ListenedInput>()
  const reporting = new Set<string>()
  const update = (patch: Partial<PlayerState>) => {
    state = { ...state, ...patch }
    const budget = state.source?.playbackBudget
    state.playCount = budget?.count
    state.playBlocked = suspended || Boolean(budget && !budget.submitted && needsPass && budget.count >= budget.limit)
    listeners.forEach((listener) => listener())
  }
  const beginPass = () => {
    const budget = state.source?.playbackBudget
    if (budget && !budget.begin()) return false
    needsPass = false
    return true
  }
  const saveProgress = async (input: ListenedInput) => {
    const key = `${input.sessionId}:${input.sourceRef.id}:${input.sourceRef.media}`
    if (!onListened || reporting.has(key)) return
    reporting.add(key)
    try { await onListened(input); failedProgress.delete(key) }
    catch { failedProgress.set(key, input) }
    finally {
      reporting.delete(key)
      update({ progressError: failedProgress.size ? '听完音频的记录没有保存上。' : undefined })
    }
  }
  const position = () => {
    update({ time: audio.currentTime || 0, duration: Number.isFinite(audio.duration) ? Math.max(0, audio.duration) : 0 })
    // Native played ranges count actual playback coverage. Seeking to 80% is not listening.
    let played = 0
    for (let i = 0; i < audio.played.length; i++) played += audio.played.end(i) - audio.played.start(i)
    if (!reported && state.source?.sourceRef?.media && state.source.sessionId && listenedEnough(played, state.duration)) {
      reported = true
      void saveProgress({ sourceRef: state.source.sourceRef, sessionId: state.source.sessionId, played, duration: state.duration })
    }
  }
  const pause = () => { wanted = false; request++; audio.pause(); update({ status: 'paused' }) }
  const resume = async () => {
    if (!state.source || suspended) return
    if (state.status === 'ended' || audio.ended) { needsPass = true; audio.currentTime = 0 }
    const budget = state.source.playbackBudget
    if (needsPass && budget && !budget.submitted && budget.count >= budget.limit) { update({}); return }
    const token = ++request
    wanted = true
    update({ status: 'buffering', error: undefined })
    if (audio.error) audio.load()
    try { await audio.play() }
    catch (reason) {
      if (token !== request) return
      wanted = false
      update(reason instanceof Error && reason.name === 'AbortError'
        ? { status: 'paused' }
        : { status: 'error', error: state.source?.errorMessage ?? '音频未能播放，请重试。' })
    }
  }
  const load = (source: AudioSource) => {
    const previous = state.source
    if (previous?.key !== source.key) previous?.onInterrupted?.()
    pause()
    needsPass = !source.initialTime && !source.resumePass; suspended = false
    reported = false
    update({ source, time: 0, duration: 0, status: 'loading', error: undefined })
    audio.src = source.src
    audio.currentTime = 0
    if (source.examMode) { rateBeforeExam ??= state.rate; update({ rate: 1 }) }
    else if (rateBeforeExam !== undefined) { update({ rate: rateBeforeExam }); rateBeforeExam = undefined }
    audio.playbackRate = state.rate
  }
  const seek = (seconds: number) => {
    if (state.source?.examMode || !Number.isFinite(seconds) || !state.duration) return
    const target = Math.min(state.duration, Math.max(0, seconds))
    if (target <= 0.1 && audio.currentTime > 0.1 && !needsPass) {
      needsPass = true
      if (!beginPass()) pause()
    }
    audio.currentTime = target
    position()
  }
  const handlers: Record<string, () => void> = {
    loadstart: () => update({ status: wanted ? 'buffering' : 'loading' }),
    loadedmetadata: () => { if (state.source?.initialTime) audio.currentTime = Math.min(state.source.initialTime, audio.duration); position(); if (!wanted) update({ status: 'ready' }) },
    durationchange: position, timeupdate: position,
    waiting: () => update({ status: wanted ? 'buffering' : 'loading' }),
    play: () => { if (wanted) update({ status: 'playing' }) },
    playing: () => {
      if (!wanted) { audio.pause(); return }
      if (needsPass && !beginPass()) { pause(); return }
      update({ status: 'playing' }); state.source?.onStarted?.()
    },
    pause: () => { if (!wanted) update({ status: 'paused' }) },
    ended: () => { wanted = false; request++; needsPass = true; position(); update({ status: 'ended' }); state.source?.onEnded?.() },
    error: () => { wanted = false; request++; update({ status: 'error', error: state.source?.errorMessage ?? '音频读取失败，请重试播放。' }); state.source?.onError?.() },
  }
  return {
    audio,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => state,
    attach: () => {
      for (const [name, handler] of Object.entries(handlers)) audio.addEventListener(name, handler)
      return () => { pause(); for (const [name, handler] of Object.entries(handlers)) audio.removeEventListener(name, handler) }
    },
    load,
    play: (source: AudioSource) => { load(source); return resume() },
    pause, resume,
    suspend: (key: string, value: boolean) => { if (state.source?.key === key) { suspended = value; if (value) pause(); else update({}) } },
    toggle: () => { if (wanted) pause(); else void resume() },
    seek,
    describe: (key: string, labels: Pick<AudioSource, 'subtitle' | 'playLabel'>) => {
      if (state.source?.key === key) update({ source: { ...state.source, ...labels } })
    },
    restart: (key: string) => {
      if (state.source?.key !== key || state.source.examMode) return
      pause(); needsPass = true; audio.currentTime = 0; position(); update({ status: 'ready' })
    },
    refreshBudget: () => update({}),
    retryProgress: async () => { await Promise.all([...failedProgress.values()].map(saveProgress)) },
    skip: (seconds: number) => seek(audio.currentTime + seconds),
    setRate: (rate: number) => { if (state.source?.examMode || !validRate(rate)) return; audio.playbackRate = rate; update({ rate }) },
    release: (key: string) => { if (state.source?.key === key) { pause(); suspended = false; update({ source: undefined, time: 0, duration: 0, error: undefined }) } },
  }
}
export type Player = ReturnType<typeof createPlayer>
