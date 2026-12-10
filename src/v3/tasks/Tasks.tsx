import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ScrollArea } from '../ui/ScrollArea'
import { MaterialExercises } from '../materials/MaterialPractice'
import { requestMaterialResult, type requestMaterialQuestions } from '../materials/questionsStream'
import type { MaterialQuestions } from '../materials/types'
import { taskRungCount, taskInstruction, listeningTaskMinimum, LINE_MIN_QUESTIONS, LINE_MARGIN } from '@/learn/tasks.mjs'
import { useTasksOverview } from './hooks'
import { tasksApi } from './api'
import { materialInput, type TaskView, type TaskMaterial, type TaskAssignment } from './types'
import { TaskWriting } from './TaskWriting'
import { QuickLookup } from '../reference/QuickLookup'
import { archiveAt } from '../shell/navigation'
import './tasks.css'
import '../pages/tools7.css'
import './tasks7.css'
import '../pages/tools8.css'

/* 阶梯任务 (UI v7), on the tool frame (tools7.css): the level in the top row, the stages and their
   rungs as an index, and the open rung as one surface whose own body scrolls. */

export function TasksPage() {
  const { overview, error, refresh } = useTasksOverview(), [params, setParams] = useSearchParams()
  const [level, setLevel] = useState('')
  const selected = overview?.ladders.find((s) => s.id === params.get('ladder'))
    ?? overview?.ladders.find((s) => s.bookId === overview.current?.bookId && s.units.includes(overview.current?.unit ?? '')) ?? overview?.ladders.at(-1)
  const rung = selected?.rungs.find((r) => r.rung === Number(params.get('rung'))) ?? selected?.rungs.find((r) => !r.completed) ?? selected?.rungs.at(-1)
  useEffect(() => {
    if (selected && rung && !params.has('rung')) setParams({ ladder: selected.id, rung: String(rung.rung) }, { replace: true })
  }, [selected, rung, params, setParams])
  const levels = [...new Set(overview?.ladders.map((s) => s.level))], shownLevel = level || selected?.level
  return <div className="page3 page5-fixed rd-tool tasks10-page t7 v8-md v8-ref-page">
    <h1 className="sr-only">任务</h1>
    <QuickLookup wide />
    <div className="rd-bar">
      {overview && selected && rung && <select className="rd-bar-select" aria-label="等级" value={shownLevel} onChange={(e) => { const s = overview.ladders.find((s) => s.level === e.target.value)!; setLevel(e.target.value); setParams({ ladder: s.id }) }}>
        {levels.map((l) => <option key={l}>{l}</option>)}
      </select>}
      {selected && <span className="rd-bar-note page5-info">{`${selected.level} · 阶段 ${selected.stage} · 已完成 ${selected.rungs.filter((r) => r.completed).length} / ${taskRungCount(selected)}`}</span>}
      <span className="rd-bar-space" />
      <Link className="btn3 quiet small" to={archiveAt('写')}>历史记录 ›</Link>
    </div>
    {error && <p className="t7-line" role="alert">{error} <button className="btn3" onClick={refresh}>重试</button></p>}
    {!overview && !error && <p className="rd-empty" role="status">正在读取阶段任务…</p>}
    {overview && !overview.ladders.length && <p className="rd-empty">主线进入一个阶段后，这里的任务会出现。<Link to="/library/textbooks">打开课本</Link></p>}
    {overview && selected && rung && <div className="rd-split">
      <section className="rd-index tasks10-stages" aria-label="阶段和台阶">
        {overview.ladders.filter((s) => s.level === shownLevel).map((s) => <section key={s.id}>
          <h2 className="rd-group">{s.level === 'C1' ? `C1 · 阶段 ${s.stage}` : `阶段 ${s.stage} · U${s.units[0]}–U${s.units.at(-1)}`}</h2><ol>{s.rungs.map((r) => <li key={r.rung}>
            <button className="rd-row tasks10-rung" aria-current={selected.id === s.id && rung.rung === r.rung ? 'step' : undefined} onClick={() => setParams({ ladder: s.id, rung: String(r.rung) })}>
              {/* « 第 n 级 · 名称 » and « · 自评 » each stay on one line. Accessible name unchanged. */}
              <span className="tasks10-rung-name">{r.completed ? '✓ ' : ''}第 {r.rung} 级 · {r.name}</span>{r.completed?.method === 'self' ? <>{' '}<span className="tasks10-rung-name t7-self">· 自评</span></> : ''}
            </button></li>)}</ol>
        </section>)}
      </section>
      <TaskWorkspace key={`${selected.id}:${rung.rung}`} ladderId={selected.id} rung={rung.rung} name={rung.name} refreshOverview={refresh} />
    </div>}
    {overview?.mismatches.length ? <p className="t7-line">有 {overview.mismatches.length} 个阶段的单元目录不完整，暂不显示。</p> : null}
  </div>
}
function TaskWorkspace({ ladderId, rung, name, refreshOverview }: { ladderId: string; rung: number; name: string; refreshOverview: () => void }) {
  const [canSwitch, setCanSwitch] = useState(false)
  const [data, setData] = useState<TaskView>(), [reason, setReason] = useState(''), [message, setMessage] = useState(''), [error, setError] = useState(''), [revision, setRevision] = useState(0), [busy, setBusy] = useState(false)
  const navigate = useNavigate(), heading = useRef<HTMLHeadingElement>(null)
  const refresh = useCallback(() => { setRevision((n) => n + 1); refreshOverview() }, [refreshOverview])
  useEffect(() => {
    const controller = new AbortController()
    void tasksApi.open(ladderId, rung, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      setError(''); if ('reason' in value) setReason(value.reason); else { setData(value); setReason(''); refreshOverview() }
    }).catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '任务未能打开。') })
    return () => controller.abort()
  }, [ladderId, rung, revision, refreshOverview])
  const taskId = data?.task.taskId
  const requestQuestions = useCallback<typeof requestMaterialQuestions>((input, cacheOnly, signal, progress) =>
    requestMaterialResult<MaterialQuestions>('/api/learn/tasks/questions', { taskId: taskId!, refresh: input.refresh }, Boolean(cacheOnly), signal, progress), [taskId])
  const action = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '操作失败，请重试。') } finally { setBusy(false) }
  }
  const task = data?.task
  const switchLine = () => action(async () => {
    if (!task) return
    const next = await tasksApi.switchLine(task.taskId)
    if ('reason' in next) setReason(next.reason)
    else { setData(next); setReason(''); setCanSwitch(false); refreshOverview(); heading.current?.focus() }
  })
  const switchButton = task?.line === 'reading' && task.canSwitchToListening !== false && !task.lineSwitched && !data?.completed
    ? <button type="button" className="btn3" disabled={busy} onClick={() => void switchLine()}>改成听的版本</button> : null
  return <section className="tasks10-work rd-detail surface" aria-label="当前任务">
    <h2 ref={heading} tabIndex={-1}>第 {rung} 级 · {rung === 1 ? task?.line === 'listening' ? '听懂' : '读懂' : name}{data?.completed ? ` · 已完成${data.completed.method === 'self' ? '（自评）' : ''}` : ''}</h2>
    {error && <p role="alert">{error} <button className="btn3" onClick={refresh}>重新读取</button></p>}
    <div className="t7-status" role="status">{message || reason}{reason && canSwitch && switchButton}</div>
    {!data && !reason && !error && <p className="t7-line" role="status">正在挑选材料和要求…</p>}
    <ScrollArea className="tasks10-scroll" label="任务说明和作答">{data && task && <>
      {rung === 1 && <>
        <p className="note3" data-testid="task-line-reason">{taskLineReason(task)}</p>
        {task.lineSwitched ? <p className="note3">已改过版本，每个阶梯只能改一次。</p> : !data.completed && <button type="button" className="btn3 quiet" disabled={busy} onClick={() => void action(async () => {
          const next = await tasksApi.switchLine(task.taskId)
          if ('reason' in next) setReason(next.reason)
          else { setData(next); setReason(''); refreshOverview(); heading.current?.focus() }
        })}>{task.line === 'listening' ? '改成读的版本' : '改成听的版本'}</button>}
      </>}
      <p>{taskInstruction(task)}</p>
      {task.materialReason && task.lineChosenBy !== 'availability' && <p role="status">{task.materialReason}{!task.lineSwitched && !data.completed ? `可以改成${task.line === 'listening' ? '读' : '听'}的版本。` : ''}</p>}
      {task.material && !task.material.kind.startsWith('listening-') && <MaterialReference material={task.material} level={task.level} link={task.link!} />}
      <details className="tasks10-requirements" open><summary>本次要求</summary><ul>
        {task.hints.map((h) => <li key={h.id}>{h.zh} · <span lang="fr">{h.initials}</span></li>)}
        <li>语法：{task.grammar.nameZh}</li></ul>
      </details>
      {rung === 1 && task.material && task.line !== 'listening' && <>
        <h3>出题练习</h3>
        <MaterialExercises key={JSON.stringify(task.material)} input={materialInput(task.material)} requestQuestions={requestQuestions} taskMode failureAction={switchButton} onLocate={(position) => {
          void navigate(task.material?.kind === 'textbook' && position.page ? `/library/textbooks/${task.material.id}/${position.page}` : task.link!)
        }} onRoundComplete={async (attempts) => { const result = await tasksApi.answered(task.taskId, attempts.at(-1)!.id); refresh(); return result.message }} />
      </>}
      {task.material?.kind.startsWith('listening-') && <p className="note3">{task.materialLabel}{rung !== 1 && task.reviewLink && <> · <Link to={task.reviewLink}>查看这一期的盲听记录</Link></>}</p>}
      {rung === 1 && task.line === 'listening' && task.material && <>
        <div className="row3 tasks10-actions">
          <Link className="btn3 primary" to={task.material.kind === 'listening-programme' && task.reviewLink ? task.reviewLink : task.link!}>{task.material.kind === 'listening-track' ? '去听这条音轨' : '去听这一期'}</Link>
          <button type="button" className="btn3" disabled={busy} onClick={() => void action(async () => {
            const result = await tasksApi.listening(task.taskId); setMessage(result.message); refresh()
          })}>读取听力结果</button>
        </div>
        <p className="note3">在盲听页作答并保存后回来。大意题至少 {listeningTaskMinimum(task.material)} 道，答对 80% 完成{task.material.kind === 'listening-track' ? '（2 道时要全对）' : ''}。</p>
        {task.reviewLink && <p><Link to={task.reviewLink}>查看这一期的盲听记录</Link>{task.material.kind === 'listening-programme' && ' · 节目每天只有一期，以第一次对应的这一期为准。'}</p>}
      </>}
      {rung === 1 && !data.completed && <button className="btn3" disabled={busy} onClick={() => void action(async () => {
        const next = await tasksApi.replace(task.taskId)
        if ('reason' in next) { setReason(next.reason); setCanSwitch(Boolean(next.canSwitchToListening)) } else { setData(next); setReason(''); setCanSwitch(false); refreshOverview() }
      })}>换一份材料</button>}
      {rung === 5 && <TaskSynthesis data={data} refresh={refresh} replace={async (materialIndex) => {
        await action(async () => { const next = await tasksApi.replace(task.taskId, materialIndex); if ('reason' in next) setReason(next.reason); else { setData(next); setReason('') } })
      }} busy={busy} />}
      {[2, 3].includes(rung) && <TaskWriting key={`${task.taskId}:${task.form ?? 'written'}`} data={data} refresh={refresh} onFormSwitched={(next) => { setData(next); refreshOverview(); heading.current?.focus() }} />}
      {rung === 4 && <><p>开始后按样题时长计时。交卷后可选 AI 估分或自评，达到满分的 60% 完成。</p>
        <button className="btn3 primary" disabled={busy} onClick={() => void action(async () => { const next = await tasksApi.exam(task.taskId); void navigate(next.href) })}>去做这一套</button>
        {data.answered.length > 0 && !data.completed && <button className="btn3" disabled={busy} onClick={() => void action(async () => { const next = await tasksApi.exam(task.taskId, true); void navigate(next.href) })}>重新写一次</button>}
        <p className="note3">完成估分或自评后，回到任务页读取考试结果。</p><button className="btn3 quiet" onClick={refresh}>读取考试结果</button>
      </>}
    </>}</ScrollArea>
  </section>
}

