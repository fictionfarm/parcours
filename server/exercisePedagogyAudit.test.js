import { createHash } from 'node:crypto'
import recordedAmbiguity from '../tests/fixtures/codexAmbiguousNarrative.json'
import { describe, expect, it } from 'vitest'
import { acceptedAnswerSurfaces } from './exerciseAnswerSurface.mjs'
import { extractExerciseRewriteSource } from './exerciseRewriteSource.mjs'
import { isExercisePedagogyAuditApplicable, prepareExercisePedagogyAudit, validateExercisePedagogyAudit, EXERCISE_PEDAGOGY_AUDIT_PROMPT } from './exercisePedagogyAudit.mjs'

const unit = { level: 'B1', kind: 'grammar', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }
// Actual rejected run examples, not private textbook content.
const q1 = { id: '1', type: 'multiple-choice', prompt: "Choisissez entre le passé composé et l'imparfait pour compléter la phrase : Quand je suis rentré, ma mère ___ dans la cuisine.", options: ['cuisinait', 'a cuisiné', 'cuisine', 'avait cuisiné'], answer: 'cuisinait', acceptableAnswers: ['cuisinait'], explanation: '这里描述“我回来时”正在进行的背景动作，用未完成过去时。', conceptKey: '未完成过去时深化', difficulty: 4 }
const q18 = { id: '18', type: 'rewrite', prompt: "Réécrivez la phrase en mettant le verbe à l'imparfait : « Je lisais un livre. »", options: [], answer: 'Je lisais un livre.', acceptableAnswers: ['Je lisais un livre.'], explanation: '原句已是未完成过去时，保持原样。', conceptKey: '未完成过去时深化', difficulty: 3 }
const q22 = { id: '22', type: 'rewrite', prompt: 'Réécrivez avec une action en arrière-plan : « Je lisais quand le téléphone a sonné. »', options: [], answer: 'Je lisais quand le téléphone a sonné.', acceptableAnswers: ['Je lisais quand le téléphone a sonné.'], explanation: '原句已符合要求，保持原样。', conceptKey: '叙事视角', difficulty: 4 }
const cue = 'Présentez la préparation du repas comme une action déjà en cours au moment de mon retour.'
const explicit = { ...q1, id: 'clear', prompt: `${cue} ${q1.prompt}`, difficulty: 3, explanation: '可见要求明确为返回时已进行的背景活动。' }
const span = (target, quote) => { const start = target.indexOf(quote); if (start < 0) throw new Error(`Fixture quote absent: ${quote}`); return { start, end: start + quote.length, quote } }
const prepare = (questions = [explicit], slots) => prepareExercisePedagogyAudit(questions, unit, slots)
function audited(candidate, cueText = cue) {
  const q = candidate.question
  return { questionId: q.id, candidateHash: candidate.candidateHash, verdict: 'pass', perspective: { status: 'explicit', cueSpans: [span(q.prompt, cueText)], counterReading: null },
    alternatives: candidate.candidateSurfaces.map((surface) => ({ candidateIndex: surface.candidateIndex, status: q.type === 'multiple-choice' && surface.answer !== q.answer ? 'contradicted' : 'supported', cueIndexes: [0], reason: surface.answer === q.answer ? '符合可见背景要求。' : '不符合可见任务要求。' })),
    demand: { assessedBand: candidate.slot.requiredDifficulty, scopeFit: 'supported', operations: [{ kind: 'aspect-relation', promptSpan: span(q.prompt, cueText), answerSpan: span(q.answer, q.answer) }] },
    explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [] }
}
const response = (prepared, cueText) => ({ schemaVersion: 1, audits: prepared.candidates.map((candidate) => audited(candidate, cueText)) })
const run = (prepared, audit) => validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: [audit] })

