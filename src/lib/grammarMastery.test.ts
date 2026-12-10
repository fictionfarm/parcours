import { describe, expect, it } from 'vitest'
import type { GrammarRecord } from '@/types/domain'
import { evaluateGrammarMastery, grammarEvidenceErrors } from '@/lib/grammarMastery'

const complete: GrammarRecord = {
  id: 'g1', grammarKey: 'articles', title: '冠词', level: 'A1', rule: '冠词与名词配合。',
  contrast: '定冠词指已知对象，不定冠词引入对象。', controlledCorrect: 18, controlledTotal: 20,
  transformations: Array.from({ length: 10 }, (_, index) => `转换 ${index + 1}`),
  personalExamples: Array.from({ length: 5 }, (_, index) => `例句 ${index + 1}`),
  writingUsageCount: 3, writingVerified: true, rationale: '根据对象是否已知选择。',
  firstCompletedAt: '2026-01-01', retestAt: '2026-01-15', retestScore: 0.85,
  updatedAt: '2026-01-15T00:00:00Z',
}

describe('grammar mastery thresholds', () => {
  it('accepts the exact thresholds', () => expect(evaluateGrammarMastery(complete).mastered).toBe(true))
  it('rejects 17/20', () => expect(evaluateGrammarMastery({ ...complete, controlledCorrect: 17 }).mastered).toBe(false))
  it('rejects a retest below 85%', () => expect(evaluateGrammarMastery({ ...complete, retestScore: 0.8499 }).mastered).toBe(false))
  it('reverts when writing evidence is removed', () => expect(evaluateGrammarMastery({ ...complete, writingVerified: false }).mastered).toBe(false))
  it('rejects a correct count above the total instead of reporting over 100%', () => {
    const result = evaluateGrammarMastery({ ...complete, controlledCorrect: 25 }, '2026-07-18')
    expect(result.mastered).toBe(false)
    expect(result.controlledAccuracy).toBe(0)
    expect(result.reasons.join(' ')).toMatch(/不能超过/)
  })
  it('does not count whitespace-only transformation or example lines', () => {
    const result = evaluateGrammarMastery({
      ...complete,
      transformations: Array.from({ length: 10 }, () => '   '),
      personalExamples: Array.from({ length: 5 }, () => '\t'),
    }, '2026-07-18')
    expect(result.mastered).toBe(false)
    expect(result.reasons).toContain('句子转换不足 10 个')
    expect(result.reasons).toContain('个人例句不足 5 个')
  })
  it('rejects invalid, reversed, or future evidence dates', () => {
    expect(grammarEvidenceErrors({ ...complete, retestAt: '2026-02-30' }, '2026-07-18').join(' ')).toMatch(/有效日历日期/)
    expect(grammarEvidenceErrors({ ...complete, firstCompletedAt: '2026-03-01', retestAt: '2026-02-28' }, '2026-07-18').join(' ')).toMatch(/不能早于/)
    expect(evaluateGrammarMastery({ ...complete, firstCompletedAt: '2027-01-01', retestAt: '2027-01-15' }, '2026-07-18').mastered).toBe(false)
  })
})
