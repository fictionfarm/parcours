import type { VocabularyEntry, VocabularyReviewAttempt } from '@/types/domain'
import { addLocalDays, isDue } from '@/lib/dates'
import { createId } from '@/lib/ids'

export const VOCABULARY_CHECKPOINT_DAYS = [1, 3, 7, 14, 30, 60] as const
export const VOCABULARY_PASS_RATE = 0.85

interface ReviewResult {
  entry: VocabularyEntry
  attempt: VocabularyReviewAttempt
}

export function reviewVocabulary(
  source: VocabularyEntry,
  recallRate: number,
  attemptedOn: string,
  attemptedAt = new Date().toISOString(),
): ReviewResult {
  const boundedRate = Math.min(1, Math.max(0, recallRate))
  const checkpointIndex = Math.min(
    source.checkpointIndex,
    VOCABULARY_CHECKPOINT_DAYS.length - 1,
  )
  const passed = boundedRate >= VOCABULARY_PASS_RATE
  const attempt: VocabularyReviewAttempt = {
    id: createId('vocab-review'),
    entryId: source.id,
    epoch: source.epoch,
    checkpointIndex,
    attemptedAt,
    recallRate: boundedRate,
    passed,
  }

  if (source.initialRecallPending) {
    return {
      attempt,
      entry: {
        ...source,
        initialRecallPending: false,
        checkpointIndex: 0,
        nextReviewDate: addLocalDays(attemptedOn, 1),
        status: 'learning',
        updatedAt: new Date().toISOString(),
      },
    }
  }

  if (!passed && checkpointIndex === 4) {
    return {
      attempt,
      entry: {
        ...source,
        epoch: source.epoch + 1,
        epochStartedAt: attemptedOn,
        checkpointIndex: 0,
        nextReviewDate: addLocalDays(attemptedOn, VOCABULARY_CHECKPOINT_DAYS[0]),
        status: 'learning',
        updatedAt: new Date().toISOString(),
      },
    }
  }

  if (!passed) {
    return {
      attempt,
      entry: {
        ...source,
        nextReviewDate: addLocalDays(attemptedOn, 1),
        status: 'learning',
        updatedAt: new Date().toISOString(),
      },
    }
  }

  if (checkpointIndex === VOCABULARY_CHECKPOINT_DAYS.length - 1) {
    return {
      attempt,
      entry: {
        ...source,
        status: 'mature',
        nextReviewDate: '',
        updatedAt: new Date().toISOString(),
      },
    }
  }

  const nextIndex = checkpointIndex + 1
  const delta = VOCABULARY_CHECKPOINT_DAYS[nextIndex] - VOCABULARY_CHECKPOINT_DAYS[checkpointIndex]
  return {
    attempt,
    entry: {
      ...source,
      checkpointIndex: nextIndex,
      nextReviewDate: addLocalDays(attemptedOn, delta),
      updatedAt: new Date().toISOString(),
    },
  }
}

export function dueVocabulary(entries: VocabularyEntry[], today: string): VocabularyEntry[] {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    if (entry.status === 'mature' || seen.has(entry.id) || !isDue(entry.nextReviewDate, today)) {
      return false
    }
    seen.add(entry.id)
    return true
  })
}

export function isExactVocabularyDuplicate(
  candidate: Pick<VocabularyEntry, 'term' | 'meaning' | 'partOfSpeech'>,
  existing: VocabularyEntry[],
): boolean {
  const normalize = (value: string) => value.trim().toLocaleLowerCase('fr')
  return existing.some(
    (entry) =>
      normalize(entry.term) === normalize(candidate.term) &&
      normalize(entry.meaning) === normalize(candidate.meaning) &&
      normalize(entry.partOfSpeech) === normalize(candidate.partOfSpeech),
  )
}