describe('fixed candidate pedagogy protocol', () => {
  it('repairs the recorded definite ambiguity without requiring every remaining distractor to be classified first', () => {
    const prepared = prepareExercisePedagogyAudit([recordedAmbiguity.question], recordedAmbiguity.unit)
    const result = run(prepared, recordedAmbiguity.audit)
    expect(result.protocolErrors).toEqual([])
    expect(result.uncertain).toEqual([])
    expect(result.accepted).toEqual([])
    expect(result.repairs.map((finding) => finding.code)).toEqual(expect.arrayContaining(['MULTIPLE_VALID_ANSWERS', 'EXPLANATION_ADDS_CONTEXT']))
    expect(result.repairs.some((finding) => finding.reason.includes('PC可整体回顾当时每晚的重复活动'))).toBe(true)
    expect(result.repairs.some((finding) => finding.reason.includes('题干只要求回忆习惯'))).toBe(true)
  })
  it.each(['quote', 'hash', 'missing-alternative'])('does not repair a definite-looking defect with corrupted %s evidence', (fault) => {
    const prepared = prepareExercisePedagogyAudit([recordedAmbiguity.question], recordedAmbiguity.unit)
    const review = structuredClone(recordedAmbiguity.audit)
    if (fault === 'quote') review.perspective.cueSpans[0].quote = '并未出现在题干中'
    if (fault === 'hash') review.candidateHash = 'f'.repeat(64)
    if (fault === 'missing-alternative') review.alternatives.pop()
    const result = run(prepared, review)
    expect(result.repairs).toEqual([])
    expect(result.accepted).toEqual([])
    expect(result.protocolErrors.length).toBeGreaterThan(0)
  })
  it('does not turn a bare revise code plus an uncertain option into a concrete diagnosis', () => {
    const prepared = prepare(), review = audited(prepared.candidates[0])
    review.verdict = 'revise'
    review.alternatives[1].status = 'uncertain'
    review.issueCodes = ['PERSPECTIVE_MISSING']
    const result = run(prepared, review)
    expect(result.repairs).toEqual([])
    expect(result.accepted).toEqual([])
    expect(result.uncertain.length).toBeGreaterThan(0)
  })
  it.each([
    { ...unit, kind: 'reading' }, { ...unit, level: 'A2' }, { ...unit, level: undefined }, { ...unit, concepts: ['复合过去时深化', '未完成过去时深化'] }, { ...unit, learnerContext: { scope: 'level' } }, { ...unit, learnerContext: {} },
    { ...unit, concepts: ['未完成过去时深化'] }, { ...unit, concepts: [...unit.concepts, '愈过去时'] },
    { ...unit, concepts: ['名词阴阳性', 'être'] },
  ])('does not apply the PC/IMP rubric to unrelated or unspecified units %#', (payload) => {
    expect(isExercisePedagogyAuditApplicable(payload)).toBe(false)
    const prepared = prepareExercisePedagogyAudit([explicit], payload)
    expect(validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: [] })).toEqual({ applicable: false, ok: false, accepted: [], protocolErrors: [], repairs: [], uncertain: [] })
  })
  it('binds authentic immutable question/slot/unit content and builds all four option surfaces with the shared helper', () => {
    const original = structuredClone(explicit), prepared = prepare([original]), candidate = prepared.candidates[0]
    const digest = createHash('sha256').update(JSON.stringify({ schemaVersion: 1, unit: candidate.unit, slot: candidate.slot, question: candidate.question })).digest('hex')
    expect(candidate.candidateHash).toBe(digest)
    expect(candidate.candidateSurfaces).toHaveLength(4)
    candidate.candidateSurfaces.forEach((surface, i) => {
      expect(surface).toMatchObject(acceptedAnswerSurfaces({ ...explicit, answer: explicit.options[i], acceptableAnswers: [] })[0])
      expect(surface.text).toContain(`ma mère ${explicit.options[i]} dans la cuisine`)
    })
    original.prompt = 'Modified after snapshot'
    expect(candidate.question.prompt).toBe(explicit.prompt)
    expect(() => { candidate.question.prompt = 'forged' }).toThrow()
    expect(() => candidate.candidateSurfaces.push({})).toThrow()
  })
  it('accepts an explicit-viewpoint positive mock without changing questions or inferring CEFR from operation count', () => {
    const prepared = prepare(), raw = response(prepared), before = JSON.stringify(prepared)
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.ok).toBe(true); expect(result.accepted).toHaveLength(1); expect(result.repairs).toEqual([])
    expect(JSON.stringify(prepared)).toBe(before)
    expect(result.accepted[0].demand.assessedBand).toBe(3)
    expect(result.accepted[0].demand.operations).toHaveLength(1)
    expect(EXERCISE_PEDAGOGY_AUDIT_PROMPT).toContain('不把字数、重复操作数或术语个数当CEFR证明')
  })
  it('rejects the real Q1 when the audit recognizes its other legitimate narrative reading', () => {
    const prepared = prepare([q1]), audit = audited(prepared.candidates[0], 'Choisissez entre le passé composé')
    audit.perspective.status = 'ambiguous'
    audit.perspective.counterReading = { answer: 'a cuisiné', compatibleWithVisibleTask: true, reason: '可将做饭作为返回后发生的完整事件叙述。' }
    audit.alternatives[1].status = 'supported'
    expect(run(prepared, audit).ok).toBe(false)
    expect(run(prepared, audit).repairs).toEqual(expect.arrayContaining([expect.objectContaining({ id: '1', requiredType: 'multiple-choice', requiredDifficulty: 4 })]))
    expect(run(prepared, audit).repairs.map((item) => item.code)).toContain('MULTIPLE_VALID_ANSWERS')
  })

  it('treats a claimed MC form production as invalid audit evidence, not a content rewrite request', () => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    audit.demand.operations[0].kind = 'verb-form-production'
    const result = run(prepared, audit)
    expect(result.accepted).toEqual([])
    expect(result.repairs).toEqual([])
    expect(result.protocolErrors).toMatchObject([{ code: 'DEMAND_EVIDENCE_INVALID', candidateHash: prepared.candidates[0].candidateHash }])
  })
  it.each([q18, q22])('does not send observed no-op Q$id as an auditable transformation even if Pro says pass', (question) => {
    const prepared = prepare([question])
    expect(prepared.candidates).toEqual([])
    expect(prepared.repairs).toMatchObject([{ id: question.id, requiredType: 'rewrite', requiredDifficulty: question.difficulty, code: 'NO_TRANSFORMATION' }])
    expect(validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: [] }).ok).toBe(false)
  })
  it.each(['wrong-quote', 'wrong-prompt-offset', 'answer-quote', 'answer-offset', 'explanation-cue'])('rejects non-exact %s evidence', (kind) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    if (kind === 'wrong-quote') audit.perspective.cueSpans[0].quote = 'An invented situation.'
    if (kind === 'wrong-prompt-offset') audit.perspective.cueSpans[0].start++
    if (kind === 'answer-quote') audit.demand.operations[0].answerSpan.quote = 'a cuisiné'
    if (kind === 'answer-offset') audit.demand.operations[0].answerSpan.end++
    if (kind === 'explanation-cue') audit.perspective.cueSpans[0] = span(explicit.explanation, explicit.explanation)
    expect(run(prepared, audit).ok).toBe(false)
  })
  it.each(['none-supported', 'second-supported', 'wrong-key', 'missing-index', 'duplicate-index', 'out-of-range', 'unknown', 'cue-index'])('rejects %s option review', (kind) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    if (kind === 'none-supported') audit.alternatives.forEach((item) => { item.status = 'contradicted' })
    if (kind === 'second-supported') audit.alternatives[1].status = 'supported'
    if (kind === 'wrong-key') { audit.alternatives[0].status = 'contradicted'; audit.alternatives[1].status = 'supported' }
    if (kind === 'missing-index') audit.alternatives.pop()
    if (kind === 'duplicate-index') audit.alternatives[1].candidateIndex = 0
    if (kind === 'out-of-range') audit.alternatives[1].candidateIndex = 4
    if (kind === 'unknown') audit.alternatives[1].status = 'uncertain'
    if (kind === 'cue-index') audit.alternatives[1].cueIndexes = [9]
    expect(run(prepared, audit).ok).toBe(false)
    if (['none-supported', 'second-supported', 'wrong-key'].includes(kind)) {
      // A valid review may report these outcomes. Repair the question, rather
      // than retrying the model until it agrees with the supplied answer key.
      expect(run(prepared, audit).protocolErrors).toEqual([])
      expect(run(prepared, audit).repairs.map((item) => item.code)).toContain(kind === 'second-supported' ? 'MULTIPLE_VALID_ANSWERS' : 'REFERENCE_ANSWER_INVALID')
    }
  })
  it.each(['old-hash', 'repaired-prompt', 'repaired-answer', 'repaired-explanation', 'new-slot'])('rejects stale audits after %s', (kind) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    let next = prepared
    if (kind === 'old-hash') audit.candidateHash = '0'.repeat(64)
    if (kind === 'repaired-prompt') next = prepare([{ ...explicit, prompt: `${explicit.prompt} Conservez le sujet.` }])
    if (kind === 'repaired-answer') next = prepare([{ ...explicit, answer: 'a cuisiné', acceptableAnswers: ['a cuisiné'] }])
    if (kind === 'repaired-explanation') next = prepare([{ ...explicit, explanation: '修改后的解析也须重新审。' }])
    if (kind === 'new-slot') next = prepare([{ ...explicit, difficulty: 4 }], [{ id: explicit.id, requiredType: explicit.type, requiredDifficulty: 4 }])
    expect(run(next, audit).ok).toBe(false)
    expect(run(next, audit).protocolErrors[0].code).toBe('CANDIDATE_HASH_MISMATCH'); expect(run(next, audit).repairs).toEqual([])
  })
  it.each(['low-band', 'high-band', 'null-band', 'uncertain', 'issues', 'scope', 'no-operations', 'duplicate-operation', 'unsupported-explanation', 'hidden-condition'])('does not accept pass with %s', (kind) => {
    const prepared = prepare([{ ...explicit, difficulty: 4 }]), audit = audited(prepared.candidates[0])
    if (kind === 'low-band') audit.demand.assessedBand = 2
    if (kind === 'high-band') audit.demand.assessedBand = 5
    if (kind === 'null-band') audit.demand.assessedBand = null
    if (kind === 'uncertain') audit.verdict = 'uncertain'
    if (kind === 'issues') audit.issueCodes = ['DEMAND_BELOW_SLOT']
    if (kind === 'scope') audit.demand.scopeFit = 'uncertain'
    if (kind === 'no-operations') audit.demand.operations = []
    if (kind === 'duplicate-operation') audit.demand.operations.push(structuredClone(audit.demand.operations[0]))
    if (kind === 'unsupported-explanation') audit.explanationSupport.status = 'contradicted'
    if (kind === 'hidden-condition') audit.explanationSupport.unsupportedClaim = '解释添加了不可见条件。'
    const result = run(prepared, audit)
    expect(result.ok).toBe(false); expect([...result.protocolErrors, ...result.repairs, ...result.uncertain][0].requiredDifficulty).toBe(4)
  })
  it.each(['missing-id', 'duplicate-id', 'unknown-id', 'replace-questions', 'extra-question-field'])('rejects %s rather than accepting a partial/changed batch', (kind) => {
    const prepared = prepare(), raw = response(prepared)
    if (kind === 'missing-id') raw.audits = []
    if (kind === 'duplicate-id') raw.audits.push(structuredClone(raw.audits[0]))
    if (kind === 'unknown-id') raw.audits[0].questionId = 'another'
    if (kind === 'replace-questions') raw.questions = [explicit]
    if (kind === 'extra-question-field') raw.audits[0].prompt = 'Rewritten by reviewer'
    expect(validateExercisePedagogyAudit(prepared, raw).ok).toBe(false)
  })
  it('returns only failed slots for repair while preserving accepted fixed candidates', () => {
    const prepared = prepare([explicit, { ...explicit, id: 'second' }]), raw = response(prepared)
    raw.audits[1].demand.assessedBand = 2
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.accepted.map((item) => item.questionId)).toEqual(['clear'])
    expect(result.repairs).toMatchObject([{ index: 1, id: 'second', requiredType: 'multiple-choice', requiredDifficulty: 3 }])
  })
  it('will not lower the original difficulty slot merely because a candidate changed its label', () => {
    const prepared = prepare([explicit], [{ id: explicit.id, requiredType: 'multiple-choice', requiredDifficulty: 4 }])
    expect(prepared.repairs).toMatchObject([{ code: 'SLOT_MISMATCH', requiredDifficulty: 4 }]); expect(prepared.candidates).toEqual([])
  })
  it.each(['too-long-reason', 'too-many-cues', 'too-many-operations'])('bounds compact review output: %s', (kind) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    if (kind === 'too-long-reason') audit.alternatives[0].reason = 'x'.repeat(121)
    if (kind === 'too-many-cues') audit.perspective.cueSpans = Array(5).fill(audit.perspective.cueSpans[0])
    if (kind === 'too-many-operations') audit.demand.operations = Array(5).fill(audit.demand.operations[0])
    expect(run(prepared, audit).ok).toBe(false)
  })
})

