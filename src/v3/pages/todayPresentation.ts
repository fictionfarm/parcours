import type { CoreTask } from '@/learn/coreSession.mjs'
import { listened, viewed } from '@/learn/mainline.mjs'
import type { LearnRecords } from '../learn/types'

/** Display counts only: completion and task selection remain owned by the learning model. */
export function taskProgressLabel(task: Omit<CoreTask, 'to'>, records?: LearnRecords) {
  if (!records || ['unavailable', 'input-complete', 'focus-complete'].includes(task.kind)) return undefined
  if (task.kind === 'textbook') {
    const total = task.pages.length + task.media.length
    const done = task.pages.filter((page) => viewed(records, task.bookId!, page.page)).length
      + task.media.filter((medium) => listened(records, task.bookId!, medium.id)).length
    return total ? `${done} / ${total}` : undefined
  }
  if (task.kind === 'grammar' || task.kind === 'quiz-review') {
    const ids = new Set([...task.reviewIds, ...task.itemIds])
    const answered = new Set(records.attempts.filter((a) => a.activityId === task.activityId && a.kind === 'first' && ids.has(a.itemId)).map((a) => a.itemId))
    return ids.size ? `${answered.size} / ${ids.size}` : undefined
  }
  if (task.kind === 'conjugation' && task.count) {
    const done = records.fluency.filter((r) => r.activityId === task.activityId && r.kind === 'conjugation').length
    return `${Math.min(done, task.count)} / ${task.count}`
  }
  // Other activities are completed as one saved result, not inferred partial work.
  return task.kind === 'quiz' ? undefined : `${task.done ? 1 : 0} / 1`
}

/** Only use an existing read-only review route. Other activities have no saved review screen. */
export function taskReviewUrl(task: Omit<CoreTask, 'to'>, records?: LearnRecords) {
  if (!task.done || task.kind !== 'writing') return undefined
  const piece = records?.writing.find((record) => record.activityId === task.activityId && record.sujetId === task.itemId)
  return piece ? `/writing?piece=${encodeURIComponent(piece.sessionId)}` : undefined
}
