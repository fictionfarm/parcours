import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listeningApi } from '../api'
import { useRecords } from '../learn/recordsContext'
import { gradeListeningSentence, listeningRecordCategories, type ListeningQuestions, type ListeningRetellFeedback } from '../learn/listening'
import type { ListeningRecord } from '../learn/types'
import { PageHead } from '../ui/PageHead'
import { Panel } from '../ui/Panel'
import { ScrollArea } from '../ui/ScrollArea'
import { TranscriptReading } from '../reading/TranscriptReading'
import { listeningPreparationSeconds } from './preparation'
import { ListeningAnswers } from './ListeningAnswers'
import { ListeningRetellResult } from './ListeningRetellResult'
import './listening7.css'
import { archiveAt } from '../shell/navigation'

export function ListeningSavedResult({ sessionId, onAnother, doneTo }: { sessionId: string; onAnother?: () => void; doneTo?: string }) {
  const { records, error } = useRecords()
  const record = records?.listening.find((row) => row.sessionId === sessionId)
  if (record) return <SavedResult key={record.sessionId} record={record} onAnother={onAnother} doneTo={doneTo} />
  return <div className="page3 rd-listen"><PageHead title="听力结果" /><p role="status">{error ?? (records ? '没有找到这次听力记录。' : '正在读取听力记录…')}</p><Link to={archiveAt('听')}>回到我的听力记录</Link></div>
}

