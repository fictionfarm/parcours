import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { examsApi } from '../api'
import { PageHead } from '../ui/PageHead'
import { SupplementalNotes } from '../notes/SupplementalNotes'
import { Panel } from '../ui/Panel'
import { FilterTabs } from '../ui/FilterTabs'
import { PageViewer } from './PageViewer'
import { WritingField } from './WritingField'
import { MockRecording, type MockRecordingHandle } from './MockRecording'
import { LiveExaminer } from './LiveExaminer'
import { useOralExaminerService } from './oralExaminer'
import { ProductionReview, RubricSource } from './ProductionReview'
import { sectionNames, type Exam, type ExamResult } from './types'
import { usePlayer } from '../shell/playerContext'
import { useLearningStep } from '../shell/stepContext'
import './exams7.css'
import './exams8.css'

function readDraft(activity: string | null): Record<string, string> {
  try { const data: unknown = JSON.parse(sessionStorage.getItem(`exam6:${activity}`) ?? '{}'); return data && typeof data === 'object' && !Array.isArray(data) && Object.values(data).every((v) => typeof v === 'string') ? data as Record<string, string> : {} } catch { return {} }
}
function PracticeClock({ at, minutes }: { at: string; minutes: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const seconds = Math.max(0, Math.floor((now - Date.parse(at)) / 1000))
  return <span className="number5" role="timer">已用 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}{minutes !== null && seconds >= minutes * 60 && ' · 时间已到，可继续或交卷'}</span>
}
export function ProductionPractice({ id, code }: { id: string; code: 'pe' | 'po' }) {
  const [params, setParams] = useSearchParams(), activity = params.get('activity')
  const [exam, setExam] = useState<Exam>(), [result, setResult] = useState<ExamResult>()
  const [answers, setAnswers] = useState(() => readDraft(activity)), [timed, setTimed] = useState(false)
  const [tab, setTab] = useState('candidate'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0)
  const [draftError, setDraftError] = useState(false), [requestId] = useState(() => `exam-${crypto.randomUUID()}`)
  const recording = useRef<MockRecordingHandle>(null), heading = useRef<HTMLHeadingElement>(null), lock = useRef(false)
  const { player } = usePlayer(), examiner = useOralExaminerService()
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([examsApi.exam(id, controller.signal), activity ? examsApi.result(activity, controller.signal) : Promise.resolve(undefined)]).then(([value, saved]) => {
      if (saved && (saved.started.sourceRef.id !== id || saved.started.section !== code)) throw new Error('练习记录与当前分项不一致。')
      setExam(value); setResult(saved); setError('')
    }).catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取失败。') })
    return () => controller.abort()
  }, [activity, code, id, retry])
  const oralExamAt = result && !result.submitted ? result.oralExamAt : null
  useEffect(() => { heading.current?.focus() }, [result?.submitted, oralExamAt])
  const action = async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '操作失败，请重试。') } finally { lock.current = false; setBusy(false) }
  }
  const start = () => action(async () => {
    if (!exam) return
    const saved = await examsApi.start({ sourceRef: exam.sourceRef, section: code, timed, activityId: requestId, sessionId: requestId })
    setParams({ activity: saved.started.activityId })
  })
  const oralExam = () => action(async () => {
    if (!activity) return
    await examsApi.oralExam(activity); setResult(await examsApi.result(activity))
  })
  const submit = () => action(async () => {
    if (!activity) return
    await recording.current?.stop()
    setResult(await examsApi.submit(activity, code === 'pe' ? answers : {}))
    try { sessionStorage.removeItem(`exam6:${activity}`) } catch { /* Saved submission remains on disk. */ }
    window.dispatchEvent(new Event('parcours:learning-changed'))
  })
  // Writing left empty is asked about once, in place (as 听力/阅读 do); everything written goes straight in.
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const keepWriting = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (confirmSubmit) keepWriting.current?.focus() }, [confirmSubmit])
  const requestSubmit = (unanswered: number) => { if (unanswered > 0) setConfirmSubmit(true); else void submit() }
  const change = (item: string, value: string) => {
    const next = { ...answers, [item]: value }; setAnswers(next); setConfirmSubmit(false)
    try { sessionStorage.setItem(`exam6:${activity}`, JSON.stringify(next)); setDraftError(false) } catch { setDraftError(true) }
  }
  const active = result && !result.submitted ? result : undefined, preparation = code === 'po' && active && !active.oralExamAt
  const tasks = exam?.sections[code].items ?? []
  const unwritten = code === 'pe' ? tasks.filter((item) => !(answers[item.itemId] ?? '').trim()).length : 0
  // While the section is open the toolbar says which one and where it stands; its pill is the one way back to the list.
  useLearningStep(exam && active ? { title: sectionNames[code], progress: code === 'pe' ? `已写 ${tasks.length - unwritten} / ${tasks.length} 题` : preparation ? '准备发言' : '口语作答', skill: '考试' } : undefined)
  if (!exam) return <div className="page3 rd-exam">{error ? <p role="alert">{error} <button className="btn3" onClick={() => setRetry((n) => n + 1)}>重试</button></p> : <p role="status">正在读取样题…</p>}</div>
  const section = exam.sections[code]
  const submitted = result?.submitted ? result : undefined
  const durations = exam.mock?.durations
  const minutes = code === 'pe' ? durations?.pe ?? section.durationMinutes : preparation ? durations?.po.preparation ?? null : durations?.po.exam ?? section.durationMinutes
  return <div className="page3 page5-fixed exam6-practice production6-page rd-exam">
    <PageHead title={`${sectionNames[code]}${submitted ? '结果' : preparation ? '准备' : active && code === 'po' ? '考试' : section.practice ? '练习' : '题目与评分表'}`} subtitle={exam.title} headingRef={heading}
      info={<>{submitted ? <span className="number5">得分 {submitted.score}/{submitted.total}{!submitted.complete && ' · 待自评'}</span> : <>
        {code === 'po' && durations ? <span>准备 {durations.po.preparation} 分 + 考试 {durations.po.exam} 分</span> : minutes !== null && <span>时长 {minutes} 分钟</span>}
        {!result && section.practice && <label><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> 显示计时</label>}
        {active?.started.timed && <PracticeClock at={active.oralExamAt ?? active.started.at} minutes={minutes} />}
      </>}</>}
      actions={<>{!result && section.practice && <button className="btn3 primary" disabled={busy} onClick={() => void start()}>开始{sectionNames[code]}练习</button>}
        {active && <button className="btn3 primary" disabled={busy} onClick={() => { if (preparation) void oralExam(); else if (code === 'pe') requestSubmit(unwritten); else void submit() }}>{preparation ? '开始口语考试' : '交卷'}</button>}
        {submitted && <Link className="btn3 primary" to={`/exams?exam=${encodeURIComponent(exam.id)}`}>回到考试与参考</Link>}</>} />
    {!submitted && <SupplementalNotes placement={`exam:${exam.level}:${code}`} />}
    {error && <p className="error3 exam5-error" role="alert">{error}</p>}
    {draftError && <p className="error3 exam5-error" role="alert">草稿未能保存在当前窗口，请保持此页打开并交卷。</p>}
    <div className={`exam6-columns${section.practice ? '' : ' is-browse'}`}>
      <Panel tone="paper" className="exam6-reader" aria-label="原卷">
        <FilterTabs label="查看材料" value={tab} onChange={setTab} items={[{ value: 'candidate', label: '考生册', id: 'production-candidate', panelId: 'production-pages' }, { value: 'rubric', label: '评分表', id: 'production-rubric', panelId: 'production-pages' }]} />
        <RubricSource section={section} />
        {section.note && <p className="note3">{section.note}</p>}
        <div className="page5-stack" id="production-pages" role="tabpanel" aria-labelledby={`production-${tab}`}><PageViewer key={tab} exam={id} pages={tab === 'rubric' ? section.rubricPages : section.pages.length ? section.pages : exam.candidatePages} label={tab === 'rubric' ? '评分表' : '考生册'} /></div>
      </Panel>
      {section.practice && <Panel tone="rose" className="exam6-card" aria-label={submitted ? '自评答题卡' : '分项答题卡'} data-primary>
        {!result && <><h2>{sectionNames[code]}分项练习</h2><p>先看原卷题目，再开始练习。计时可选，到时不强制交卷。</p>{code === 'po' && <p>先准备，再进入考试。录音可选，交卷后也可直接输入发言内容。</p>}</>}
        {active && (code === 'pe' ? <>{confirmSubmit && unwritten > 0 && <div role="group" aria-label="交卷确认">
            <p role="status">还有 {unwritten} 题没答，确定交卷？</p>
            <div className="row3"><button ref={keepWriting} className="btn3" type="button" onClick={() => setConfirmSubmit(false)}>继续作答</button>
              <button className="btn3" type="button" disabled={busy} onClick={() => { setConfirmSubmit(false); void submit() }}>仍然交卷</button></div>
          </div>}<p className="note3" role="status">已暂存在本窗口，关闭 App 后不保留；交卷成功后记入记录。</p>{section.items.length === 1 && section.items[0].exercise === '整项' && <p className="note3">本套尚未导入逐练习分值，请按原卷题号分段作答，按整项 25 分自评。</p>}{section.items.map((item) => <WritingField key={item.itemId} item={item} value={answers[item.itemId] ?? ''} onChange={(v) => change(item.itemId, v)} />)}</>
          : preparation ? <><h2>准备发言</h2><p>看题目并准备，准备好后进入口语考试。计时只作提示。</p></> : <><h2>口语作答</h2>{(() => {
            const Recorder = examiner === 'google' ? LiveExaminer : MockRecording
            return <Recorder ref={recording} activityId={activity!} maximum={(durations?.po.exam ?? 30) * 60} disabled={busy} recordings={active.recordings ?? []} onSaved={() => { void examsApi.result(activity!).then((value) => setResult((previous) => previous?.submitted && !value.submitted ? previous : value)).catch((e: unknown) => setError(e instanceof Error ? e.message : '读取录音失败。')) }} />
          })()}</>)}
        {submitted && <><h2>{sectionNames[code]}自评</h2>
          {submitted.recordings?.map((name, i) => <button key={name} className="btn3" onClick={() => void player.play({ key: `exam-recording:${name}`, src: `/api/learn/exams/recordings/${name}`, title: `口语录音 ${i + 1}` })}>回放口语录音 {i + 1}</button>)}
          <ProductionReview key={submitted.started.activityId} result={submitted} section={section} onReviewSaved={async () => { setResult(await examsApi.result(submitted.started.activityId)) }} onGrade={async (item, points, confirmation) => { setResult(await examsApi.selfGrade(submitted.started.activityId, item, points, confirmation)); window.dispatchEvent(new Event('parcours:learning-changed')) }} />
        </>}
      </Panel>}
    </div>
  </div>
}
