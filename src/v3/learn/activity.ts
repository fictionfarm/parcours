import { pruneTask } from '@/learn/pruning.mjs'
import { useSearchParams } from 'react-router-dom'
import { useMemo } from 'react'
import { levelOf } from '@/learn/unitSteps.mjs'
import type { SourceRef } from '@/learn/sourceRef.mjs'
import type { CoreTask } from '@/learn/coreSession.mjs'
import { quizState } from '@/learn/unitQuiz.mjs'
import { useRecords } from './recordsContext'
import { useTodayPlan } from './useTodayPlan'

/** A route carries task identity, not mutable progress. Re-entering resumes that task. */
export function useActivity() {
  const [params] = useSearchParams()
  const { records } = useRecords(), plan = useTodayPlan()
  const activityId = params.get('activity')
  let rawTask: CoreTask | undefined = records?.mainline?.flatMap((e) => e.type === 'session-started' ? e.tasks : []).find((t) => t.activityId === activityId)
  if (params.get('source') === 'quiz-review') {
    const ref: SourceRef = { kind: 'textbook', id: params.get('book') ?? '', unit: params.get('unit') ?? '', label: '单元测验' }
    const state = quizState(ref, records)
    if (state.latest && activityId === `review-${state.latest.activityId}`) rawTask = { kind: 'quiz-review', line: 'focus', activityId, sourceRef: ref,
      pages: [], media: [], reviewIds: [], itemIds: state.wrongIds }
  }
  const task = useMemo(() => rawTask && pruneTask(rawTask, records?.pruning), [rawTask, records?.pruning])
  const bookId = task?.sourceRef.id ?? params.get('book') ?? plan.model?.core?.sourceRef.id ?? plan.model?.current?.bookId ?? 'latelier-a1'
  const unit = task?.sourceRef.unit ?? params.get('unit') ?? plan.model?.core?.sourceRef.unit ?? plan.model?.current?.unit ?? '0'
  const explicitBook = params.has('book')
  const context = useMemo(() => {
    const sourceRef: SourceRef | undefined = task?.sourceRef ?? (explicitBook ? { kind: 'textbook', id: bookId, unit, label: `L'atelier ${levelOf(bookId)}` } : undefined)
    return { ...(sourceRef ? { sourceRef } : {}), ...(task ? { activityId: task.activityId } : {}) }
  }, [task, explicitBook, bookId, unit])
  // A catalogue or exercise-source failure is reported on Today; it must not hold other pages on « loading ».
  return { task, bookId, unit, ready: plan.ready || Boolean(records && plan.error), level: levelOf(bookId),
    context }
}
