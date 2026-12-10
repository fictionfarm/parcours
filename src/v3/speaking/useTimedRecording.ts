import { useCallback, useEffect, useRef, useState } from 'react'
import { elapsedSeconds } from '../learn/speaking'
import { startSpeechRecorder, type RecordedSpeech, type SpeechRecorder } from './recorder'

export interface TimedTake { seconds: number; audio?: RecordedSpeech }
interface Opening { controller: AbortController; timeout?: number }

/** Every take owns its stream. Late permission grants are cancelled after navigation or timeout. */
export function useTimedRecording(maximum: number, onComplete: (take: TimedTake) => void) {
  const [running, setRunning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string>()
  const [timedOut, setTimedOut] = useState(false)
  const recorder = useRef<SpeechRecorder | undefined>(undefined)
  const opening = useRef<Opening | undefined>(undefined)
  const started = useRef<number | undefined>(undefined)
  const alive = useRef(false)
  const complete = useRef(onComplete)
  useEffect(() => { complete.current = onComplete }, [onComplete])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      window.clearTimeout(opening.current?.timeout)
      opening.current?.controller.abort(); opening.current = undefined
      recorder.current?.cancel(); recorder.current = undefined; started.current = undefined
    }
  }, [])
  const stop = useCallback(async () => {
    if (started.current === undefined) return
    const duration = elapsedSeconds(started.current, performance.now(), maximum)
    started.current = undefined
    const current = recorder.current
    recorder.current = undefined
    setRunning(false)
    setBusy(true)
    try {
      const audio = await current?.stop()
      if (alive.current) { setSeconds(duration); complete.current({ seconds: duration, audio }) }
    } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : '录音没有保存到本次练习，请重录。') }
    finally { if (alive.current) setBusy(false) }
  }, [maximum])
  const start = async (withAudio = true) => {
    if (opening.current || started.current !== undefined) return
    const request: Opening = { controller: new AbortController() }
    opening.current = request
    setBusy(true); setError(undefined); setTimedOut(false)
    if (withAudio) request.timeout = window.setTimeout(() => {
      if (opening.current !== request) return
      opening.current = undefined
      request.controller.abort()
      if (alive.current) {
        setBusy(false); setTimedOut(true)
        setError('麦克风还没打开。请看看屏幕上有没有权限窗口。')
      }
    }, 15_000)
    try {
      const current = withAudio ? await startSpeechRecorder(maximum, request.controller.signal) : undefined
      if (!alive.current || request.controller.signal.aborted || opening.current !== request) { current?.cancel(); return }
      recorder.current = current
      started.current = performance.now()
      setSeconds(0); setRunning(true)
    } catch (reason) {
      if (alive.current && opening.current === request) setError(reason instanceof Error ? reason.message : '无法开始录音。')
    } finally {
      window.clearTimeout(request.timeout)
      // A late result from a cancelled attempt must not unlock or overwrite a newer attempt.
      if (opening.current === request) { opening.current = undefined; if (alive.current) setBusy(false) }
    }
  }
  useEffect(() => {
    if (!running) return
    const tick = () => {
      if (started.current === undefined) return
      const elapsed = elapsedSeconds(started.current, performance.now(), maximum)
      setSeconds(elapsed)
      if (elapsed >= maximum) void stop()
    }
    const timer = window.setInterval(tick, 100)
    return () => window.clearInterval(timer)
  }, [maximum, running, stop])
  return { start, stop, running, busy, seconds, error, timedOut }
}
