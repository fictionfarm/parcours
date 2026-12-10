import { db } from '@/db/db'
import type { ExerciseSet, PracticeProgress } from '@/types/domain'
import { practiceProgressV2 } from './practiceResponses'

let writes: Promise<unknown> = Promise.resolve()
/** Await this before exporting the archive on application quit. */
export async function flushPracticeDraftWrites() {
  let pending: Promise<unknown>
  do {
    pending = writes
    await pending
  } while (pending !== writes)
}

export function savePracticeProgress(setId: string, draft: PracticeProgress) {
  const next = writes.catch(() => undefined).then(() => db.transaction('rw', db.exerciseSets, async () => {
    const set = await db.exerciseSets.get(setId)
    if (!set || set.practiceState === 'completed' || set.practiceState === 'dismissed') return
    await db.exerciseSets.update(setId, { practiceState: 'active', draft, updatedAt: draft.updatedAt })
  }))
  writes = next
  return next
}

export function endPracticeProgress(setId: string, state: 'completed' | 'dismissed') {
  const next = writes.catch(() => undefined).then(() => db.exerciseSets.update(setId, { practiceState: state, draft: undefined, updatedAt: new Date().toISOString() }))
  writes = next
  return next
}

export function practiceContextKey(unitId: string, taskId: string | undefined, focusErrorIds: string[]) {
  return JSON.stringify([unitId, taskId ?? null, [...focusErrorIds].sort()])
}

/** Select the same resumable work as the practice page without changing the archive. */
export async function readPracticeProgress(
  unitId: string, taskId: string | undefined, contextKey: string,
  legacy?: { set: ExerciseSet; index: number; answer: string; outcomes: boolean[]; revealed: boolean; elapsedSeconds: number },
  focused = false,
): Promise<{ set: ExerciseSet; draft: PracticeProgress } | undefined> {
  // A previous failed write must not prevent a fresh database recovery attempt.
  await flushPracticeDraftWrites().catch(() => undefined)
  const sets = (await db.exerciseSets.where('unitId').equals(unitId).toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const set of sets) {
    if (!set.questions.length) continue
    if (set.draft ? set.draft.contextKey !== contextKey : (set.taskId && set.taskId !== taskId) || (focused && set.id !== legacy?.set.id) || (!focused && set.questions.some((q) => q.retestErrorId))) continue
    if (set.practiceState === 'completed' || set.practiceState === 'dismissed') return
    const sessions = await db.sessions.where('sourceId').equals(set.id).toArray()
    if (set.draft?.version !== 2 && sessions.some((session) => session.status === 'completed')) return
    let draft = set.draft ?? (legacy?.set.id === set.id ? { index: legacy.index, answer: legacy.answer, outcomes: legacy.outcomes, revealed: legacy.revealed, elapsedSeconds: legacy.elapsedSeconds, version: 1 as const, contextKey, updatedAt: new Date().toISOString() } : undefined)
    const attempts = await db.exerciseAttempts.where('setId').equals(set.id).sortBy('attemptedAt')
    if (draft?.version === 2) {
      if (draft.index >= set.questions.length || Object.keys(draft.responses).some((id) => !set.questions.some((q) => q.id === id))) continue
      const restored = practiceProgressV2(set, draft, attempts)
      return { set, draft: restored }
    }
    const outcomes: boolean[] = []
    let lastAnswer = ''
    for (const question of set.questions) {
      const attempt = [...attempts].reverse().find((item) => item.questionId === question.id)
      if (!attempt) break
      outcomes.push(attempt.correct)
      lastAnswer = attempt.answer
    }
    // An attempt may have committed just before the UI draft write. Never ask it twice.
    if (!draft || outcomes.length > draft.outcomes.length) {
      draft = { version: 1, contextKey, index: Math.max(0, outcomes.length - 1), answer: lastAnswer, outcomes, revealed: outcomes.length > 0, elapsedSeconds: draft?.elapsedSeconds ?? 0, updatedAt: new Date().toISOString() }
    }
    if (draft.index >= set.questions.length || draft.outcomes.length !== draft.index + (draft.revealed ? 1 : 0)) continue
    return { set, draft }
  }
}

export async function restorePracticeProgress(...args: Parameters<typeof readPracticeProgress>) {
  const saved = await readPracticeProgress(...args)
  if (saved) await savePracticeProgress(saved.set.id, saved.draft)
  return saved
}
