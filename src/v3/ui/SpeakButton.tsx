import { useId } from 'react'
import { useSpeech } from './useSpeech'
import { SettingsLink } from '../shell/settingsLink'

export function SpeakButton(props: { text: string; label?: string }) {
  return <SpeechControl key={props.text} {...props} />
}
function SpeechControl({ text, label }: { text: string; label?: string }) {
  const { state, error, speak } = useSpeech()
  const errorId = useId()
  return <span className="speak5">
    <button type="button" className="btn3 quiet speak5-button" disabled={!text.trim()} aria-label={`${label ? `${label} · ` : ""}朗读 ‹${text}›`}
      data-motion-label={label ?? ""} aria-pressed={state === 'playing'} aria-busy={state === 'loading'} aria-describedby={error ? errorId : undefined}
      title={state === 'playing' ? '停止朗读' : state === 'loading' ? '正在生成，再点取消' : label ?? '朗读'} onClick={() => void speak(text)}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M11 4 6 8H3v8h3l5 4Z" /><path d={state === 'playing' ? 'M16 8v8m4-8v8' : 'M15 8q4 4 0 8m3-11q7 7 0 14'} /></svg>
      {label && <span>{label}</span>}<span className="speak5-status" role="status">{state === 'loading' ? '正在生成…' : state === 'playing' ? '停止' : state === 'error' ? '重试' : ''}</span>
    </button>
    {error && <span id={errorId} className="speak5-error" role="alert">{error} <SettingsLink>检查语音设置</SettingsLink></span>}
  </span>
}
