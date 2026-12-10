import { type ComponentProps, useEffect, useRef, useState } from 'react'
import { audioCoverageRatio, createAudioCoverage, observeAudioPosition, resetAudioPosition, seedAudioPosition, setAudioDuration, type AudioCoverage, type AudioRange } from '@/lib/audioCoverage'

export interface MaterialAudioSnapshot { duration: number; position: number; ranges: AudioRange[] }
export interface ArchiveAudioProps {
  audio: { url: string; title: string; sha256: string; expectedDurationSeconds: number }
  saved?: MaterialAudioSnapshot & { sourceSha256: string }
  save: (snapshot: MaterialAudioSnapshot) => Promise<void>
  flush: () => Promise<void>
  onPlayingChange: (playing: boolean) => void
}

/** Evidence comes only from natural media progression; seeking only restores a position. */
export function useArchiveAudio({ audio, saved, save, flush, onPlayingChange }: ArchiveAudioProps, globalAudio?: { playing: boolean; pause: () => void }) {
  const media = useRef<HTMLAudioElement>(null)
  const matching = saved?.sourceSha256 === audio.sha256 ? saved : undefined
  const coverage = useRef<AudioCoverage>({ ...createAudioCoverage(matching?.duration ?? audio.expectedDurationSeconds), ranges: matching?.ranges.map((range) => ({ ...range })) ?? [] })
  const position = useRef(matching?.position ?? 0)
  const restored = useRef(false)
  const validMedia = useRef(false)
  const playing = useRef(false)
  const live = useRef(false)
  const revision = useRef(0)
  const callbacks = useRef({ save, flush, onPlayingChange })
  useEffect(() => { callbacks.current = { save, flush, onPlayingChange } }, [save, flush, onPlayingChange])
  const [ratio, setRatio] = useState(() => audioCoverageRatio(matching ?? createAudioCoverage(audio.expectedDurationSeconds)))
  const [saveError, setSaveError] = useState('')
  const [mediaError, setMediaError] = useState('')

  const persist = () => {
    if (!validMedia.current) return
    const version = ++revision.current
    const snapshot = { duration: coverage.current.duration, position: position.current, ranges: coverage.current.ranges.map((range) => ({ ...range })) }
    void callbacks.current.save(snapshot).then(() => {
      if (live.current && revision.current === version) setSaveError('')
    }).catch((reason: unknown) => {
      if (live.current && revision.current === version) { setSaveError(reason instanceof Error ? reason.message : '音频进度未保存，请重试。') }
    })
  }
  const persistRef = useRef(persist)
  useEffect(() => { persistRef.current = persist })
  useEffect(() => {
    live.current = true
    const element = media.current
    const leave = () => {
      element?.pause(); playing.current = false; callbacks.current.onPlayingChange(false)
      coverage.current = resetAudioPosition(coverage.current)
      persistRef.current()
      void callbacks.current.flush().catch(() => undefined)
    }
    const hide = () => { if (document.visibilityState === 'hidden') leave() }
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hide)
    return () => { live.current = false; leave(); window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hide) }
  }, [])
  useEffect(() => { if (globalAudio?.playing) media.current?.pause() }, [globalAudio?.playing])
  const stop = () => {
    playing.current = false; callbacks.current.onPlayingChange(false)
    coverage.current = resetAudioPosition(coverage.current); persist()
  }

  const events: Pick<ComponentProps<'audio'>, 'onLoadedMetadata' | 'onPlaying' | 'onWaiting' | 'onTimeUpdate' | 'onSeeking' | 'onSeeked' | 'onPause' | 'onEnded' | 'onError'> = {
    onLoadedMetadata: (event) => {
        const element = event.currentTarget
        validMedia.current = Number.isFinite(element.duration) && Math.abs(element.duration - audio.expectedDurationSeconds) <= 1
        if (!validMedia.current) { setMediaError('音轨时长与教材记录不符，暂不记录听读覆盖。请重新载入。'); return }
        coverage.current = setAudioDuration(coverage.current, audio.expectedDurationSeconds)
        if (!restored.current) {
          // A completed track should be ready to replay, not resume its final milliseconds.
          position.current = position.current >= coverage.current.duration - .5 ? 0 : Math.min(position.current, coverage.current.duration)
          element.currentTime = position.current
          restored.current = true
        }
        setRatio(audioCoverageRatio(coverage.current))
      },
    onPlaying: (event) => {
        globalAudio?.pause(); playing.current = true; if (validMedia.current) setMediaError('')
        coverage.current = seedAudioPosition(coverage.current, event.currentTarget.currentTime)
        callbacks.current.onPlayingChange(true)
      },
    onWaiting: () => { playing.current = false; callbacks.current.onPlayingChange(false); coverage.current = resetAudioPosition(coverage.current) },
    onTimeUpdate: (event) => {
        const element = event.currentTarget; position.current = Math.min(element.currentTime, coverage.current.duration)
        if (validMedia.current && playing.current && !element.paused && !element.seeking) coverage.current = observeAudioPosition(coverage.current, element.currentTime)
        setRatio(audioCoverageRatio(coverage.current)); persist()
      },
    onSeeking: () => { coverage.current = resetAudioPosition(coverage.current) },
    onSeeked: (event) => { position.current = Math.min(event.currentTarget.currentTime, coverage.current.duration); coverage.current = resetAudioPosition(coverage.current); persist() },
    onPause: stop,
    onEnded: stop,
    onError: () => { stop(); setMediaError('原始音频暂时无法播放。可以继续阅读，未播放的部分不会记为听过。') },
  }
  return { media, events, ratio, saveError, mediaError, persist }
}