describe('reliable answer surfaces and shared rewrite boundaries', () => {
  const fill = { ...explicit, id: 'fill', type: 'fill-blank', options: [], acceptableAnswers: ['cuisinait'] }
  it('uses the shared fill surface and verifies all accepted variants without inventing a complete answer', () => {
    const prepared = prepare([fill]), raw = response(prepared)
    expect(prepared.candidates[0].answerUnit).toBe('fragment')
    expect(prepared.candidates[0].candidateSurfaces[0].text).toContain('ma mère cuisinait dans la cuisine')
    expect(validateExercisePedagogyAudit(prepared, raw).ok).toBe(true)
  })
  it.each(['no-blank', 'two-blanks', 'no-source', 'multiple-colons', 'whole-sentence-fill'])('returns a repair for unreliable %s instead of an audit pass', (kind) => {
    const question = kind.includes('source') || kind === 'multiple-colons' ? { ...q18, answer: 'Je lis un livre.', acceptableAnswers: [] } : { ...fill }
    if (kind === 'no-blank') question.prompt = 'Conjuguez le verbe dans une situation passée.'
    if (kind === 'two-blanks') question.prompt += ' Elle ___ aussi.'
    if (kind === 'no-source') question.prompt = 'Réécrivez une phrase au passé en gardant les mots.'
    if (kind === 'multiple-colons') question.prompt = 'Réécrivez au passé : exemple : Je lis un livre.'
    if (kind === 'whole-sentence-fill') question.answerUnit = 'sentence'
    expect(prepare([question]).repairs).toMatchObject([{ code: 'SOURCE_UNRELIABLE' }])
  })
  it.each(['Réécrivez au passé : Je lis un livre.', 'Réécrivez au passé : « Je lis un livre. »', '改为过去时：“Je lis un livre.”', 'Rewrite in the past: "Je lis un livre."'])('preserves the existing shared source boundary: %s', (prompt) => {
    expect(extractExerciseRewriteSource(prompt)?.source.trim()).toBe('Je lis un livre.')
    const question = { ...q18, prompt, answer: 'Je lisais un livre.', acceptableAnswers: [] }
    expect(prepare([question]).candidates[0].source.source.trim()).toBe('Je lis un livre.')
  })
  it('accepts a real changed two-clause rewrite with an explicit view instead of the observed no-op', () => {
    const instruction = 'Réécrivez au passé : présentez la lecture comme déjà en cours et la sonnerie comme un événement achevé.'
    const question = { ...q18, prompt: `${instruction} Conservez les mots et quand. « Je lis un livre quand le téléphone sonne. »`, answer: 'Je lisais un livre quand le téléphone a sonné.', acceptableAnswers: [] }
    const prepared = prepare([question]), raw = response(prepared, 'présentez la lecture comme déjà en cours')
    expect(prepared.candidates[0].candidateSurfaces[0].text).toBe(question.answer)
    expect(validateExercisePedagogyAudit(prepared, raw).ok).toBe(true)
  })
})


