import { unitProgress, sameUnit } from '@/learn/mainline.mjs'
import { BOOK_ORDER } from '@/learn/unitSteps.mjs'
import { quizStatusLabel } from '@/learn/unitQuiz.mjs'
import { BANK } from '../learn/bank'
import type { LearnRecords } from '../learn/types'
import type { useTodayPlan } from '../learn/useTodayPlan'
import type { Textbook, Unit } from './types'

/** A step opened from 书架 keeps 书架 in the sidebar and goes back to this book's contents; from 练习, it keeps 练习 (shell/navigation.ts). */
function marked(to: string, bookId: string, from: 'shelf' | 'practice') {
  const at = to.indexOf('?')
  const params = new URLSearchParams(at < 0 ? '' : to.slice(at + 1))
  params.set('from', from)
  if (from === 'shelf') params.set('back', `/library/textbooks/${bookId}`)
  return `${at < 0 ? to : to.slice(0, at)}?${params}`
}
const labels = { complete: '已完成', 'not-applicable': '不适用', active: '进行中', pending: '未开始', locked: '尚未开放', unavailable: '尚未开放' }
type Plan = Pick<ReturnType<typeof useTodayPlan>, 'ready' | 'books' | 'today' | 'position' | 'tasks'>
/** A unit's steps with where each leads and whether it can be opened yet; undefined for a book outside the main line. */
export function unitStepLinks(book: Textbook, unit: Unit, plan: Plan, records: LearnRecords | undefined, from: 'shelf' | 'practice' = 'shelf') {
  if (!records || !plan.ready || !BOOK_ORDER.includes(book.id)) return undefined
  const progress = unitProgress(book, unit, plan.books, records, BANK, { today: plan.today })
  const isCurrent = sameUnit(plan.position.current?.sourceRef, book.id, unit.unit)
  // Below the chosen start level: still open to study, not counted as done.
  const skipped = plan.position.units.some((entry) => entry.skipped && sameUnit(entry.sourceRef, book.id, unit.unit))
  const params = new URLSearchParams({ book: book.id, unit: unit.unit })
  const wrote = records.writing.some((r) => sameUnit(r.sourceRef, book.id, unit.unit) && r.corrections.every((c) => typeof c.accepted === 'boolean'))
  const steps = progress.steps.map((step) => {
    const page = step.pages[0]
    const selected = plan.tasks.find((task) => task.line === step.id && task.saved && !task.done && sameUnit(task.sourceRef, book.id, unit.unit))
    const to = marked(step.id === 'quiz' ? `/session?source=quiz&${params}` : selected?.to ?? (step.id === 'input' || step.id === 'vocabulary' ? `/library/textbooks/${book.id}/${page?.key ?? progress.inputPages[0]?.key}`
      : step.id === 'focus' ? `/session?source=today&${params}`
        : step.id === 'output' ? `/${wrote ? 'speaking' : 'writing'}?mode=today&${params}` : `/fluency?mode=conjugation&${params}`), book.id, from)
    const unavailable = step.id === 'quiz' ? progress.quiz.notApplicable || !(progress.quiz.unlocked || progress.quiz.optional) : step.status === 'locked' || step.status === 'unavailable' || Boolean(step.reason)
    return { step, to, unavailable, label: step.id === 'quiz' ? quizStatusLabel(progress.quiz) : labels[step.status] }
  })
  return { progress, isCurrent, skipped, steps }
}