function MaterialReference({ material, level, link }: { material: TaskMaterial; level: string; link: string }) {
  return <p className="note3">{material.kind === 'textbook' ? `${level} 课本 · 第 ${material.pages.join('、')} 页` : material.kind === 'literature' ? `文学 · 第 ${material.range.from}–${material.range.to} 段` : material.kind === 'exam' ? `${level} 写作样题` : material.kind === 'magazine' ? '杂志文章' : '电影手册文章'} · <Link to={link}>打开材料</Link></p>
}
function TaskSynthesis({ data, refresh, replace, busy }: { data: TaskView; refresh: () => void; replace: (index: number | 'both') => Promise<void>; busy: boolean }) {
  const [active, setActive] = useState<number | null>(null)
  const { task } = data, taskId = task.taskId
  const requestQuestions = useCallback<typeof requestMaterialQuestions>((input, cacheOnly, signal, progress) =>
    requestMaterialResult<MaterialQuestions>('/api/learn/tasks/questions', { taskId, materialIndex: active!, refresh: input.refresh }, Boolean(cacheOnly), signal, progress), [taskId, active])
  const navigate = useNavigate(), material = active === null ? undefined : task.materials?.[active]
  return <>
    {task.materials?.map((m, i) => <section key={i} aria-label={`材料${i === 0 ? '一' : '二'}`}>
      <h3>材料{i === 0 ? '一' : '二'}</h3><MaterialReference material={m} level={task.level} link={task.links![i]} />
      <p className="note3">{data.reading?.[i].complete ? `已答完 · 自动判分 ${data.reading[i].score} / ${data.reading[i].total}` : '尚未答完'}</p>
      <div className="row3 tasks10-actions"><button className="btn3" aria-expanded={active === i} onClick={() => setActive(active === i ? null : i)}>材料{i === 0 ? '一' : '二'} · 出题练习</button>
        {!data.completed && <button className="btn3 quiet" disabled={busy} onClick={() => void replace(i)}>换材料{i === 0 ? '一' : '二'}</button>}</div>
    </section>)}
    {!data.completed && <button className="btn3 quiet" disabled={busy} onClick={() => void replace('both')}>两份一起换</button>}
    {material && active !== null && <section aria-label={`材料${active === 0 ? '一' : '二'}出题练习`}>
      <h3>材料{active === 0 ? '一' : '二'} · 出题练习</h3>
      <MaterialExercises key={`${active}:${JSON.stringify(material)}`} input={materialInput(material)} requestQuestions={requestQuestions}
        onLocate={(position) => { void navigate(material.kind === 'textbook' && position.page ? `/library/textbooks/${material.id}/${position.page}` : task.links![active]) }}
        onRoundComplete={async (attempts) => { const result = await tasksApi.answered(taskId, attempts.at(-1)!.id, active); refresh(); return result.message }} />
    </section>}
    <p role="status">{data.writingReady ? '两组题都已答完，可以开始综合写作。' : '两份材料的每道题都答完后，会出现写作框；答对比例不影响写作。'}</p>
    {data.writingReady && <TaskWriting key={`${taskId}:${task.at}`} data={data} refresh={refresh} primaryAction={active === null} />}
  </>
}

function taskLineReason(task: TaskAssignment) {
  const name = task.line === 'listening' ? '听' : '读', stats = task.lineStats
  if (task.lineChosenBy === 'availability') return task.materialReason
  if (task.lineChosenBy === 'learner') return `这一级用${name}：你已改用这个版本。`
  if (!stats) return '这一级用读：沿用原来的阅读任务。'
  if (stats.reading.total < LINE_MIN_QUESTIONS || stats.listening.total < LINE_MIN_QUESTIONS) return `这一级用读：近 14 天的听力或阅读题还不够 ${LINE_MIN_QUESTIONS} 道`
  return `这一级用${name}：近 14 天听力答对 ${Math.round(stats.listening.accuracy! * 100)}%（${stats.listening.total} 题），阅读 ${Math.round(stats.reading.accuracy! * 100)}%（${stats.reading.total} 题）${name === '读' ? `；听力没有比阅读低 ${LINE_MARGIN * 100} 个百分点以上` : ''}`
}
