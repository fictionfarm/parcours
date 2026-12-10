import { useEffect, useRef, useState } from 'react'
import { speakingApi } from '../api'
import { clockLabel } from '../learn/speaking'
import { AudioPlayback } from './AudioPlayback'
import { useTimedRecording, type TimedTake } from './useTimedRecording'
import { SettingsLink } from '../shell/settingsLink'

interface RecordingTurnProps {
  disabled?: boolean; maximum: number; target?: number; take?: TimedTake; onTake: (take: TimedTake) => void;
  transcript: string; onTranscript: (text: string) => void; onActivity: (active: boolean) => void; beforeStart?: () => void; label: string;
  typed: boolean; onType: () => void; inputLabel: string
  primaryAction?: boolean; allowTyping?: boolean; microphoneHint?: string; transcriptHelp?: string; onTranscriptBlur?: () => void
  onTranscribed?: (value: { text: string; modelId: string }) => void
}

/** Switching modes unmounts the recorder and cancels both startup and in-flight transcription. */
export function RecordingTurn(props: RecordingTurnProps) {
  return props.typed ? <TypedTurn {...props} /> : <RecordedTurn {...props} />
}
function TypedTurn({ transcript, onTranscript, label, disabled }: RecordingTurnProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  return <div className="speaking3-turn">
    <p className="note3">直接输入文字，不做语音识别评价。</p>
    <label className="writing3-label" htmlFor="speaking-transcript">{label}文字</label>
    <textarea id="speaking-transcript" ref={input} lang="fr" value={transcript} maxLength={6000} disabled={disabled} onChange={(event) => onTranscript(event.target.value)} />
  </div>
}
function RecordedTurn({ maximum, target, take, onTake, transcript, onTranscript, onActivity, beforeStart, label, disabled = false, onType, inputLabel,
  primaryAction = true, allowTyping = true, microphoneHint, transcriptHelp, onTranscriptBlur, onTranscribed }: RecordingTurnProps) {
  const timer = useTimedRecording(maximum, onTake)
  const [completed, setCompleted] = useState<{ take: TimedTake; attempt: number }>()
  const [error, setError] = useState<string>()
  // Only a failed transcription can mean the model is missing; silence or a short take is not fixed in 设置.
  const [modelHint, setModelHint] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const transcribing = Boolean(take?.audio) && (completed?.take !== take || completed?.attempt !== attempt)
  const input = useRef<HTMLTextAreaElement>(null)
  const change = useRef(onTranscript)
  const transcribed = useRef(onTranscribed)
  const stopButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { change.current = onTranscript }, [onTranscript])
  useEffect(() => { transcribed.current = onTranscribed }, [onTranscribed])
  useEffect(() => { onActivity(timer.running || timer.busy || transcribing) }, [onActivity, timer.running, timer.busy, transcribing])
  useEffect(() => { if (take && !transcribing) input.current?.focus() }, [take, transcribing])
  useEffect(() => { if (timer.running) stopButton.current?.focus() }, [timer.running])
  useEffect(() => {
    if (!take?.audio) return
    const controller = new AbortController()
    speakingApi.transcribe(take.audio.wav, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      change.current(value.text.slice(0, 6000))
      transcribed.current?.({ text: value.text, modelId: value.modelId ?? '' })
      setModelHint(false)
      if (value.noSpeech) setError('没有听到说话，请靠近麦克风重录。')
      else if (value.truncated || value.text.length > 6000) setError('转写没有包含整段录音，请回放并补正文字。')
      else if (!value.text.trim()) setError('没有识别出文字，请回放后重录，或只保留本次录音练习。')
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) { setModelHint(true); setError(reason instanceof Error ? reason.message : '本机转写失败，请重试。') }
    }).finally(() => {
      if (!controller.signal.aborted) { setCompleted({ take, attempt }) }
    })
    return () => controller.abort()
  }, [take, attempt])
  return <div className="speaking3-turn">
    <p className="note3">{target ? `目标 ${clockLabel(target)} · ` : ''}最长 {clockLabel(maximum)}，到时自动停止。录音只在本次练习中保留。</p>
    {timer.running && <p role="timer" aria-label={`${label}录音用时`} className="speaking3-clock">{clockLabel(Math.floor(timer.seconds))}</p>}
    <p className="row3">
      {timer.running ? <button ref={stopButton} type="button" className={`btn3${primaryAction ? ' primary' : ''}`} onClick={() => void timer.stop()}>停止</button>
        : <button type="button" className={`btn3${!take && primaryAction ? ' primary' : ''}`} disabled={disabled || timer.busy || transcribing} onClick={() => { beforeStart?.(); setError(undefined); void timer.start() }}>{timer.busy ? '正在打开麦克风…' : take ? '重录' : '开始录音'}</button>}
      {allowTyping && <button type="button" className="btn3 quiet" disabled={disabled} onClick={() => { beforeStart?.(); onType() }}>{inputLabel}</button>}
    </p>
    {timer.error && <p className="error3" role="alert">{timer.timedOut
      ? `麦克风还没打开。请看看屏幕上有没有权限窗口${allowTyping ? `；也可以不录音，直接输入你的${label === '陈述' ? '陈述' : '回答'}。` : '。'}`
      : timer.error}{microphoneHint}</p>}
    {take?.audio && !timer.running && <>
      <AudioPlayback blob={take.audio.playback} label={`回放${label}`} />
      <p className="note3" role="status">{transcribing ? '正在本机转写…' : transcriptHelp ?? '可以改正识别错误；后面的分析使用你确认的文字。'}</p>
      {error && <div className="error3" role="alert"><p>{error}</p><p className="row3"><button type="button" className="btn3" disabled={disabled || transcribing} onClick={() => { setError(undefined); setAttempt((value) => value + 1) }}>重试转写</button>{modelHint && <SettingsLink className="btn3">到设置安装转写模型</SettingsLink>}</p></div>}
      <label className="writing3-label" htmlFor="speaking-transcript">{label}文字</label>
      <textarea id="speaking-transcript" ref={input} lang="fr" value={transcript} maxLength={6000} disabled={disabled || transcribing} onChange={(event) => onTranscript(event.target.value)}
        // Judged from this render, not from onActivity: that reaches the parent in an effect, so a blur right
        // after the field is enabled would still see « transcribing » there and be dropped.
        onBlur={() => { if (!timer.running && !timer.busy && !transcribing) onTranscriptBlur?.() }} />
    </>}
  </div>
}
