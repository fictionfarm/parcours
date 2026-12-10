import { db, type ParcoursDatabase } from '@/db/db'
import type { LessonContent } from '@/data/lessonContent'
import { acceptsLessonStudyState } from '@/features/units/lessonStudyState'
import { createId } from '@/lib/ids'
import type { LessonStudyRecord, LessonStudyState } from '@/types/lessonStudy'

type WriteJob = { run: () => Promise<LessonStudyRecord>; result?: LessonStudyRecord }
type WriteQueue = { jobs: WriteJob[]; tail: Promise<unknown> }
const queues = new WeakMap<ParcoursDatabase, WriteQueue>()

function queueFor(database: ParcoursDatabase) {
  let queue = queues.get(database)
  if (!queue) { queue = { jobs: [], tail: Promise.resolve() }; queues.set(database, queue) }
  return queue
}

/** Keep failed writes for retry; later input must not erase an earlier unsaved answer. */
function enqueue(database: ParcoursDatabase, run: WriteJob['run']) {
  const queue = queueFor(database)
  const job: WriteJob = { run }
  queue.jobs.push(job)
  const next = queue.tail.catch(() => undefined).then(async () => {
    if (job.result) return job.result
    while (queue.jobs.length) {
      const first = queue.jobs[0]
      first.result = await first.run()
      queue.jobs.shift()
      if (first === job) return first.result
    }
    if (job.result) return job.result
    throw new Error('引导学习保存尚未完成，请重试。')
  })
  queue.tail = next
  return next
}

/** Used before backup, archive replacement and native quit. */
export async function flushLessonStudyWrites(database: ParcoursDatabase = db): Promise<void> {
  const queue = queueFor(database)
  queue.tail = queue.tail.catch(() => undefined).then(async () => {
    while (queue.jobs.length) {
      const first = queue.jobs[0]
      first.result = await first.run()
      queue.jobs.shift()
    }
  })
  let current: Promise<unknown>
  do { current = queue.tail; await current } while (current !== queue.tail)
}

/** Preserve answers for explanation copy or a new optional speaking cue, never changed questions. */
function previousLessonWithCompatibleTeachingCopy(revision: string, lesson: LessonContent): LessonContent | undefined {
  let previous: unknown
  try { previous = JSON.parse(revision) } catch { return undefined }
  if (!previous || typeof previous !== 'object' || Array.isArray(previous)) return undefined
  const previousLesson = previous as Record<string, unknown>
  if (!Array.isArray(previousLesson.explanations) || previousLesson.explanations.length !== lesson.explanations.length) return undefined
  const adjusted = structuredClone(previousLesson)
  const explanations: Record<string, unknown>[] = []
  for (const [index, value] of previousLesson.explanations.entries()) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const point = value as Record<string, unknown>
    const current = lesson.explanations[index]
    if (typeof point.explanation !== 'string' || typeof point.commonMistake !== 'string'
      || !Array.isArray(point.contrast) || point.contrast.length !== current.contrast.length) return undefined
    const contrast: Record<string, unknown>[] = []
    for (const [contrastIndex, value] of point.contrast.entries()) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
      const pair = value as Record<string, unknown>
      if (typeof pair.french !== 'string' || typeof pair.meaning !== 'string') return undefined
      contrast.push({ ...pair, french: current.contrast[contrastIndex].french, meaning: current.contrast[contrastIndex].meaning })
    }
    explanations.push({ ...point, explanation: current.explanation, contrast, commonMistake: current.commonMistake })
  }
  adjusted.explanations = explanations
  const transfer = previousLesson.transfer
  if (!transfer || typeof transfer !== 'object' || Array.isArray(transfer)) return undefined
  // The speaking cue is unscored presentation content. Existing writing prompts and
  // checks still have to match exactly, as do every sentence and answer below.
  if (!Object.hasOwn(transfer, 'speaking') && lesson.transfer.speaking) {
    adjusted.transfer = { ...transfer, speaking: lesson.transfer.speaking }
  }
  // Full comparison also rejects missing/extra fields, changed identities and malformed old content.
  return JSON.stringify(adjusted) === JSON.stringify(lesson) ? previous as LessonContent : undefined
}

export async function loadLessonStudy(lesson: LessonContent, database: ParcoursDatabase = db) {
  await flushLessonStudyWrites(database)
  const revision = JSON.stringify(lesson)
  const record = await database.lessonStudies.where('[unitId+revision]').equals([lesson.unitId, revision]).first()
  if (record && (record.version !== 1 || record.weekId !== lesson.weekId || !acceptsLessonStudyState(record, lesson))) {
    throw new Error('已保存的引导学习记录暂时无法读取；原记录仍保留。')
  }
  if (record) return record
  const previousRecords = await database.lessonStudies.where('unitId').equals(lesson.unitId).toArray()
  previousRecords.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  for (const previous of previousRecords) {
    if (previous.version !== 1 || previous.weekId !== lesson.weekId) continue
    const previousLesson = previousLessonWithCompatibleTeachingCopy(previous.revision, lesson)
    if (!previousLesson || !acceptsLessonStudyState(previous, previousLesson)) continue
    const restored = { ...previous, revision }
    if (acceptsLessonStudyState(restored, lesson)) return restored
  }
  return undefined
}

export function saveLessonStudy(lesson: LessonContent, state: LessonStudyState, database: ParcoursDatabase = db) {
  if (!acceptsLessonStudyState(state, lesson)) return Promise.reject(new Error('引导草稿与当前课文不一致，未覆盖已有记录。'))
  // Do not retain mutable React objects or accept record identifiers from a draft.
  const snapshot: LessonStudyState = {
    revision: state.revision, phase: state.phase, point: state.point, detail: state.detail,
    activityIndex: state.activityIndex, sourceStart: state.sourceStart, selectedId: state.selectedId,
    expanded: state.expanded, answers: { ...state.answers }, checked: { ...state.checked },
  }
  return enqueue(database, () => database.transaction('rw', database.lessonStudies, async () => {
    const previous = await database.lessonStudies.where('[unitId+revision]').equals([lesson.unitId, snapshot.revision]).first()
    const now = new Date().toISOString()
    const record: LessonStudyRecord = {
      ...snapshot, id: previous?.id ?? createId('lesson-study'), version: 1,
      unitId: lesson.unitId, weekId: lesson.weekId, createdAt: previous?.createdAt ?? now, updatedAt: now,
    }
    await database.lessonStudies.put(record)
    return record
  }))
}