/** GET-only review. Missing files never trigger generation, transcript fetching or a new attempt. */
function SavedResult({ record, onAnother, doneTo }: { record: ListeningRecord; onAnother?: () => void; doneTo?: string }) {
  const [loaded, setLoaded] = useState<{ questions?: ListeningQuestions; feedback?: ListeningRetellFeedback; notes: string[] }>()
  const { records } = useRecords()
  const [estimate, setEstimate] = useState<number>()
  const [located, setLocated] = useState<{ evidence: string; serial: number }>()
  const heading = useRef<HTMLHeadingElement>(null)
  const fromCatalogue = useSearchParams()[0].get('from') === 'listening'
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const notes: string[] = []
      const [questions, feedback] = await Promise.all([
        record.questionCacheKey ? listeningApi.cachedQuestions(record.questionCacheKey, controller.signal).catch(() => { notes.push('题目缓存不可用，无法显示题目、原文和依据。'); return undefined })
          : (notes.push('这条旧记录没有题目缓存编号，无法显示题目、原文和依据。'), undefined),
        record.retell?.feedbackId ? listeningApi.feedback(record.retell.feedbackId, controller.signal).catch(() => { notes.push('复述反馈文件不可用，保留已保存的复述与汇总。'); return undefined })
          : undefined,
      ])
      if (!record.responses) notes.push('这条旧记录没有逐题答案，无法还原逐题判定和听写差异。')
      else if (questions && questions.questions.length !== record.responses.length) notes.push('缓存题数与记录不一致，无法还原逐题判定。')
      if (record.retell && record.retell.mode !== 'skipped' && !record.retell.feedbackId) notes.push('这次没有已保存的复述反馈。')
      if (!controller.signal.aborted) setLoaded({ questions, feedback, notes })
    })()
    return () => controller.abort()
  }, [record.questionCacheKey, record.retell, record.responses])
  const result = loaded?.questions
  useEffect(() => {
    if (!loaded) return
    const controller = new AbortController()
    void listeningApi.questionOptions(result?.material ?? { source: { id: record.sourceId, name: '', minutes: 0 },
      episode: { id: record.episodeId, title: record.title, pageUrl: '', audioUrl: '', publishedAt: '', duration: '' },
      ...(record.sourceRef?.kind === 'textbook' && record.sourceRef.media ? { textbook: record.sourceRef.id, media: record.sourceRef.media } : {}) }, controller.signal).then((v) => { if (!controller.signal.aborted) setEstimate(v.estimatedSeconds) }).catch(() => {})
    return () => controller.abort()
  }, [loaded, result?.material, record.sourceId, record.episodeId, record.title, record.sourceRef])
  const responses = result?.questions.length === record.responses?.length ? record.responses : undefined
  const locate = (evidence: string) => setLocated((value) => ({ evidence, serial: (value?.serial ?? 0) + 1 }))
  const feedback = loaded?.feedback
  return <div className="page3 session3 listening3 page5-fixed rd-listen rd-listen-result">
    <PageHead title="结果与原文" headingRef={heading} info="已保存的听力结果" />
    <div className="page5-columns listening5-columns">
      <section className="page5-stack"><ScrollArea className="page5-scroll" label="听力结果与复述">
        <h2 lang="fr">{record.title}</h2>
        <p className="fluency3-score" role="status">{record.total} 题，答对 {record.correct} 题。</p>
        <p role="status" aria-label="各类答题结果">{listeningRecordCategories(record) || '这条旧记录没有分类统计。'}</p>
        {record.questionMode && <p className="note3">{record.questionMode === 'redo' ? '重做上次的题' : '新题组'}</p>}
        {record.retellComparison === false && <p className="note3">这组没有核对过的复述要点，复述只保存，不对照。</p>}
        {record.level && <p className="note3">{record.levelSource === 'programme' ? '按节目等级' : '按单元等级'} {record.level} 出题</p>}
        {record.playCount !== undefined && <p className="note3">已播放 {record.playCount} 遍</p>}
        {!loaded && <p role="status">正在读取已保存的题目与反馈…</p>}
        {loaded?.notes.map((note) => <p className="note3" key={note}>{note}</p>)}
        <ListeningRetellResult retell={record.retell} feedback={feedback} points={result?.points ?? []} pending={false}
          onLocate={locate} />
      </ScrollArea><div className="page5-footer">
        {record.questionCacheKey && loaded && <>
          {result?.filtered && result.questions.length > 0 ? <Link className="btn3" to={`/listening?repeat=${record.questionCacheKey}&questions=redo`}>重做上次的题</Link> : <span className="note3">旧题组不可用，会重新出题。</span>}
          <Link className="btn3" to={`/listening?repeat=${record.questionCacheKey}&questions=new`}>出一组新题</Link>
          <span className="note3">新题预计约 {Math.max(1, Math.round((estimate ?? listeningPreparationSeconds(records?.settings.reasoningEffort)) / 60))} 分钟。</span>
        </>}
        {onAnother && <><button type="button" className="btn3 primary" aria-describedby="listening-another-note" onClick={onAnother}>再听一期</button><span id="listening-another-note" className="note3">会为新的一期出题，约需几分钟</span></>}
        {doneTo && <Link className="btn3" to={doneTo}>完成</Link>}
        {fromCatalogue ? <Link className="btn3" to={record.sourceRef?.kind === 'textbook' ? '/listening' : '/listening?tab=rfi'}>回到盲听目录</Link>
          : <Link className="btn3" to={archiveAt('听')}>回到我的听力记录</Link>}
      </div></section>
      <Panel tone="rose" className="page5-stack" data-primary><ScrollArea className="page5-scroll" label="听力逐题结果与原文">
        {result && responses && <ListeningAnswers questions={result.questions} answers={responses} onLocate={locate} />}
        {result?.transcript && <section className="listening3-transcript"><h2>{record.sourceRef?.kind === 'textbook' ? '教材原文' : result.transcript.accuracy === 'asr' ? '机器转写 · 仅供大意题参考' : '官方文稿'}</h2>
          <TranscriptReading source={record.sourceRef} text={result.transcript.text} label={record.sourceRef?.kind === 'textbook' ? '听力原文' : undefined}
            blindEvidence={result.questions.map((q) => q.evidence)} located={located}
            dictations={responses ? result.questions.flatMap((q, i) => q.kind === 'sentence' ? [{ evidence: q.evidence, words: gradeListeningSentence(q.answer, String(responses[i] ?? '')).words }] : []) : []} />
        </section>}
      </ScrollArea></Panel>
    </div>
  </div>
}
