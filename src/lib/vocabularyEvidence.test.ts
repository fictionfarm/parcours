import { describe, expect, it } from 'vitest'
import { hasCompleteVocabularyEvidence, hasVocabularyCaptureEvidence, vocabularyEvidenceErrors } from '@/lib/vocabularyEvidence'
import type { VocabularyEntry } from '@/types/domain'

const complete: VocabularyEntry = {
  id: 'v1', term: 'réussir', meaning: '成功', partOfSpeech: 'verbe', genderOrConjugation: '不适用',
  fixedPreposition: 'réussir à', collocations: ['réussir un examen', 'réussir à écrire'],
  wordFamily: 'réussite, réussi', antonymOrConfusable: 'échouer', personalExample: 'Je veux réussir.',
  register: 'neutral', topic: 'études', level: 'B1', source: 'test', isWritingChunk: false,
  epoch: 1, epochStartedAt: '2026-07-18', checkpointIndex: 0, nextReviewDate: '2026-07-19',
  status: 'learning', createdAt: '2026-07-18T00:00:00.000Z', updatedAt: '2026-07-18T00:00:00.000Z',
}

describe('complete vocabulary evidence', () => {
  it('lets a human capture a usable unit before optional enrichment', () => {
    expect(hasVocabularyCaptureEvidence({ term: 'bonjour', meaning: '你好' })).toBe(true)
  })
  it('accepts an explicit not-applicable marker', () => expect(hasCompleteVocabularyEvidence(complete)).toBe(true))
  it('rejects every blank required evidence field', () => {
    const broken = { ...complete, fixedPreposition: ' ', collocations: ['valide', ''] as [string, string] }
    expect(vocabularyEvidenceErrors(broken)).toHaveLength(2)
    expect(hasCompleteVocabularyEvidence(broken)).toBe(false)
  })
})
