import { describe, expect, it } from 'vitest'
import { summarizeListeningProgress } from '@/lib/listeningProgress'
import type { ListeningAttempt } from '@/types/domain'

function attempt(
  id: string,
  segmentIndex: number,
  referenceWordCount: number,
  accuracy: number,
  options: Partial<ListeningAttempt> = {},
): ListeningAttempt {
  return {
    id,
    sessionId: `session-${id}`,
    episodeId: 'episode-1',
    episodeTitle: 'Épisode',
    episodeUrl: 'https://example.com',
    learnerText: 'texte',
    segmentIndex,
    independent: true,
    referenceWordCount,
    accuracy,
    substitutions: 0,
    insertions: 0,
    deletions: 0,
    createdAt: `2026-07-25T00:00:0${segmentIndex}.000Z`,
    ...options,
  }
}

describe('listening completion progress', () => {
  it('requires 50 distinct reference words and 80 percent weighted accuracy', () => {
    const progress = summarizeListeningProgress([
      attempt('a', 0, 20, 0.9),
      attempt('b', 1, 18, 0.8),
      attempt('c', 2, 14, 0.85),
    ])
    expect(progress).toMatchObject({ referenceWords: 52, distinctSegments: 3, completed: true })
    expect(progress.weightedAccuracy).toBeGreaterThanOrEqual(0.8)
  })

  it('does not count revealed answers or repeat the same segment twice', () => {
    const progress = summarizeListeningProgress([
      attempt('a', 0, 30, 1),
      attempt('b', 0, 30, 1, { createdAt: '2026-07-25T00:01:00.000Z' }),
      attempt('c', 1, 40, 1, { independent: false }),
    ])
    expect(progress).toMatchObject({ referenceWords: 30, distinctSegments: 1, completed: false })
  })

  it('keeps the route incomplete when accuracy is below the threshold', () => {
    const progress = summarizeListeningProgress([
      attempt('a', 0, 30, 0.7),
      attempt('b', 1, 30, 0.75),
    ])
    expect(progress.referenceWords).toBe(60)
    expect(progress.completed).toBe(false)
  })
})
