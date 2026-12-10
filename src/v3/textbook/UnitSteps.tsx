import { Link } from 'react-router-dom'
import { useTodayPlan } from '../learn/useTodayPlan'
import { useRecords } from '../learn/recordsContext'
import type { Textbook, Unit } from './types'
import { exerciseSummary } from '../learn/mainline'
import { unitStepLinks } from './unitStepLinks'

export function UnitSteps({ book, unit }: { book: Textbook; unit: Unit }) {
  const { records } = useRecords(), plan = useTodayPlan()
  const links = unitStepLinks(book, unit, plan, records)
  if (!links) return null
  const { progress, isCurrent, skipped } = links
  return <div className="textbook3-unit-steps">
    {isCurrent && <p className="note3"><strong>当前主线单元</strong></p>}
    {skipped && <p className="note3">已跳过</p>}
    <ol>{links.steps.map(({ step, to, unavailable, label }) => {
      return <li key={step.id}>
        {unavailable ? <span>{step.name}</span> : <Link to={to}>{step.name}</Link>} · {label}
        {step.id === 'vocabulary' && (progress.level === 'A1' || progress.level === 'A2') && <small> · 并入输入</small>}
        {step.id === 'focus' && progress.exercises.length > 0 && <p className="note3">{exerciseSummary(progress.exercises)}{progress.exercises.length > 60 && ' · 做满 60 题算完成'}</p>}
        {step.reason && <p className="note3">{step.reason}</p>}
        {step.status === 'locked' && <small> · {step.id === 'quiz' ? progress.quiz.finished ? '复习错题后，第二天可重测' : '前五步完成后开放' : `输入做过一半后开放 · 单元输入 ${progress.pagesSeen + progress.audioHeard} / ${progress.inputTotal}，到 ${progress.inputUnlockAt} 开放`}</small>}
        {(step.id === 'focus' || step.id === 'output') && step.pages.map((p) => <Link key={p.key} className="btn3 quiet" to={`/library/textbooks/${book.id}/${p.key}`}>p.{p.page}</Link>)}
      </li>
    })}</ol>
  </div>
}
