import { createContext, useContext } from 'react'
import { mainlinePosition, leftCore } from '@/learn/mainline.mjs'
import { activeCore, makeSession, sessionProgress, type CoreTask } from '@/learn/coreSession.mjs'
import { useRecords } from './recordsContext'
import { localDate } from './schedule'
import { BANK } from './bank'
import { exercisePool } from '@/learn/unitExercises.mjs'
import { writingReviewItems } from './writing'
import { candidatesFor, currentForSession, taskDescription, taskNames, taskUrl } from './mainline'
import type { LearnRecords } from './types'
import type { Textbook } from '../textbook/types'
import { chunkCatalogue, planChunks } from './chunks'
import type { ImportedReadingText, LibraryBookTitle } from './reading'
import { dueGrammar } from './compound'
import { levelOf } from '@/learn/unitSteps.mjs'

export const TodayPlanContext = createContext<TodayPlan | undefined>(undefined)
export function useTodayPlan() {
  const shared = useContext(TodayPlanContext)
  const { records, error } = useRecords()
  return shared ?? { ...calculateTodayPlan(records, localDate(new Date())), error, books: [] as Textbook[] }
}
export function calculateTodayPlan(records: LearnRecords | undefined, today: string, books: Textbook[] = [], imported: ImportedReadingText[] = []) {
  const position = mainlinePosition(books, records, BANK, { today })
  const chunks = chunkCatalogue(books), studiedUnits = position.units.filter((unit) => unit.complete)
  if (!records) return { records, ready: false, today, tasks: [], model: undefined, position, chunks, dueReviews: { grammar: 0, chunks: 0 } }
  const previousCore = activeCore(records, today, books)
  const previousUnit = currentForSession(previousCore, books, records)
  const core = previousUnit?.quiz.passed || previousUnit?.complete && previousUnit.quiz.notApplicable || leftCore(previousUnit, position, records) ? undefined : previousCore
  const current = currentForSession(core, books, records) ?? position.current
  const candidates = current ? candidatesFor(current, records, today, core?.complete ? 'extra' : 'core', chunks, studiedUnits, imported) : undefined
  const dueChunks = current ? planChunks({ chunks, records: records.fluency, today, scope: { ...current, studiedUnits, decisions: records.pruning }, dueOnly: true }).due : 0
  const preview = core ?? (current && candidates ? makeSession({ current, records, today, at: new Date(`${today}T12:00:00`).toISOString(), candidates }) : undefined)
  const progress = preview ? sessionProgress(preview, records, books, { today }) : undefined
  const extra = Boolean(core?.complete) && !(current?.prerequisitesComplete && !current.complete)
  const lastExtra = records.mainline?.filter((e) => e.type === 'session-started' && e.mode === 'extra' && e.day === today).at(-1)
  const extraPlan = extra && current && candidates ? makeSession({ current, records, today, at: new Date(`${today}T12:00:00`).toISOString(), candidates, mode: 'extra', serial: records.mainline?.filter((e) => e.type === 'session-started' && e.mode === 'extra').length ?? 0 }) : undefined
  // Each extra line advances independently. A finished line offers another task immediately.
  const selected = extra ? extraPlan?.tasks.map((task) => {
    if (lastExtra?.type !== 'session-started') return task
    const last = sessionProgress(lastExtra, records, books).tasks.find((t) => t.line === task.line)
    return last && !last.done ? last : task
  }) : progress?.tasks
  const exerciseLevels = new Map([...BANK, ...(current ? exercisePool(records, current.bookId, current.unit, current.level) : []), ...writingReviewItems(records.writing)].map((item) => [item.id, item.level]))
  const tasks = (selected ?? []).map((task: CoreTask) => {
    const locked = task.line === 'output' && !current?.unlocked
    const available = !locked && !['unavailable', 'input-complete', 'focus-complete'].includes(task.kind) && (task.kind !== 'grammar' || task.itemIds.length + task.reviewIds.length > 0) && (!['writing', 'speaking'].includes(task.kind) || Boolean(task.itemId))
    return { ...task, id: task.line, name: taskNames[task.line], done: Boolean(task.done), to: taskUrl(task), available, locked,
      dueChunks: task.kind === 'retell' ? dueChunks : 0,
      description: taskDescription(task, task.reviewIds.flatMap((id) => exerciseLevels.get(id) ?? [])), saved: task.kind === 'quiz' || task.kind === 'quiz-review' || (records.mainline?.some((e) => e.type === 'session-started' && e.tasks.some((t) => t.activityId === task.activityId)) ?? false) }
  })
  const primary = tasks.find((task) => !task.done && task.available)?.id
  // Every review that is due, whatever today's round holds: it is still counted once 语言聚焦 is done or
  // the textbooks are finished. Chunks are counted in the scope the « 到期语块 » round opens on (useActivity).
  const reviewBook = core?.sourceRef.id ?? current?.bookId ?? lastUnit(records)?.bookId ?? 'latelier-a1'
  const reviewUnit = core?.sourceRef.unit ?? current?.unit ?? lastUnit(records)?.unit ?? '0'
  const dueReviews = {
    grammar: dueGrammar(records, today, [...BANK, ...exercisePool(records, reviewBook, reviewUnit, levelOf(reviewBook))]),
    chunks: planChunks({ chunks, records: records.fluency, today, scope: { bookId: reviewBook, unit: reviewUnit, level: levelOf(reviewBook), studiedUnits, decisions: records.pruning }, dueOnly: true }).due,
  }
  return { records, ready: true, today, tasks, position, chunks, dueReviews, model: { current, core, progress, extra, candidates, primary, due: tasks.find((task) => task.line === 'focus')?.reviewIds.length ?? 0 } }
}
/** The unit of the last round started, for a learner past the last textbook unit. */
function lastUnit(records: LearnRecords) {
  const ref = records.mainline?.filter((event) => event.type === 'session-started').at(-1)?.sourceRef
  return ref?.kind === 'textbook' && ref.unit !== undefined ? { bookId: ref.id, unit: String(ref.unit) } : undefined
}
export type TodayPlan = ReturnType<typeof calculateTodayPlan> & { error?: string; books: Textbook[]; retryContent?: () => void
  /** Organised 书库 literature (summaries), as the reading rotation sees it. */
  importedLiterature?: ImportedReadingText[]
  /** Every 书库 book's title, any state: undefined until read (then no book is called deleted). */
  libraryBooks?: LibraryBookTitle[] }
