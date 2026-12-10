import { describe, expect, it } from 'vitest'
import { acceptedAnswerSurfaces, QUESTION_BLANK_PATTERN } from './exerciseAnswerSurface.mjs'
import { exercisePedagogyAuditPrompt, prepareExercisePedagogyAudit, validateExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'
import { prepareExerciseAuditModelInput } from './exercisePedagogyCitations.mjs'
import { EXERCISE_ANSWER_UNIT_AUDIT_NOTE } from './exercisePedagogyRubrics.mjs'
import observed from '../tests/fixtures/b2MultiSentenceBlankAudit.json'

const normalize = (text) => text.normalize('NFC').replaceAll('’', "'")
const b1 = { kind: 'grammar', level: 'B1', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }
function syntheticQuestion(overrides = {}) {
  return { id: 'scope-test', type: 'fill-blank', prompt: '完成两句过去时叙述：___',
    answer: 'Léa lisait quand Paul est arrivé. Puis ils ont discuté.', acceptableAnswers: [], options: [],
    difficulty: 3, conceptKey: '叙事视角', explanation: '合成作答范围测试，不认证教学难度。', ...overrides }
}
const span = (text) => ({ start: 0, end: Math.min(text.length, 40), quote: text.slice(0, 40) })
function scopeRejection(candidate) {
  return { questionId: candidate.questionId, candidateHash: candidate.candidateHash, verdict: 'revise',
    perspective: { status: 'explicit', cueSpans: [span(candidate.question.prompt)], counterReading: null },
    alternatives: [{ candidateIndex: 0, status: 'contradicted', cueIndexes: [0], reason: '答案重复了空格外已固定的主语和补语，完整回填不符合题干作答范围。' }],
    demand: { assessedBand: 3, scopeFit: 'supported', operations: [{ kind: 'clause-integration',
      promptSpan: span(candidate.question.prompt), answerSpan: span(candidate.question.answer) }] },
    explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: ['ANSWER_UNIT_MISMATCH'] }
}

describe('audit answerUnit names the response region, not grammatical sentence count', () => {
  it.each(observed.entries)('keeps real $question.id whole-sentence blank filling and recorded hash intact', ({ question, hash }) => {
    const original = JSON.stringify(question)
    const prepared = prepareExercisePedagogyAudit([question], observed.unit)
    expect(prepared.repairs).toEqual([])
    const candidate = prepared.candidates[0], surface = candidate.candidateSurfaces[0]
    expect(candidate.answerUnit).toBe('fragment')
    expect(candidate.candidateHash).toBe(hash)
    const prompt = normalize(question.prompt), blank = QUESTION_BLANK_PATTERN.exec(prompt)
    expect(surface.text).toBe(prompt.slice(0, blank.index) + normalize(question.answer) + prompt.slice(blank.index + blank[0].length))
    expect(surface.text.slice(surface.start, surface.end)).toBe(normalize(question.answer))
    expect(surface.end - surface.start).toBe(normalize(question.answer).length)
    expect(surface.text).not.toContain('___')
    expect(question.answer.split('.').filter((part) => part.trim())).toHaveLength(question.id === 'q16' ? 2 : 1)
    const projected = prepareExerciseAuditModelInput(prepared.candidates).candidates[0]
    expect(projected.answerUnit).toBe('fragment')
    expect(projected.candidateSurfaces[0].text).toBe(surface.text)
    expect(projected.candidateHash).toBe(hash)
    expect(JSON.stringify(question)).toBe(original)
  })

  it('preserves the actual revise responses rather than silently converting the observed false rationale to pass', () => {
    const prepared = prepareExercisePedagogyAudit(observed.entries.map((entry) => entry.question), observed.unit)
    const result = validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: observed.entries.map((entry) => entry.audit) })
    expect(result.protocolErrors).toEqual([])
    expect(result.ok).toBe(false)
    expect(result.accepted).toEqual([])
    expect(result.repairs.map(({ id, code }) => ({ id, code }))).toEqual([
      { id: 'q15', code: 'ANSWER_UNIT_MISMATCH' }, { id: 'q16', code: 'ANSWER_UNIT_MISMATCH' },
    ])
  })

  it.each([b1, observed.unit])('uses the same region definition for $level while preserving multi-sentence fill surfaces', (unit) => {
    const question = syntheticQuestion({ conceptKey: unit.concepts[0] })
    const prepared = prepareExercisePedagogyAudit([question], unit)
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].answerUnit).toBe('fragment')
    expect(prepared.candidates[0].candidateSurfaces[0].text).toBe(`完成两句过去时叙述：${question.answer}`)
    expect(exercisePedagogyAuditPrompt(unit)).toContain(EXERCISE_ANSWER_UNIT_AUDIT_NOTE)
    // A definition in the prompt does not manufacture an audit verdict.
    expect(prepared.candidates[0]).not.toHaveProperty('verdict')
  })

  it('still exposes and rejects a real whole-sentence answer incorrectly inserted into a smaller blank', () => {
    const question = syntheticQuestion({ prompt: 'Présentez une activité en cours : Léa ___ dans la cuisine.', answer: 'Léa cuisinait dans la cuisine.' })
    const prepared = prepareExercisePedagogyAudit([question], b1)
    expect(acceptedAnswerSurfaces(question)[0].text).toBe('Présentez une activité en cours : Léa Léa cuisinait dans la cuisine. dans la cuisine.')
    const result = validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: [scopeRejection(prepared.candidates[0])] })
    expect(result.ok).toBe(false)
    expect(result.accepted).toEqual([])
    expect(result.repairs.map((repair) => repair.code)).toContain('ANSWER_UNIT_MISMATCH')
    expect(result.repairs.map((repair) => repair.code)).toContain('REFERENCE_ANSWER_INVALID')
  })

  it.each([
    { type: 'fill-blank', answerUnit: 'sentence' },
    { type: 'rewrite', answerUnit: 'fragment', prompt: 'Réécrivez au passé : « Léa lit dans la cuisine. »', answer: 'Léa lisait dans la cuisine.' },
  ])('keeps the pre-existing static response-region guard for $type', (overrides) => {
    expect(prepareExercisePedagogyAudit([syntheticQuestion(overrides)], b1).repairs).toMatchObject([{ code: 'SOURCE_UNRELIABLE' }])
  })

  it('does not interpret the whole-rewrite region as a one-sentence limit', () => {
    const question = syntheticQuestion({ type: 'rewrite', prompt: 'Réécrivez au passé, en deux phrases : « Léa lit. Paul arrive. »',
      answer: 'Léa lisait. Paul est arrivé.' })
    const candidate = prepareExercisePedagogyAudit([question], b1).candidates[0]
    expect(candidate.answerUnit).toBe('sentence')
    expect(candidate.candidateSurfaces[0].text).toBe(question.answer)
  })
})
