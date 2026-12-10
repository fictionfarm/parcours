import { PageHead } from '../ui/PageHead'
import { Workspace } from '../ui/Workspace'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useRecords } from '../learn/recordsContext'
import { recordId } from '../learn/outbox'
import { clockLabel, debateRetellSource, defaultRetellSource, durationLabel, retellSummary, RETELL_SECONDS, SPEAKING_DOCUMENTS, type RetellSource } from '../learn/speaking'
import { AudioPlayback } from '../speaking/AudioPlayback'
import { AudioAnalysisPanel } from '../speaking/AudioAnalysisPanel'
import { useAudioAnalysisStatus } from '../speaking/useAudioAnalysisStatus'
import { useTimedRecording, type TimedTake } from '../speaking/useTimedRecording'
import type { AudioAnalysis } from '../learn/types'
import { useActivity } from '../learn/activity'
import { usePlayer } from '../shell/playerContext'
import { assetUrl, mediaLabel } from '../textbook/model'
import { useLearningStep } from '../shell/stepContext'
import './drills7.css'
import './drill8.css'

export function RetellPage() {
  const { records, error } = useRecords()
  const activity = useActivity()
  const [params] = useSearchParams()
  if (error) return <div className="page3"><p className="error3">{error}</p></div>
  if (!records || !activity.ready) return <div className="page3"><p className="note3">正在准备复述…</p></div>
  if (params.has('activity') && (activity.task?.kind !== 'retell' || !activity.task.media.length)) return <div className="page3"><p role="alert">这次复述的本单元音频暂时不可用。</p><Link to="/">回到今天</Link></div>
  const medium = activity.task?.media[0]
  return <RetellRunner key={`${params}:${medium?.id ?? 'free'}`} initial={medium ? { source: 'textbook', sourceId: medium.id, title: mediaLabel(medium), text: '先听本单元音频，再用自己的话复述同一段内容。' } : defaultRetellSource(records.reading, records.speaking)} />
}
function RetellRunner({ initial }: { initial: RetellSource }) {
  const { recordFluency } = useRecords()
  const activity = useActivity(), { player } = usePlayer()
  const navigate = useNavigate()
  const [source, setSource] = useState(initial)
  const [stage, setStage] = useState<'choose' | 'round' | 'summary'>('choose')
  const [record, setRecord] = useState(false)
  const [rounds, setRounds] = useState<TimedTake[]>([])
  const [analyses, setAnalyses] = useState<Partial<Record<1 | 2 | 3, AudioAnalysis>>>({})
  const [sessionId] = useState(() => `f-retell-${crypto.randomUUID()}`)
  const [pending, setPending] = useState(false)
  // The record's clientId: 重试保存 after the queue already saved it is answered with the stored row, not written twice.
  const [clientId] = useState(recordId)
  const [error, setError] = useState<string>()
  const locked = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const audioStatus = useAudioAnalysisStatus(stage === 'summary' && rounds.some((take) => Boolean(take.audio)))
  useEffect(() => { heading.current?.focus(); document.getElementById('main-content')?.scrollTo({ top: 0 }) }, [stage])
  // Both ways out save first. 再来一轮 comes back to choosing: a new `n` in the address is a new runner (RetellPage's key).
  const save = async (again = false) => {
    if (locked.current || rounds.length !== 3) return
    locked.current = true; setPending(true); setError(undefined)
    const audioAnalyses = ([1, 2, 3] as const).flatMap((round) => {
      const analysis = analyses[round]
      return analysis ? [{ round, analysis }] : []
    })
    try {
      await recordFluency({ kind: 'retell', source: source.source, sourceId: source.sourceId, rounds: [rounds[0].seconds, rounds[1].seconds, rounds[2].seconds],
        ...(audioAnalyses.length ? { audioAnalyses } : {}), sessionId, ...activity.context, clientId })
      await navigate(again ? `/retell?${new URLSearchParams({ n: Date.now().toString(36) })}` : activity.task ? '/' : '/practice/fluency')
    } catch (reason) { setError(reason instanceof Error ? reason.message : '复述记录没有保存上。') }
    finally { locked.current = false; setPending(false) }
  }
  useLearningStep({ title: '4 / 3 / 2 限时复述', progress: stage === 'choose' ? '选内容' : stage === 'summary' ? '小结' : `第 ${rounds.length + 1} / 3 轮`, ratio: rounds.length / 3, skill: '复述' })
  // The source's title is shown once, beside the work (the aside), not again inside it.
  return <div className="page3 session3 speaking3 page5-fixed rd-drill v8-page v8-drill" data-wide="">
    <PageHead title={stage === 'summary' ? '4/3/2 复述小结' : '4/3/2 复述'} headingRef={heading} hideTitle />
    {stage === 'round' && <RetellRound key={rounds.length} round={rounds.length} record={record} source={source} onComplete={(take) => { setRounds((current) => [...current, take]); if (rounds.length === 2) setStage('summary') }} />}
    {stage !== 'round' && <Workspace label="复述工作区" asideLabel="同一份内容" aside={<><p className="v8-zone-title">复述内容</p><h2 lang="fr">{source.title}</h2><p className="speaking3-text" lang="fr">{source.text}</p></>} footer={<>{stage === 'choose' ? <>      <p className="row3"><button type="button" className="btn3 primary" onClick={() => setStage('round')}>开始三轮复述</button></p></> : <>      {/* Free practice goes on by default; the mainline's retell has one way out, back to 今天. */}
      <p className="row3"><button type="button" className={`btn3${activity.task ? ' primary' : ''}`} disabled={pending} onClick={() => void save()}>{pending ? '正在保存…' : error ? '重试保存' : '完成'}</button>
        {!activity.task && <button type="button" className="btn3 primary" disabled={pending} onClick={() => void save(true)}>再来一轮</button>}</p></>}</>}>
    {stage === 'choose' && <>
      <p className="note3">默认只计时，不转写；勾选录音后，可在小结里按需点「分析录音」。</p>
      <label className="speaking3-select">选择复述内容<select disabled={Boolean(activity.task)} value={`${source.source}:${source.sourceId}`} onChange={(event) => setSource(event.target.value === `${initial.source}:${initial.sourceId}` ? initial : debateRetellSource(SPEAKING_DOCUMENTS.find((doc) => `speaking:${doc.id}` === event.target.value)!))}>
        <option value={`${initial.source}:${initial.sourceId}`}>{initial.source === 'textbook' ? '本单元音频：' : '最近练过或默认：'}{initial.title}</option>
        {SPEAKING_DOCUMENTS.filter((doc) => initial.source !== 'speaking' || doc.id !== initial.sourceId).map((doc) => <option key={doc.id} value={`speaking:${doc.id}`}>{doc.level} · {doc.titleFr}</option>)}
      </select></label>
      <p><label><input type="checkbox" checked={record} onChange={(event) => setRecord(event.target.checked)} /> 录音，方便本次回放</label></p>
      {activity.task?.media[0] && <button className="btn3" type="button" onClick={() => {
        const medium = activity.task!.media[0]
        void player.play({ src: assetUrl(activity.bookId, 'media', medium.file), title: mediaLabel(medium), key: sessionId,
          sourceRef: { ...activity.task!.sourceRef, media: medium.id }, sessionId })
      }}>播放本单元音频</button>}

    </>}

    {stage === 'summary' && <>
      <ol className="missed3">{rounds.map((take, index) => {
        const round = (index + 1) as 1 | 2 | 3
        return <li key={index}><p>第 {round} 轮 · {durationLabel(take.seconds)}</p>
          {take.audio && <>
            <AudioPlayback blob={take.audio.playback} label={`回放第 ${round} 轮`} />
            <AudioAnalysisPanel blob={take.audio.playback} mode="retell"
              referenceText={source.source === 'textbook' ? undefined : source.text}
              prompt={source.title} analysis={analyses[round]}
              onAnalysis={(value) => setAnalyses((current) => ({ ...current, [round]: value }))}
              label={`第 ${round} 轮`} disabled={pending} status={audioStatus} />
          </>}
        </li>
      })}</ol>
      <p>{retellSummary(rounds.map((take) => take.seconds))}</p><p className="note3">录音只在本次练习中保留。</p>
      {error && <p className="error3" role="alert">{error}</p>}

    </>}
    </Workspace>}
  </div>
}
function RetellRound({ round, record, source, onComplete }: { round: number; record: boolean; source: RetellSource; onComplete: (take: TimedTake) => void }) {
  const maximum = RETELL_SECONDS[round]
  const timer = useTimedRecording(maximum, onComplete)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { button.current?.focus() }, [timer.running])
  return <Workspace label="复述计时" asideLabel="同一份内容" aside={<><p className="v8-zone-title">复述内容</p><h2 lang="fr">{source.title}</h2><p className="speaking3-text" lang="fr">{source.text}</p></>} footer={<>    <p><button ref={button} type="button" className="btn3 primary" disabled={timer.busy} onClick={() => { if (timer.running) void timer.stop(); else void timer.start(record) }}>{timer.running ? '提前结束' : timer.busy ? '正在打开麦克风…' : '开始'}</button></p></>}>
    <h2>第 {round + 1} 轮 · {maximum / 60} 分钟</h2>
    <p className="speaking3-clock" role="timer" aria-label="复述倒计时">{clockLabel(Math.max(0, Math.ceil(maximum - timer.seconds)))}</p>
    <p className="note3" role="status">{timer.running ? record ? '录音中' : '计时中' : ''}</p>
    {timer.error && <p className="error3" role="alert">{timer.error}</p>}

  </Workspace>
}
