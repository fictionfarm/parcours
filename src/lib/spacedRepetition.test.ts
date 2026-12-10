import { describe, expect, it } from 'vitest'
import type { VocabularyEntry } from '@/types/domain'
import { dueVocabulary, isExactVocabularyDuplicate, reviewVocabulary } from '@/lib/spacedRepetition'

const baseEntry: VocabularyEntry = {
  id: 'v1', term: 'réussir', meaning: '成功', partOfSpeech: 'verbe', genderOrConjugation: '',
  fixedPreposition: 'réussir à', collocations: ['réussir un examen', 'réussir à faire'],
  wordFamily: 'réussite, réussi', antonymOrConfusable: 'échouer', personalExample: 'Je veux réussir le DELF.',
  register: 'neutral', topic: 'études', level: 'B1', source: 'test', isWritingChunk: false,
  epoch: 1, epochStartedAt: '2026-01-01', checkpointIndex: 4, nextReviewDate: '2026-01-31',
  status: 'learning', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
}

describe('vocabulary review schedule', () => {
  it('uses an immediate first retrieval without consuming the D1 checkpoint', () => {
    const result = reviewVocabulary({
      ...baseEntry,
      checkpointIndex: 0,
      nextReviewDate: '2026-01-01',
      initialRecallPending: true,
    }, 1, '2026-01-01')
    expect(result.entry).toMatchObject({
      initialRecallPending: false,
      checkpointIndex: 0,
      nextReviewDate: '2026-01-02',
    })
  })

  it('accepts exactly 85% at D30 and schedules D60', () => {
    const result = reviewVocabulary(baseEntry, 0.85, '2026-01-31')
    expect(result.entry.epoch).toBe(1)
    expect(result.entry.checkpointIndex).toBe(5)
    expect(result.entry.nextReviewDate).toBe('2026-03-02')
  })

  it('restarts an epoch below 85% at D30', () => {
    const result = reviewVocabulary(baseEntry, 0.8499, '2026-01-31')
    expect(result.entry.epoch).toBe(2)
    expect(result.entry.checkpointIndex).toBe(0)
    expect(result.entry.nextReviewDate).toBe('2026-02-01')
  })

  it('returns overdue items only once', () => {
    expect(dueVocabulary([baseEntry, { ...baseEntry, id: 'v2', nextReviewDate: '2026-02-02' }], '2026-02-01').map((e) => e.id)).toEqual(['v1'])
  })

  it('retries tomorrow after a failed non-D30 checkpoint', () => {
    const result = reviewVocabulary({ ...baseEntry, checkpointIndex: 2 }, -1, '2026-01-08')
    expect(result.attempt.recallRate).toBe(0)
    expect(result.entry.nextReviewDate).toBe('2026-01-09')
  })

  it('matures after passing D60 and removes the due date', () => {
    const result = reviewVocabulary({ ...baseEntry, checkpointIndex: 5 }, 2, '2026-03-02')
    expect(result.attempt.recallRate).toBe(1)
    expect(result.entry.status).toBe('mature')
    expect(result.entry.nextReviewDate).toBe('')
    expect(dueVocabulary([result.entry], '2026-04-01')).toEqual([])
  })

  it('detects only exact normalized sense duplicates', () => {
    expect(isExactVocabularyDuplicate({ term: ' RÉUSSIR ', meaning: '成功', partOfSpeech: 'VERBE' }, [baseEntry])).toBe(true)
    expect(isExactVocabularyDuplicate({ term: 'réussir', meaning: '考试及格', partOfSpeech: 'verbe' }, [baseEntry])).toBe(false)
  })
})
