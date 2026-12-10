import { useEffect, useRef, useState } from 'react'
import { ApiError, audioAnalysisApi } from '../api'
import type { AudioAnalysis, AudioAnalysisMode, ReferenceDiffKind } from '../learn/types'
import { SettingsLink } from '../shell/settingsLink'
import { useAudioAnalysisStatus, type AudioAnalysisStatusState } from './useAudioAnalysisStatus'

const DIFF_LABELS: Record<ReferenceDiffKind, { text: string; tone: 'rose' | 'oat' | 'mauve' }> = {
  omitted: { text: '漏读', tone: 'rose' },
  added: { text: '加读', tone: 'oat' },
  misread: { text: '读错', tone: 'mauve' },
}

export function AudioAnalysisResult({ analysis, heading }: { analysis: AudioAnalysis; heading?: string }) {
  const pauses = analysis.pauses
  return <div className="audio-analysis3-result" aria-label={heading ? `${heading}录音分析结果` : '录音分析结果'}>
    {heading && <h3>{heading}</h3>}
    <dl className="audio-analysis3-metrics">
      <div>
        <dt>语速</dt>
        <dd>{analysis.wordsPerMinute !== null ? `${analysis.wordsPerMinute} 词/分钟` : '未确定'}</dd>
      </div>
      <div>
        <dt>明显停顿</dt>
        <dd>{pauses?.count !== null && pauses?.count !== undefined ? `${pauses.count} 次` : '未确定'}</dd>
      </div>
      <div>
        <dt>最长停顿</dt>
        <dd>{pauses?.longestSeconds !== null && pauses?.longestSeconds !== undefined ? `${pauses.longestSeconds.toFixed(1)} 秒` : '未确定'}</dd>
      </div>
      <div>
        <dt>填充词</dt>
        <dd>{pauses ? (pauses.fillers.length ? <span lang="fr">{pauses.fillers.join('、')}</span> : '无') : '未确定'}</dd>
      </div>
    </dl>

    <h4>逐字转写</h4>
    {analysis.transcript ? <p className="speaking3-quote" lang="fr">{analysis.transcript}</p> : <p className="note3">未能可靠转写出这段录音。</p>}

    <h4>发音问题</h4>
    {analysis.pronunciation.length > 0 ? <ol className="audio-analysis3-list">
      {analysis.pronunciation.map((item, index) => <li key={`${item.word}-${index}`}>
        <p><strong lang="fr">{item.word}</strong> · 听到 <span lang="fr">{item.heard}</span> · 应该 <span lang="fr">{item.expected}</span></p>
        {item.noteZh && <p className="note3">{item.noteZh}</p>}
      </li>)}
    </ol> : <p className="note3">未发现明显影响理解的发音问题。</p>}

    {analysis.referenceDiffs !== null && <>
      <h4>与原文差异</h4>
      {analysis.referenceDiffs.length > 0 ? <ul className="audio-analysis3-list">
        {analysis.referenceDiffs.map((diff, index) => {
          const badge = DIFF_LABELS[diff.kind]
          return <li key={`${diff.kind}-${index}`}>
            <span className="v8-tag" data-tone={badge.tone}>{badge.text}</span>{' '}
            {diff.kind === 'omitted' && <>原文 <span lang="fr">{diff.expected}</span></>}
            {diff.kind === 'added' && <>多读 <span lang="fr">{diff.actual}</span></>}
            {diff.kind === 'misread' && <>原文 <span lang="fr">{diff.expected}</span> → 读成 <span lang="fr">{diff.actual}</span></>}
          </li>
        })}
      </ul> : <p className="note3">与原文基本一致，未发现明显漏读、加读或读错。</p>}
    </>}

    <h4>下一步建议</h4>
    {analysis.suggestionsZh.length > 0 ? <ul className="audio-analysis3-suggestions">
      {analysis.suggestionsZh.map((tip, index) => <li key={index}>{tip}</li>)}
    </ul> : <p className="note3">本次没有把握给出具体练习建议。</p>}

    <p className="note3">音频分析由 Google Gemini（{analysis.model}）生成，可能有错。</p>
  </div>
}

export interface AudioAnalysisPanelProps {
  blob: Blob
  mode: AudioAnalysisMode
  referenceText?: string
  prompt?: string
  analysis?: AudioAnalysis
  onAnalysis: (result: AudioAnalysis) => void
  label?: string
  disabled?: boolean
  /** Shared status from parent so multiple panels on one screen query /api/audio/status once. */
  status?: AudioAnalysisStatusState
}

/** Explicit opt-in recording analysis: sends audio to Google Gemini only when the learner clicks 分析录音. */
export function AudioAnalysisPanel({ blob, mode, referenceText, prompt, analysis, onAnalysis, label, disabled = false, status: sharedStatus }: AudioAnalysisPanelProps) {
  const ownStatus = useAudioAnalysisStatus(sharedStatus === undefined)
  const status = sharedStatus ?? ownStatus
  const [pendingBlob, setPendingBlob] = useState<Blob>()
  const [error, setError] = useState<{ blob: Blob; message: string; code?: string }>()
  const request = useRef<AbortController | undefined>(undefined)

  useEffect(() => () => { request.current?.abort(); request.current = undefined }, [blob])

  const pending = pendingBlob === blob
  const activeError = error?.blob === blob ? error : undefined
  const unconfigured = status.state === 'ready' && !status.data.configured
  const checking = status.state === 'loading'
  const buttonText = pending ? '正在分析录音…' : activeError ? '重试分析录音' : analysis ? '重新分析录音' : '分析录音'

  const run = async () => {
    if (disabled || pending || unconfigured) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setPendingBlob(blob)
    setError(undefined)
    try {
      const value = await audioAnalysisApi.analyze({ blob, mode, referenceText, prompt }, controller.signal)
      if (!controller.signal.aborted) onAnalysis(value)
    } catch (reason) {
      if (controller.signal.aborted) return
      const message = reason instanceof Error ? reason.message : '录音分析失败，请重试。'
      const code = reason instanceof ApiError ? reason.code : undefined
      setError({ blob, message, code })
    } finally {
      if (request.current === controller) {
        request.current = undefined
        if (!controller.signal.aborted) setPendingBlob((current) => current === blob ? undefined : current)
      }
    }
  }

  return <div className="audio-analysis3">
    <div className="row3 audio-analysis3-actions">
      {unconfigured ? <>
        <SettingsLink className="btn3">到设置填写 Gemini 密钥</SettingsLink>
        <span className="note3">填了 Gemini 密钥才能分析；点「分析录音」后，录音会发给 Google。</span>
      </> : <>
        <button type="button" className="btn3" disabled={disabled || pending || checking} aria-label={label ? `${buttonText}（${label}）` : undefined} onClick={() => void run()}>
          {buttonText}
        </button>
        <span className="note3">{checking ? '正在检查 Gemini 密钥状态…' : '点后录音会发给 Google。'}</span>
      </>}
    </div>
    {pending && <p className="note3" role="status">正在发送给 Google Gemini 分析这段录音…</p>}
    {activeError && <div className="error3" role="alert">
      <p>{activeError.message}</p>
      {(activeError.code === 'missing_key' || activeError.code === 'invalid_key') && <p className="row3"><SettingsLink className="btn3">到设置检查 Gemini 密钥</SettingsLink></p>}
    </div>}
    {analysis && <AudioAnalysisResult analysis={analysis} />}
  </div>
}
