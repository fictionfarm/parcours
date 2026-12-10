import { usePlayer } from '../shell/playerContext'
import { createSpeechAudio, type SpeechAudio } from '../shell/speechAudio'
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { frenchSpeech } from '../api'

/** One auto-read per question; navigation, recording and replay cancel the previous sound. */
export function ExaminerQuestion({ text, recording, ref }: { text: string; recording: boolean; ref: Ref<{ stop: () => void }> }) {
  const { player: sharedPlayer } = usePlayer()
  const active = useRef<{ controller: AbortController; audio?: SpeechAudio; url?: string } | undefined>(undefined)
  const [error, setError] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const cancel = useCallback(() => {
    active.current?.controller.abort()
    active.current?.audio?.pause()
    if (active.current?.url) URL.revokeObjectURL(active.current.url)
    active.current = undefined
  }, [])
  const play = useCallback(async () => {
    cancel()
    const current: NonNullable<typeof active.current> = { controller: new AbortController() }
    active.current = current
    setError(undefined); setPlaying(true)
    try {
      const blob = await frenchSpeech(text, 1, current.controller.signal)
      if (current.controller.signal.aborted) return
      current.url = URL.createObjectURL(blob)
      current.audio = createSpeechAudio(sharedPlayer, current.url, '考官朗读')
      current.audio.onended = () => setPlaying(false)
      await current.audio.play()
    } catch (reason) {
      if (!current.controller.signal.aborted) { setError(reason instanceof Error ? `朗读未能播放：${reason.message}。可以点「重听」，也可以直接读题回答。` : '朗读未能播放，可以重听或直接读题回答。'); setPlaying(false) }
    }
  }, [cancel, text, sharedPlayer])
  useImperativeHandle(ref, () => ({ stop: () => { cancel(); setPlaying(false) } }), [cancel])
  useEffect(() => {
    // Start after mount; cancel this task as well as the sound on navigation.
    const timer = window.setTimeout(() => void play(), 0)
    return () => { window.clearTimeout(timer); cancel() }
  }, [play, cancel])
  return <>
    <p className="prompt3" lang="fr">{text}</p>
    <p className="row3"><button type="button" className="btn3" disabled={recording} onClick={() => void play()}>重听</button>
      {playing && <button type="button" className="btn3 quiet" onClick={() => { cancel(); setPlaying(false) }}>停止朗读</button>}</p>
    {error && <p className="error3" role="alert">{error}</p>}
  </>
}
