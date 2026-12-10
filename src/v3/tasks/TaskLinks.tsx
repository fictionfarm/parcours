import { taskRungCount } from '@/learn/tasks.mjs'
import { Link } from 'react-router-dom'
import { useTasksOverview } from './hooks'

export function TasksPracticeLink() {
  const { overview, error } = useTasksOverview()
  const stage = overview?.ladders.find((s) => s.bookId === overview.current?.bookId && s.units.includes(overview.current?.unit ?? '')) ?? overview?.ladders.at(-1)
  return <section><h2>任务</h2><ul className="points3"><li><span className="label">阶梯任务</span>
    <span className="stats">{stage ? `${stage.level} · 阶段 ${stage.stage} · 第 ${stage.rungs.at(-1)?.rung ?? 1} 级${stage.rungs.at(-1)?.completed ? '已完成' : ''}` : error || '随主线阶段逐级出现'}</span>
    <span className="go"><Link className="btn3" to="/tasks">打开任务</Link></span></li></ul></section>
}
export function TasksTodayHint() {
  const { overview } = useTasksOverview()
  if (overview?.unseen.length) return <p className="note3 tasks10-hint">有新的阶段任务可做。<Link to="/tasks">打开任务</Link></p>
  return overview?.unseenSynthesis?.length ? <p className="note3 tasks10-hint">有新的综合任务可做。<Link to={`/tasks?ladder=${overview.unseenSynthesis[0]}&rung=5`}>打开任务</Link></p> : null
}
export function TasksHistory() {
  const { overview, error, refresh } = useTasksOverview()
  return <><h2>阶段任务</h2>{error && <p role="alert">{error} <button className="btn3" onClick={refresh}>重试</button></p>}
    {!overview && !error && <p role="status">正在读取任务记录…</p>}
    {overview?.ladders.length === 0 && <p>主线进入阶段后，这里会显示任务进度。</p>}
    {overview?.ladders.map((s) => <section key={s.id} className="tasks10-history"><h3><Link to={`/tasks?ladder=${s.id}`}>{s.level} · 阶段 {s.stage}</Link></h3>
      <p>做到第 {s.rungs.at(-1)?.rung ?? 1} 级 · 已完成 {s.rungs.filter((r) => r.completed).length} / {taskRungCount(s)}</p>
      <ol>{s.rungs.map((r) => <li key={r.rung}>第 {r.rung} 级 · {r.name}{r.rung === 1 ? ` · ${r.assigned?.line === 'listening' ? '听' : '读'}` : ''}
        {r.rung === 2 && r.assigned && ` · ${r.assigned.form === 'spoken' ? '说' : '写'}${r.assigned.formSwitched ? ' · 改过' : ''}`}
        {r.rung === 2 && r.assigned?.form === 'spoken' && r.lastDraft?.source === 'spoken' && ` · 最后一版录音 ${Math.round(r.lastDraft.seconds ?? 0)} 秒`}
        ：{r.completed ? '已完成' : r.assigned ? '进行中' : '尚未开始'}{r.days !== null && ` · ${r.days} 天`}{r.completed?.method === 'self' && ' · 自评'}</li>)}</ol>
    </section>)}</>
}
