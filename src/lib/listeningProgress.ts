import type { ListeningAttempt } from '@/types/domain'

export const LISTENING_COMPLETION_WORDS = 50
export const LISTENING_COMPLETION_ACCURACY = 0.8

export interface ListeningProgress {
  referenceWords: number
  weightedAccuracy: number
  distinctSegments: number
  completed: boolean
}
export function summarizeListeningProgress(attempts: ListeningAttempt[]): ListeningProgress {
  const latestBySegment = new Map<string, ListeningAttempt>()
  for (const attempt of attempts) {
    if (!attempt.independent || attempt.segmentIndex === undefined || attempt.referenceWordCount < 4) continue
    const key = `${attempt.episodeId}:${attempt.segmentIndex}`
    const previous = latestBySegment.get(key)
    if (!previous || attempt.createdAt >= previous.createdAt) latestBySegment.set(key, attempt)
  }
  const verified = [...latestBySegment.values()]
  const referenceWords = verified.reduce((sum, attempt) => sum + attempt.referenceWordCount, 0)
  const weightedCorrectWords = verified.reduce(
    (sum, attempt) => sum + attempt.referenceWordCount * attempt.accuracy,
    0,
  )
  const weightedAccuracy = referenceWords ? weightedCorrectWords / referenceWords : 0
  return {
    referenceWords,
    weightedAccuracy,
    distinctSegments: verified.length,
    completed: referenceWords >= LISTENING_COMPLETION_WORDS
      && weightedAccuracy >= LISTENING_COMPLETION_ACCURACY,
  }
}
