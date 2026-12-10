import { describe, expect, it } from 'vitest'
import { bindExerciseAuditCitations, prepareExerciseAuditModelInput } from './exercisePedagogyCitations.mjs'
import { prepareExercisePedagogyAudit, validateExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'

const candidate = { questionId: 'q1', candidateHash: 'current', question: { prompt: '📚 Léa décrit une activité en cours ; Léa attend.', answer: 'attendait' } }
const span = (quote, start = -1, end = -1) => ({ quote, start, end })
function response(quote, hash = 'current') {
  return { schemaVersion: 1, audits: [{ questionId: 'q1', candidateHash: hash, verdict: 'pass', perspective: { cueSpans: [span(quote)] }, demand: { operations: [{ kind: 'aspect-relation', promptSpan: span(quote), answerSpan: span('attendait') }] } }] }
}
describe('host binding of literal audit citations', () => {
  it('repairs only offsets of an exact unique quote, including UTF-16 surrogate pairs', () => {
    const raw = response('une activité en cours'), before = structuredClone(raw)
    const result = bindExerciseAuditCitations(raw, [candidate])
    expect(result.audits[0].perspective.cueSpans[0]).toEqual(span('une activité en cours', 14, 35))
    expect(result.audits[0].demand.operations[0].answerSpan).toEqual(span('attendait', 0, 9))
    expect(raw).toEqual(before)
    expect(result.audits[0].candidateHash).toBe('current')
  })
  it('does not invent an absent quote, select among repeated quotes, or rebind an old hash', () => {
    for (const raw of [response('activité terminée'), response('Léa'), response('une activité en cours', 'old')]) {
      expect(bindExerciseAuditCitations(raw, [candidate]).audits[0].perspective.cueSpans).toEqual(raw.audits[0].perspective.cueSpans)
    }
  })
  it('preserves an already valid repeated quotation and does not fabricate missing fields', () => {
    const raw = response('Léa'); raw.audits[0].perspective.cueSpans = [span('Léa', 3, 6), { quote: 'une activité en cours' }]
    expect(bindExerciseAuditCitations(raw, [candidate]).audits[0].perspective.cueSpans).toEqual(raw.audits[0].perspective.cueSpans)
  })
})

describe('model input evidence without generator difficulty labels', () => {
  const unit = { level: 'B1', kind: 'grammar', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }
  const prompt = 'Choisissez la forme du passé demandée : présentez cette activité comme déjà en cours lors du retour. 📚 Quand Paul est revenu, Léa ___ un roman.'
  const question = { id: 'bounded', type: 'multiple-choice', prompt, answer: 'lisait', options: ['lisait', 'a lu', 'lit', 'lira'], acceptableAnswers: [], explanation: '依题干的进行中视角。', conceptKey: '未完成过去时深化', difficulty: 4 }
  it('keeps the full immutable candidate on the host and removes labels/duplicated prompts from the transmitted snapshot', () => {
    const prepared = prepareExercisePedagogyAudit([question], unit), before = structuredClone(prepared)
    const modelInput = prepareExerciseAuditModelInput(prepared.candidates, [{ id: 'bounded', candidateHash: 'hash', requiredDifficulty: 4, requiredType: 'multiple-choice', code: 'EVIDENCE_MISSING', reason: '请重查引用。' }])
    expect(prepared).toEqual(before)
    const candidate = modelInput.candidates[0]
    expect(candidate.candidateHash).toBe(prepared.candidates[0].candidateHash)
    expect(candidate.question.prompt).toBe(prompt)
    expect(candidate.question.answer).toBe(question.answer)
    expect(JSON.stringify(modelInput)).not.toMatch(/difficulty|requiredDifficulty|conceptKey|"slot"/u)
    expect(candidate.candidateSurfaces.every((surface) => !Object.hasOwn(surface, 'prompt'))).toBe(true)
    candidate.question.prompt = 'modified request'
    expect(prepared.candidates[0].question.prompt).toBe(prompt)
  })
  it.each([prompt, `${'x'.repeat(99)}📚 suite`, 'mot '.repeat(90), 'x'.repeat(305)])('supplies exact bounded spans without truncation or broken surrogate pairs %#', (value) => {
    const prepared = prepareExercisePedagogyAudit([{ ...question, prompt: `${value.replace('___', 'lisait')} ___` }], unit)
    const candidate = prepareExerciseAuditModelInput(prepared.candidates).candidates[0]
    const spans = candidate.evidence.prompt
    expect(spans.map((entry) => entry.quote).join('')).toBe(candidate.question.prompt)
    expect(spans.every((entry) => entry.quote.length <= 100 && entry.quote.isWellFormed()
      && candidate.question.prompt.slice(entry.start, entry.end) === entry.quote)).toBe(true)
  })
  it('validates copyable evidence from a long prompt while still rejecting a copied whole prompt', () => {
    const prepared = prepareExercisePedagogyAudit([question], unit)
    const candidate = prepareExerciseAuditModelInput(prepared.candidates).candidates[0]
    const audit = { questionId: candidate.questionId, candidateHash: candidate.candidateHash, verdict: 'pass',
      perspective: { status: 'explicit', cueSpans: [candidate.evidence.prompt[0]], counterReading: null },
      alternatives: candidate.candidateSurfaces.map((surface, index) => ({ candidateIndex: index, status: index === 0 ? 'supported' : 'contradicted', cueIndexes: [0], reason: '合成协议样本。' })),
      demand: { assessedBand: 4, scopeFit: 'supported', operations: [{ kind: 'aspect-relation', promptSpan: candidate.evidence.prompt[0], answerSpan: candidate.evidence.answer[0] }] },
      explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [] }
    const response = { schemaVersion: 1, audits: [audit] }
    expect(validateExercisePedagogyAudit(prepared, response).ok).toBe(true)
    audit.perspective.cueSpans = [{ start: 0, end: prompt.length, quote: prompt }]
    expect(validateExercisePedagogyAudit(prepared, response).protocolErrors.map((item) => item.code)).toContain('PROMPT_EVIDENCE_MISMATCH')
  })
})
