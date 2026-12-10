import { useContext, useEffect, useRef, useState } from 'react'
import { PlayerContext } from '../shell/playerContext'
import { createSpeechAudio, type SpeechAudio } from '../shell/speechAudio'
import { cachedSpeech } from './speechCache'

interface ActiveSpeech {
  audio?: SpeechAudio
  url?: string
  cancelled: boolean
  finished?: boolean
}
let latest = 0
function dispose(current?: ActiveSpeech) {
  if (!current) return
  current.cancelled = true
  current.audio?.pause()
  if (current.url) {
    URL.revokeObjectURL(current.url)
    current.url = undefined
  }
}
export function useSpeech(requestSpeech = cachedSpeech, label?: string) {
  const player = useContext(PlayerContext)
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'error'>(
    'idle',
  )
  const [error, setError] = useState('')
  const active = useRef<ActiveSpeech | undefined>(undefined)
  useEffect(
    () => () => {
      dispose(active.current)
      active.current = undefined
    },
    [],
  )
  useEffect(
    () =>
      player?.subscribe(() => {
        const current = active.current,
          snapshot = player.getSnapshot()
        if (
          current?.url &&
          !current.cancelled &&
          snapshot.source?.src === current.url
        ) {
          if (snapshot.status === 'playing') {
            current.finished = false
            setState('playing')
          } else if (snapshot.status === 'paused') {
            current.finished = true
            setState('idle')
          }
        }
      }),
    [player],
  )
  const speak = async (text: string) => {
    const previous = active.current
    dispose(previous)
    active.current = undefined
    if (previous && !previous.finished) {
      setState('idle')
      return
    }
    const current: ActiveSpeech = { cancelled: false }
    active.current = current
    const serial = ++latest
    setState('loading')
    setError('')
    const fail = (reason: unknown) => {
      if (current.cancelled) return
      const message =
        reason instanceof Error ? reason.message : '朗读失败，请重试。'
      dispose(current)
      active.current = undefined
      setError(message)
      setState('error')
    }
    try {
      if (!player) throw new Error('播放器尚未就绪，请重新打开页面。')
      const source = player.getSnapshot().source
      const blobs = await requestSpeech(text)
      if (current.cancelled) return
      // A newer button or another media task wins while synthesis is pending.
      if (serial !== latest || player.getSnapshot().source !== source) {
        dispose(current)
        active.current = undefined
        setState('idle')
        return
      }
      const play = async (index: number) => {
        if (current.cancelled) return
        if (current.audio) {
          current.audio.onended = null
          current.audio.onerror = null
          current.audio.pause()
        }
        current.finished = false
        if (current.url) URL.revokeObjectURL(current.url)
        current.url = URL.createObjectURL(blobs[index])
        const audio = (current.audio = createSpeechAudio(
          player,
          current.url,
          label ?? `朗读 · ${text.trim()}`,
        ))
        audio.onended = () => {
          if (current.cancelled) return
          const snapshot = player.getSnapshot()
          if (
            snapshot.source?.src === current.url &&
            snapshot.status === 'ended'
          ) {
            if (index + 1 < blobs.length) void play(index + 1).catch(fail)
            else {
              current.finished = true
              setState('idle')
            }
          } else {
            dispose(current)
            active.current = undefined
            setState('idle')
          }
        }
        audio.onerror = () =>
          fail(
            new Error(player.getSnapshot().error ?? '音频未能播放，请重试。'),
          )
        await audio.play()
        if (!current.cancelled) setState('playing')
      }
      await play(0)
    } catch (reason) {
      fail(reason)
      return reason instanceof Error ? reason : new Error('朗读失败，请重试。')
    }
  }
  return { state, error, speak }
}
