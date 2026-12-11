import { forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { examsApi } from '../api'
import { RecordsContext } from '../learn/recordsContext'
import { usePlayer } from '../shell/playerContext'
import { LIVE_EXAMINER_MODEL, oralExaminerServiceOf, type VoiceService } from '../../../server/voicePreferences.mjs'
import type { MockRecordingHandle } from './MockRecording'
import { createLivePlayer, startLiveMicrophone, type LiveMicrophone, type LivePlayer } from './liveAudio'
import { createLiveSession, type LiveSession, type LiveState, type LiveTurn } from './liveSession'

/** 设置 › 语音与朗读 › 口语考官: 'google' is the live examiner; anything else records on this Mac as before. */
export function useOralExaminerService(): VoiceService {
  return oralExaminerServiceOf(useContext(RecordsContext)?.records?.settings)
}

interface Unsaved { partId: string; turns: LiveTurn[]; transcriptSaved: boolean; recording?: Blob }
const STATUS: Record<LiveState, string> = { idle: '', connecting: '正在接通考官…', live: '考官在线，直接说话。', reconnecting: '正在续接考官…', ended: '', failed: '' }

/**
 * The oral exam with a live examiner (Google gemini-4-live), in place of MockRecording when the learner chose it.
 * While it runs, the learner's voice goes to Google and the examiner answers aloud; afterwards both sides, as
 * transcribed, become this oral's transcript and the learner's side is kept as its recording. Nothing here marks:
 * advice and self-assessment come after the exam as before. A failure says why and is never replaced by anything else.
 */
export const LiveExaminer = forwardRef<MockRecordingHandle, { mockId?: string; activityId: string; maximum: number; disabled: boolean; recordings: string[]; onSaved: () => void }>(function LiveExaminer({ mockId, activityId, maximum, disabled, recordings, onSaved }, ref) {
  const session = useRef<LiveSession | undefined>(undefined), microphone = useRef<LiveMicrophone | undefined>(undefined), speaker = useRef<LivePlayer | undefined>(undefined)
  const unsaved = useRef<Unsaved | undefined>(undefined), saving = useRef<Promise<void> | undefined>(undefined), alive = useRef(true), opening = useRef(false)
  const [state, setState] = useState<LiveState>('idle'), [turns, setTurns] = useState<LiveTurn[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [pending, setPending] = useState(false), [saved, setSaved] = useState(false)
  const { player } = usePlayer()
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight }, [turns])

  const save = async () => {
    const work = unsaved.current
    if (!work) return
    if (!work.transcriptSaved && work.turns.length) { await examsApi.oralLiveTranscript(activityId, work.partId, work.turns); work.transcriptSaved = true }
    if (work.recording) {
      if (mockId) await examsApi.mockRecording(mockId, work.recording)
      else await examsApi.practiceRecording(activityId, work.recording)
      work.recording = undefined
    }
    unsaved.current = undefined
  }
  /** Ends the conversation, then saves its transcript and the learner's recording. Throws when the save fails, so nothing is submitted over it. */
  const stop = async () => {
    if (saving.current) return saving.current
    const talk = session.current, mic = microphone.current
    session.current = undefined; microphone.current = undefined
    if (!talk && !mic && !unsaved.current) return
    if (alive.current) setBusy(true)
    const work = (async () => {
      if (talk || mic) {
        const said = talk?.stop() ?? []
        speaker.current?.close(); speaker.current = undefined
        const recording = await mic?.stop().catch(() => undefined)
        if (said.length || recording) unsaved.current = { partId: `live-${crypto.randomUUID()}`, turns: said, transcriptSaved: false, recording }
      }
      const had = Boolean(unsaved.current)
      await save()
      if (alive.current) { setPending(false); setError(''); if (had) { setSaved(true); onSaved() } }
    })()
    saving.current = work
    try { await work } catch (reason) {
      if (alive.current) { setPending(Boolean(unsaved.current)); setError(reason instanceof Error ? reason.message : '考官对话保存失败。') }
      throw reason
    } finally { saving.current = undefined; if (alive.current) setBusy(false) }
  }
  useImperativeHandle(ref, () => ({ stop }))
  // Leaving the page, a pause or time running out ends the conversation and saves it.
  const stopRef = useRef(stop)
  useEffect(() => { stopRef.current = stop })
  useEffect(() => { alive.current = true; return () => { alive.current = false; void stopRef.current().catch(() => {}) } }, [])
  useEffect(() => { if (disabled) void stopRef.current().catch(() => {}) }, [disabled])

  const start = async () => {
    if (opening.current || session.current || saving.current || unsaved.current) return
    opening.current = true
    setBusy(true); setError(''); setSaved(false); setTurns([]); player.pause()
    try {
      const talk = createLiveSession({
        ticket: (handle) => examsApi.oralLiveToken(activityId, handle),
        onAudio: (pcm) => speaker.current?.play(pcm),
        onInterrupted: () => speaker.current?.flush(),
        onTurns: (value) => { if (alive.current) setTurns(value) },
        onState: (next, message) => {
          if (!alive.current) return
          setState(next)
          if (next === 'failed') { speaker.current?.flush(); setError(message ?? '考官已断开。') }
          else if (next === 'live') setError('')
        },
      })
      // The microphone first: without it there is nothing to send, and nothing is sent.
      const mic = await startLiveMicrophone((pcm) => talk.sendAudio(pcm), maximum)
      if (!alive.current) { void mic.stop(); return }
      speaker.current = createLivePlayer()
      microphone.current = mic; session.current = talk
      talk.start()
    } catch (reason) { if (alive.current) setError(reason instanceof Error ? reason.message : '麦克风不可用，考官没有接通。') }
    finally { opening.current = false; if (alive.current) setBusy(false) }
  }
  const running = Boolean(session.current) && state !== 'ended'
  return <div>
    <p className="note3">考官由 Google {LIVE_EXAMINER_MODEL} 实时扮演：对话期间你的声音和考官指令会发给 Google，题目原文不发送，考官会先问你选了哪个题。建议戴耳机。考官不打分，交卷后照常自评。</p>
    <div className="row3">
      <button className="btn3" type="button" disabled={disabled || busy || pending} onClick={() => void (running ? stop() : start()).catch(() => {})}>{busy ? '请稍候…' : running ? '结束对话并保存' : saved ? '再开始一段对话' : '开始和考官对话'}</button>
      {running && state === 'failed' && <button className="btn3 quiet" type="button" disabled={disabled || busy} onClick={() => session.current?.start()}>重新连接考官</button>}
    </div>
    {running && STATUS[state] && <p className="note3" role="status">{STATUS[state]}</p>}
    {saved && !running && <p className="note3" role="status">对话已保存，交卷后可以在转写稿里看到并修改。</p>}
    {error && <p className="error3" role="alert">{error}{running && state === 'failed' && ' 不会改用本机代替；也可以结束对话后直接交卷。'}</p>}
    {pending && <p className="row3"><button type="button" className="btn3" disabled={busy} onClick={() => void stop().catch(() => {})}>重试保存对话</button><button type="button" className="btn3 quiet" disabled={busy} onClick={() => { unsaved.current = undefined; setPending(false); setError('') }}>不保存这段对话</button></p>}
    {turns.length > 0 && <div ref={log} role="log" aria-label="考官对话" tabIndex={0} lang="fr" style={{ maxHeight: '14em', overflowY: 'auto' }}>
      {turns.map((turn, index) => <p key={index}><span className="note3" lang="zh-Hans">{turn.role === 'examiner' ? '考官' : '你'}</span> {turn.text}</p>)}
    </div>}
    {recordings.map((recording, i) => <p key={recording}><button type="button" className="btn3 quiet" disabled={disabled || running || busy} onClick={() => void player.play({ key: `mock-recording:${recording}`, src: `/api/learn/exams/recordings/${recording}`, title: `口语录音 ${i + 1}` })}>回放口语录音 {i + 1}</button></p>)}
  </div>
})
