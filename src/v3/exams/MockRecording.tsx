import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { examsApi } from '../api'
import { startSpeechRecorder, type SpeechRecorder } from '../speaking/recorder'
import { usePlayer } from '../shell/playerContext'

export interface MockRecordingHandle { stop: () => Promise<void> }
export const MockRecording = forwardRef<MockRecordingHandle, { mockId?: string; activityId?: string; maximum: number; disabled: boolean; recordings: string[]; onSaved: () => void }>(function MockRecording({ mockId, activityId, maximum, disabled, recordings, onSaved }, ref) {
  const recorder = useRef<SpeechRecorder | undefined>(undefined), pending = useRef<AbortController | undefined>(undefined)
  const saving = useRef<Promise<void> | undefined>(undefined), alive = useRef(true)
  const upload = useRef<Blob | undefined>(undefined)
  const [running, setRunning] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [unsaved, setUnsaved] = useState(false)
  const { player } = usePlayer()
  const stop = async () => {
    pending.current?.abort(); pending.current = undefined
    if (saving.current) return saving.current
    const recording = recorder.current; recorder.current = undefined
    if (!recording && !upload.current) { if (alive.current) setBusy(false); return }
    if (alive.current) { setRunning(false); setBusy(true) }
    const work = (async () => {
      if (recording) upload.current = (await recording.stop()).playback
      if (mockId) await examsApi.mockRecording(mockId, upload.current!)
      else if (activityId) await examsApi.practiceRecording(activityId, upload.current!)
      else throw new Error('录音活动不存在。')
      upload.current = undefined
      if (alive.current) { setUnsaved(false); setError(''); onSaved() }
    })()
    saving.current = work
    try { await work } catch (reason) { if (alive.current) { setUnsaved(Boolean(upload.current)); setError(reason instanceof Error ? reason.message : '录音保存失败。') } throw reason }
    finally { saving.current = undefined; if (alive.current) setBusy(false) }
  }
  useImperativeHandle(ref, () => ({ stop }))
  // Navigation stops and saves a live recording; no transcription or remote request.
  const stopRef = useRef(stop)
  useEffect(() => { stopRef.current = stop })
  useEffect(() => { alive.current = true; return () => { alive.current = false; void stopRef.current().catch(() => {}) } }, [])
  useEffect(() => { if (disabled) void stopRef.current().catch(() => {}) }, [disabled])
  const start = async () => {
    if (recorder.current || pending.current || saving.current || upload.current) return
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError(''); player.pause()
    const timeout = window.setTimeout(() => controller.abort(new Error('麦克风还没打开，可以不录音完成。')), 15000)
    try {
      const take = await startSpeechRecorder(maximum, controller.signal)
      if (!alive.current || controller.signal.aborted) { take.cancel(); return }
      recorder.current = take; setRunning(true)
    } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : '麦克风不可用，可以不录音完成。') }
    finally { window.clearTimeout(timeout); if (pending.current === controller) pending.current = undefined; if (alive.current) setBusy(false) }
  }
  return <div>
    <p className="note3">录音可选。麦克风不可用时，也可以完成口语考试。</p>
    <button className="btn3" type="button" disabled={disabled || busy || unsaved} onClick={() => void (running ? stop() : start()).catch(() => {})}>{busy ? '正在保存或打开麦克风…' : running ? '停止录音并保存' : '开始录音'}</button>
    {error && <p className="error3" role="alert">{error}</p>}
    {unsaved && <p className="row3"><button type="button" className="btn3" disabled={busy} onClick={() => void stop().catch(() => {})}>重试保存录音</button><button type="button" className="btn3 quiet" disabled={busy} onClick={() => { upload.current = undefined; setUnsaved(false); setError('') }}>不保存这段录音</button></p>}
    {recordings.map((recording, i) => <p key={recording}><button type="button" className="btn3 quiet" disabled={disabled || running || busy} onClick={() => void player.play({ key: `mock-recording:${recording}`, src: `/api/learn/exams/recordings/${recording}`, title: `口语录音 ${i + 1}` })}>回放口语录音 {i + 1}</button></p>)}
  </div>
})
