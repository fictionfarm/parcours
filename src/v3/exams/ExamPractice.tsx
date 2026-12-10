import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { examsApi } from '../api'
import { usePlayer } from '../shell/playerContext'
import { useLearningStep } from '../shell/stepContext'
import { ProductionPractice } from './ProductionPractice'
import { PageViewer } from './PageViewer'
import { PageHead } from '../ui/PageHead'
import { Panel } from '../ui/Panel'
import { FilterTabs } from '../ui/FilterTabs'
import { ItemFeedback } from './ItemFeedback'
import { sectionNames } from './types'
import { examSectionTitle, optionLabel, prepItemLabel, prepSelfLabel } from './presentation'
import type { Exam, ExamItem, ExamPage, ExamResult, SectionCode } from './types'
import './exams7.css'
import './exams8.css'

const errorText = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'
export function AnswerField({ item, value, onChange, category }: { item: ExamItem; value: string; onChange: (v: string) => void; category?: Exam['category'] }) {
  const label = category === 'prep-book' ? prepItemLabel(item) : `练习 ${item.exercise} 第 ${item.number} 题`
  const [choice, ...reason] = value.split('\n')
  if (item.type === 'matching') return <label>{label}<select value={value} onChange={(e) => onChange(e.target.value)}><option value="">选择对应项</option>{item.options.map((v) => <option key={v} value={v}>{optionLabel(v)}</option>)}</select></label>
  if (item.type === 'multi' && item.options.length) return <fieldset><legend>{label} · 可多选</legend>
    <div className="row3">{item.options.map((v) => <button className="btn3" key={v} type="button" aria-pressed={value.split(',').includes(v)} onClick={() => { const selected = new Set(value.split(',').filter(Boolean)); if (selected.has(v)) selected.delete(v); else selected.add(v); onChange([...selected].sort().join(',')) }}>{v}</button>)}</div>
  </fieldset>
  if ((item.type === 'choice' || item.type === 'boolean' || item.type === 'judgement') && item.options.length) return <fieldset><legend>{label}</legend>
    <div className="row3">{item.options.map((v) => <button className="btn3" key={v} type="button" aria-pressed={choice === v} onClick={() => onChange(item.requiresJustification ? [v, ...reason].join('\n') : v)}>{optionLabel(v)}</button>)}</div>
    {item.requiresJustification && <label>理由<textarea value={reason.join('\n')} onChange={(e) => onChange(`${choice}\n${e.target.value}`)} maxLength={5500} /></label>}
  </fieldset>
  return <label>{label}<textarea value={value} onChange={(e) => onChange(e.target.value)} maxLength={6000} /></label>
}
function Elapsed({ at, minutes, timed }: { at: string; minutes: number | null; timed: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  if (!timed) return null
  const seconds = Math.max(0, Math.floor((now - Date.parse(at)) / 1000))
  return <p className="note3 number5">已用 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}{minutes !== null && seconds >= minutes * 60 && <span role="status"> · 官方时长已到，可以继续作答或交卷。</span>}</p>
}
function readDraft(id: string) {
  try { const value: unknown = JSON.parse(sessionStorage.getItem(`exam6:${id}`) ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string') ? value as Record<string, string> : {} } catch { return {} }
}

export function ExamPracticePage() {
  const { id = '', section = '' } = useParams()
  const [params] = useSearchParams()
  if (section === 'pe' || section === 'po') return <ProductionPractice key={`${id}:${section}:${params.get('activity') ?? ''}`} id={id} code={section} />
  return <ExamPractice key={`${id}:${section}:${params.get('activity') ?? ''}`} id={id} code={section as SectionCode} />
}
function ExamPractice({ id, code }: { id: string; code: SectionCode }) {
  const [params, setParams] = useSearchParams()
  const activity = params.get('activity')
  const [exam, setExam] = useState<Exam>()
  const [result, setResult] = useState<ExamResult>()
  const [answers, setAnswers] = useState<Record<string, string>>(() => activity ? readDraft(activity) : {})
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [timed, setTimed] = useState(false)
  const [showClock, setShowClock] = useState(true)
  const [tab, setTab] = useState<'candidate' | 'transcript' | 'answer' | 'rubric'>('candidate')
  const [pageTarget, setPageTarget] = useState<{ index: number; revision: number }>({ index: 0, revision: 0 })
  const [retry, setRetry] = useState(0)
  const [draftError, setDraftError] = useState(false)
  const [selectedTrack, setSelectedTrack] = useState('')
  const [requestId] = useState(() => `exam-${crypto.randomUUID()}`)
  const lock = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const answerCard = useRef<HTMLDivElement>(null)
  const continueButton = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLElement>(null)
  const { player } = usePlayer()
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([examsApi.exam(id, controller.signal), activity ? examsApi.result(activity, controller.signal) : Promise.resolve(undefined)]).then(([value, saved]) => {
      if (saved && (saved.started.sourceRef.id !== id || saved.started.section !== code)) throw new Error('练习记录与当前样题分项不一致。')
      setExam(value); setResult(saved); setError(undefined)
    }).catch((e: unknown) => { if (!controller.signal.aborted) setError(errorText(e)) })
    return () => controller.abort()
  }, [id, code, activity, retry])
  const section = exam?.sections[code]
  const answering = Boolean(result && !result.submitted)
  useEffect(() => { if (answering) answerCard.current?.querySelector<HTMLElement>('button, textarea, select')?.focus() }, [answering])
  useEffect(() => { if (confirmSubmit) continueButton.current?.focus() }, [confirmSubmit])
  // These rows only collect a later self-score for an unverified group/section.
  const questions = section?.items.filter((item) => !['整组', '整项', '未核对部分'].includes(item.number)) ?? []
  const unanswered = questions.filter((item) => {
    const value = answers[item.itemId] ?? ''
    return !(item.options.length ? value.split('\n')[0] : value).trim()
  }).length
  // While the paper is being answered the toolbar says which section and how far; its pill is the one way back to the list.
  useLearningStep(answering && questions.length ? { title: sectionNames[code], progress: `已答 ${questions.length - unanswered} / ${questions.length} 题`, ratio: (questions.length - unanswered) / questions.length, skill: '考试' } : undefined)
  const trackKey = `exam:${id}:${code}`
  useEffect(() => {
    if (!section?.audio.length) return
    const track = section.audio.find((a) => a.integral) ?? section.audio[0]
    if (track.path) player.load({ key: trackKey, src: `/api/exams/${id}/${track.path}`, title: exam ? examSectionTitle(exam, 'co') : `${id} · 听力`, subtitle: track.integral ? '整段音频 · 练习不限次数' : `音轨 ${track.exercise ?? 1} · 练习不限次数` })
    return () => player.release(trackKey)
  }, [player, id, section, exam, trackKey])
  const change = (item: string, value: string) => {
    const next = { ...answers, [item]: value }; setAnswers(next); setConfirmSubmit(false)
    if (activity) { try { sessionStorage.setItem(`exam6:${activity}`, JSON.stringify(next)); setDraftError(false) } catch { setDraftError(true) } }
  }
  const action = async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(undefined)
    try { await fn() } catch (e) { setError(errorText(e)) } finally { lock.current = false; setBusy(false) }
  }
  const start = () => action(async () => {
    if (!exam) return
    const saved = await examsApi.start({ sourceRef: exam.sourceRef, section: code, timed, activityId: requestId, sessionId: requestId })
    setParams({ activity: saved.started.activityId })
  })
  const submit = () => action(async () => {
    if (!activity) return
    const saved = await examsApi.submit(activity, answers); setResult(saved); setConfirmSubmit(false)
    if (card.current) card.current.scrollTop = 0
    try { sessionStorage.removeItem(`exam6:${activity}`) } catch { /* Submission is already on disk. */ }
    heading.current?.focus()
  })
  const requestSubmit = () => {
    if (unanswered) { setConfirmSubmit(true); if (card.current) card.current.scrollTop = 0 }
    else void submit()
  }
  const grade = (itemId: string, points: number) => action(async () => { if (activity) setResult(await examsApi.selfGrade(activity, itemId, points)) })
  if (!exam || !section) return <div className="page3 rd-exam">{error ? <p role="alert">{error} <button className="btn3" onClick={() => setRetry((n) => n + 1)}>重试</button></p> : exam ? <p>分项不存在。</p> : <p role="status">正在打开样题…</p>}</div>
  const unit = exam.category === 'prep-book' ? '活动' : '练习'
  const submitted = result?.submitted ? result : undefined
  const pages = tab === 'transcript' ? submitted?.transcriptPages ?? [] : tab === 'answer' ? submitted?.answerPages ?? [] : tab === 'rubric' ? section.rubricPages : section.pages.length ? section.pages : exam.candidatePages
  const groups = [...new Set(section.items.map((item) => item.exercise))]
  const showExercise = (page: ExamPage | null, group: string) => {
    if (exam.category === 'prep-book' && code === 'co') {
      const track = section.audio.find((a) => a.exercises?.includes(group))
      if (track?.path) { setSelectedTrack(track.id); player.load({ key: trackKey, src: `/api/exams/${id}/${track.path}`, title: examSectionTitle(exam, 'co'), subtitle: `${unit} ${track.exercises?.join('、')}` }) }
    }
    if (!page) return
    const index = section.pages.findIndex((p) => p.file === page.file && p.number === page.number)
    if (index >= 0) { setTab('candidate'); setPageTarget((v) => ({ index, revision: v.revision + 1 })) }
  }
  return <div className="page3 exam6-practice page5-fixed rd-exam">
    <PageHead title={`${sectionNames[code]}${submitted ? '结果' : section.practice ? '作答' : '题目与评分表'}`} subtitle={exam.title} headingRef={heading}
      info={<><span>{exam.category === 'prep-book' ? '备考书练习 · 每题 1 分' : section.durationMinutes !== null ? <>官方时长 <span className="number5">{section.durationMinutes}</span> 分钟</> : '官方时长未识别，请以原页为准。'}</span>
        {section.practice && !result && <label><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /> 显示计时（到时不强制交卷）</label>}
        {result && !result.submitted && <><label><input type="checkbox" checked={result.started.timed && showClock} disabled={!result.started.timed} onChange={(e) => setShowClock(e.target.checked)} /> 显示计时（到时不强制交卷）</label><Elapsed at={result.started.at} timed={result.started.timed && showClock} minutes={section.durationMinutes} /></>}
        {/* The score is the answer card's heading; the head does not repeat it. */}
      </>}
      actions={<div className="row3 exam5-head-actions">
        {code === 'co' && section.audio.length > 1 && <label className="exam6-audio">选择音轨<select value={selectedTrack || (section.audio.find((a) => a.integral) ?? section.audio[0]).id} onChange={(e) => { setSelectedTrack(e.target.value); const track = section.audio.find((a) => a.id === e.target.value); if (track?.path) player.load({ key: trackKey, src: `/api/exams/${id}/${track.path}`, title: examSectionTitle(exam, 'co'), subtitle: track.integral ? '整段音频' : `${unit} ${track.exercise ?? track.id}` }) }}>{section.audio.map((a) => <option key={a.id} value={a.id}>{a.integral ? '整段音频' : `${unit} ${a.exercises?.join('、') ?? a.exercise ?? a.file}`}</option>)}</select></label>}
        {section.practice && !result && <button className="btn3 primary" disabled={busy} onClick={start}>开始答题</button>}
        {answering && <button className="btn3 primary" type="button" disabled={busy} onClick={requestSubmit}>交卷</button>}
        {/* Handed in: the default button leaves, to the list opened on this paper (as the toolbar's pill does). */}
        {submitted && <Link className="btn3 primary" to={`/exams?exam=${encodeURIComponent(exam.id)}`}>回到考试与参考</Link>}
      </div>} />
    {error && <p className="error3 exam5-error" role="alert">{error}</p>}
    {draftError && <p className="error3 exam5-error" role="alert">作答草稿未能保存在当前窗口，请保持此页打开并交卷。</p>}
    <div className={`exam6-columns${section.practice ? '' : ' is-browse'}`}>
      <Panel tone="paper" className="exam6-reader" aria-label="原卷">
        <FilterTabs label="查看材料" value={tab} onChange={(value) => setTab(value as typeof tab)} items={[
          { value: 'candidate', label: '考生册', id: 'exam5-candidate', panelId: 'exam6-pages' },
          ...(submitted ? [{ value: 'answer', label: '官方答案页', id: 'exam5-answer', panelId: 'exam6-pages' }, ...(code === 'co' ? [{ value: 'transcript', label: '听力原文', id: 'exam5-transcript', panelId: 'exam6-pages' }] : [])] : []),
          ...(['pe', 'po'].includes(code) ? [{ value: 'rubric', label: '评分表', id: 'exam5-rubric', panelId: 'exam6-pages' }] : []),
        ]} />
        <div className="exam5-material-notes">
          {section.note && <p className="note3">{section.note}</p>}
          {!section.pagesLocated && tab === 'candidate' && <p className="note3">该项页码未定位，请在考生册原页中查找本项。</p>}
          {['pe', 'po'].includes(code) && <p className="note3">可翻看题目和评分表，尚不支持判分。</p>}
          {code === 'co' && !section.audio.length && <p className="note3">本套没有导入 MP3，仍可翻看或自行核对。</p>}
        </div>
        <div id="exam6-pages" role="tabpanel" aria-labelledby={`exam5-${tab}`}>
          {tab === 'transcript' && submitted?.transcripts?.length ? <details className="prep6-transcripts"><summary>识别文字，待核对</summary>{submitted.transcripts.map((t) => <section key={t.id}><h3>{unit} {t.exercises.join('、')}</h3><p lang="fr">{t.text}</p></section>)}</details> : null}<PageViewer key={`${tab}:${pageTarget.revision}`} initialIndex={tab === 'candidate' ? pageTarget.index : 0} exam={id} pages={pages} label={{ candidate: '考生册', transcript: '听力原文', answer: '官方答案页', rubric: '评分表' }[tab]} /></div>
      </Panel>
      {section.practice && !result && <Panel tone="rose" className="exam6-card is-idle" title="答题卡" data-primary>
        {/* Before the clock starts the card says what is on it, so it is not an empty box. */}
        <ul className="exam6-outline">{groups.map((group) => {
          const exercise = section.exercises.find((e) => e.number === group)
          return <li key={group}><span>{unit} {group}</span><span>{section.items.filter((item) => item.exercise === group).length} 题{exercise?.total !== null && exercise?.total !== undefined ? ` · ${exercise.total} 分` : ''}</span></li>
        })}</ul>
      </Panel>}
      {result && <Panel tone="rose" ref={card} className="exam6-card" aria-label="答题卡" data-primary>
        {submitted ? <><h2 className="exam6-score">得分 {submitted.score}/{submitted.total}{!submitted.complete && ' · 待自评'}</h2><p>自动判分 {submitted.automatic} + 自评 {submitted.manual}</p><p className="note3">用时 {Math.floor(submitted.elapsedSeconds / 60)} 分 {submitted.elapsedSeconds % 60} 秒</p>
          {submitted.items.map((item) => <div className="exam6-answer" key={item.itemId}><h3>{exam.category === 'prep-book' ? prepItemLabel(item) : `${unit} ${item.exercise} · 第 ${item.number} 题`}{item.points !== null && item.points > 0 && ` · ${item.points} 分`}</h3>
            <ItemFeedback item={item} />
            {!item.auto && !item.referenceOnly && item.points !== null && <label>{exam.category === 'prep-book' ? prepSelfLabel(item) : `第 ${item.number} 题自评分`}<select aria-label={exam.category === 'prep-book' ? prepSelfLabel(item) : `${unit} ${item.exercise} 第 ${item.number} 题自评分`} disabled={busy} value={item.awarded ?? ''} onChange={(e) => { if (e.target.value !== '') void grade(item.itemId, Number(e.target.value)) }}><option value="">待自评</option>{Array.from({ length: item.points * 2 + 1 }, (_, i) => i / 2).map((score) => <option key={score} value={score}>{score} / {item.points}</option>)}</select></label>}
          </div>)}</> : <div id="exam5-answers" ref={answerCard}><h2>答题卡</h2>
          {confirmSubmit && <div role="group" aria-label="交卷确认">
            <p role="status">还有 {unanswered} 题没答。</p>
            <div className="row3"><button ref={continueButton} className="btn3" type="button" onClick={() => { setConfirmSubmit(false); answerCard.current?.querySelector<HTMLElement>('fieldset button, textarea, select')?.focus() }}>继续作答</button>
              <button className="btn3" type="button" disabled={busy} onClick={() => void submit()}>仍然交卷</button></div>
          </div>}
          {!section.scoreVerified && <p className="note3">部分分值还需核对。交卷后可看已提取的参考答案和官方原页；按练习总分自评，无法分清的剩余部分一起自评。</p>}
          {groups.map((group) => {
            const exercise = section.exercises.find((e) => e.number === group)
            return <section key={group} aria-label={`${unit} ${group}`}><h3><button className="btn3 quiet" type="button" disabled={!exercise?.page} onClick={() => showExercise(exercise?.page ?? null, group)}>{unit} {group}{exercise?.total !== null && exercise?.total !== undefined ? ` · ${exercise.total} 分` : ''}</button></h3>
              {section.items.filter((item) => item.exercise === group).map((item) => <div key={item.itemId} className="exam6-answer"><AnswerField category={exam.category} item={item} value={answers[item.itemId] ?? ''} onChange={(value) => change(item.itemId, value)} />{item.requiresJustification && <p className="note3">判断与理由按官方规则一起自评</p>}</div>)}
            </section>
          })}
        </div>}
      </Panel>}
    </div>
  </div>
}
