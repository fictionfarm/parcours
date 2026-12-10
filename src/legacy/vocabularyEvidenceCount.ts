import { db, type ParcoursDatabase } from '@/db/db'
import { completeTaskFromEvidence } from '@/lib/learningSessions'
import { vocabularyTaskEvidenceTarget } from '@/legacy/taskNavigation'
import { hasVocabularyCaptureEvidence } from '@/lib/vocabularyEvidence'

export async function qualifyingVocabularyEvidenceCount(
  taskId: string,
  database: ParcoursDatabase = db,
): Promise<number> {
  const task = await database.tasks.get(taskId)
  if (!task || task.category !== 'vocabulary') return 0
  const readingSessions = (await database.sessions.toArray()).filter((session) => session.kind === 'reading')
  const sessions = readingSessions.filter((session) => session.taskId === taskId).sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  // The schedule is a suggestion, not proof of starting this task. In
  // particular it may be weeks in the future after a placement decision.
  const startedAt = sessions.find((session) => session.kind === 'reading')?.startedAt
  if (!startedAt) return 0
  const previousSetupTask = task.weekId === 2
    ? (await database.tasks.where('weekId').equals(1).toArray())
      .find((candidate) => candidate.category === 'vocabulary' && candidate.status === 'completed')
    : undefined
  const startsAfter = previousSetupTask?.completedAt && previousSetupTask.completedAt > startedAt
    ? previousSetupTask.completedAt
    : startedAt
  const [entries, reviews] = await Promise.all([
    database.vocabulary.where('createdAt').aboveOrEqual(startsAfter).toArray(),
    database.vocabularyReviews.where('attemptedAt').aboveOrEqual(startsAfter).toArray(),
  ])
  const recalledEntryIds = reviews
    .filter((review) => {
      if (!review.passed) return false
      if (review.sessionId) {
        const owner = readingSessions.find((session) => session.id === review.sessionId)
        return owner?.taskId === taskId && owner.startedAt <= review.attemptedAt
          && (!owner.endedAt || review.attemptedAt <= owner.endedAt)
      }
      // Older attempts have no session reference. Attribute them only inside
      // observed session intervals belonging unambiguously to this task.
      // An open task must never absorb every later recall from other courses.
      const owners = readingSessions.filter((session) => session.startedAt <= review.attemptedAt
        && review.attemptedAt <= (session.status === 'completed' ? session.endedAt ?? session.lastActiveAt : session.lastActiveAt))
      return owners.length > 0 && owners.every((session) => session.taskId === taskId)
    })
    .map((review) => review.entryId)
  if (task.weekId > 2) return new Set(recalledEntryIds).size
  return new Set([
    ...entries.filter(hasVocabularyCaptureEvidence).map((entry) => entry.id),
    ...recalledEntryIds,
  ]).size
}

export async function maybeCompleteVocabularyTask(
  taskId: string | undefined,
  database: ParcoursDatabase = db,
): Promise<boolean> {
  if (!taskId) return false
  const task = await database.tasks.get(taskId)
  if (!task || await qualifyingVocabularyEvidenceCount(taskId, database) < vocabularyTaskEvidenceTarget(task.weekId)) return false
  await completeTaskFromEvidence(taskId, database)
  return true
}