describe('machine-readable retry, content repair and uncertainty routing', () => {
  it.each(['schema', 'hash', 'prompt-offset', 'answer-offset', 'missing-id', 'duplicate-id', 'unknown-id'])('routes %s only to protocolErrors, never content repair even with a revise judgment', (kind) => {
    const prepared = prepare(), raw = response(prepared), audit = raw.audits[0]
    audit.verdict = 'revise'; audit.issueCodes = ['DEMAND_BELOW_SLOT']; audit.demand.assessedBand = 1
    if (kind === 'schema') delete audit.demand
    if (kind === 'hash') audit.candidateHash = '0'.repeat(64)
    if (kind === 'prompt-offset') audit.perspective.cueSpans[0].end++
    if (kind === 'answer-offset') audit.demand.operations[0].answerSpan.start++
    if (kind === 'missing-id') raw.audits = []
    if (kind === 'duplicate-id') raw.audits.push(structuredClone(audit))
    if (kind === 'unknown-id') audit.questionId = 'not-a-current-id'
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.ok).toBe(false); expect(result.repairs).toEqual([]); expect(result.uncertain).toEqual([]); expect(result.accepted).toEqual([])
    expect(result.protocolErrors.length).toBeGreaterThan(0)
    expect(result.protocolErrors[0]).toMatchObject({ index: 0, id: explicit.id, requiredType: 'multiple-choice', requiredDifficulty: 3, candidateHash: prepared.candidates[0].candidateHash })
  })
  it.each([2, 4])('rejects assessedBand %s with a distinct low/high content code while preserving slot 3', (assessedBand) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0]); audit.demand.assessedBand = assessedBand
    const result = run(prepared, audit)
    expect(result.protocolErrors).toEqual([]); expect(result.uncertain).toEqual([]); expect(result.ok).toBe(false)
    expect(result.repairs).toMatchObject([{ code: assessedBand < 3 ? 'DEMAND_BELOW_SLOT' : 'DEMAND_ABOVE_SLOT', requiredDifficulty: 3 }])
    expect(result.repairs[0].reason).toContain(`审核实际判为 d${assessedBand}，原题位要求 d3`)
    expect(result.repairs[0].reason).toContain(audit.demand.operations[0].promptSpan.quote)
    expect(result.repairs[0].reason).toContain(audit.demand.operations[0].answerSpan.quote)
    expect(prepared.candidates[0].question.difficulty).toBe(3)
  })
  it.each(['verdict', 'counter', 'alternative', 'band', 'scope', 'explanation', 'issue'])('routes uncertain %s to finite re-audit rather than rewriting or acceptance', (kind) => {
    const prepared = prepare(), audit = audited(prepared.candidates[0])
    if (kind === 'verdict') audit.verdict = 'uncertain'
    if (kind === 'counter') audit.perspective.counterReading = { answer: 'a cuisiné', compatibleWithVisibleTask: null, reason: '未能确定另一读法。' }
    if (kind === 'alternative') audit.alternatives[1].status = 'uncertain'
    if (kind === 'band') audit.demand.assessedBand = null
    if (kind === 'scope') audit.demand.scopeFit = 'uncertain'
    if (kind === 'explanation') audit.explanationSupport.status = 'uncertain'
    if (kind === 'issue') audit.issueCodes = ['INSUFFICIENT_EVIDENCE']
    // A simultaneous content judgment must not override unresolved review state.
    audit.issueCodes.push('PERSPECTIVE_MISSING')
    const result = run(prepared, audit)
    expect(result.protocolErrors).toEqual([]); expect(result.repairs).toEqual([]); expect(result.accepted).toEqual([]); expect(result.ok).toBe(false)
    expect(result.uncertain.length).toBeGreaterThan(0)
    expect(result.uncertain[0]).toMatchObject({ id: explicit.id, index: 0, requiredType: 'multiple-choice', requiredDifficulty: 3, scope: 'candidate', candidateHash: prepared.candidates[0].candidateHash })
  })
  it.each(['unknown', 'duplicate'])('marks %s identity corruption as whole-batch protocol retry', (kind) => {
    const prepared = prepare([explicit, { ...explicit, id: 'second' }]), raw = response(prepared)
    if (kind === 'unknown') raw.audits[1].questionId = 'foreign'
    else raw.audits.push(structuredClone(raw.audits[0]))
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.accepted).toEqual([]); expect(result.repairs).toEqual([])
    expect(result.protocolErrors).toHaveLength(2)
    expect(result.protocolErrors.every((item) => item.scope === 'batch')).toBe(true)
  })
  it('preserves already identified candidate-structure repairs separately from response protocol failure', () => {
    const prepared = prepare([q18, explicit]), raw = response(prepared); delete raw.audits[0].candidateHash
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.repairs.map((item) => item.id)).toEqual(['18'])
    expect(result.protocolErrors.map((item) => item.id)).toEqual(['clear'])
  })
  it('returns accepted independent current candidates when a different item only has a candidate-level protocol failure', () => {
    const prepared = prepare([explicit, { ...explicit, id: 'second' }]), raw = response(prepared)
    raw.audits[1].demand.operations[0].answerSpan.quote = 'wrong'
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.accepted.map((item) => item.questionId)).toEqual(['clear'])
    expect(result.repairs).toEqual([]); expect(result.protocolErrors).toMatchObject([{ id: 'second', scope: 'candidate', code: 'ANSWER_EVIDENCE_MISMATCH' }])
  })
  it('treats a null counterexample only as no example found, with no deterministic uniqueness claim', () => {
    const prepared = prepare(), raw = response(prepared)
    expect(raw.audits[0].perspective.counterReading).toBeNull()
    const result = validateExercisePedagogyAudit(prepared, raw)
    expect(result.accepted[0].perspective.counterReading).toBeNull()
    expect(result).not.toHaveProperty('uniquenessProven')
    expect(EXERCISE_PEDAGOGY_AUDIT_PROMPT).toContain('null只表示未找到反例，不证明唯一性')
  })
})
