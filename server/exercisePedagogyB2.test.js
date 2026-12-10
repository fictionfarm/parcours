import { describe, expect, it, vi } from 'vitest'
import { B2_PEDAGOGY_AUTHORING_NOTES, B2_PEDAGOGY_DEMAND_RUBRIC, exercisePedagogyRubric } from './exercisePedagogyRubrics.mjs'
import { exercisePedagogyAuditPrompt, prepareExercisePedagogyAudit, validateExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'
import { requestDeepSeekJson, exerciseUnitDifficultyPlan } from './deepseek.mjs'
import { prepareExerciseAuditModelInput } from './exercisePedagogyCitations.mjs'

const unit = { title: '论证组织', level: 'B2', kind: 'grammar', concepts: ['论证组织', '表达同意与反对', '原因与结果深化'], objectives: ['区分原因与结果，并保留论据的限度。'], learnerContext: { scope: 'unit', targetQuestionCount: 3, difficultyPlan: { 4: 2, 5: 1 }, recentPrompts: [], recentFingerprints: [] } }
// Protocol fixtures only: the assigned d4/d5 slots do not certify these items' teaching difficulty.
const exercise = () => ({ title: '协议测试题组', instructions: '按可见任务作答。', questions: [
  { id: 'cause', type: 'multiple-choice', difficulty: 4, conceptKey: '原因与结果深化', prompt: 'Exprimez la conséquence de cette décision : la mairie a doublé le prix du parking ; ___, certains habitants préfèrent prendre le bus.', options: ['par conséquent', 'pourtant', 'en revanche', 'au contraire'], answer: 'par conséquent', acceptableAnswers: [], explanation: '题干明确要求结果关系。' },
  { id: 'limit', type: 'fill-blank', difficulty: 4, conceptKey: '论证组织', prompt: 'Conjuguez pouvoir au conditionnel présent pour garder le caractère hypothétique : cette mesure ___ réduire la pollution.', answer: 'pourrait', acceptableAnswers: [], options: [], explanation: '用条件式保留推测，不能把预测写成事实。' },
  { id: 'agreement', type: 'rewrite', difficulty: 5, conceptKey: '表达同意与反对', prompt: 'Remplacez uniquement « je suis pour » par « je souscris à », avec les ajustements nécessaires : « Je suis pour cette proposition. »', answer: 'Je souscris à cette proposition.', acceptableAnswers: [], options: [], explanation: 'souscrire à 引入赞同的主张，保留原意。' },
] })
const span = (value) => ({ start: 0, end: Math.min(value.length, 40), quote: value.slice(0, 40) })
function audit(candidate) {
  const q = candidate.question
  return { questionId: candidate.questionId, candidateHash: candidate.candidateHash, verdict: 'pass',
    perspective: { status: 'explicit', cueSpans: [span(q.prompt)], counterReading: null },
    alternatives: candidate.candidateSurfaces.map((s) => ({ candidateIndex: s.candidateIndex, status: q.type !== 'multiple-choice' || s.answer === q.answer ? 'supported' : 'contradicted', cueIndexes: [0], reason: '合成协议证据，不代表教学验收。' })),
    demand: { assessedBand: exercise().questions.find((item) => item.id === q.id).difficulty, scopeFit: 'supported', operations: [{ kind: q.type === 'rewrite' ? 'syntactic-transformation' : 'logical-relation', promptSpan: span(q.prompt), answerSpan: span(q.answer) }] },
    explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [] }
}
const response = (value) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] })

describe('B2 final fixed-candidate review', () => {
  it('plans a learning progression before generation and keeps its quota across batch boundaries', () => {
    const full = exerciseUnitDifficultyPlan(unit, 75)
    const merged = {}
    for (const offset of [0, 25, 50]) for (const [band, count] of Object.entries(exerciseUnitDifficultyPlan(unit, 25, offset))) merged[band] = (merged[band] ?? 0) + count
    expect(merged).toEqual(full)
    expect(exerciseUnitDifficultyPlan(unit, 25)).toEqual({ 2: 5, 3: 8, 4: 8, 5: 4 })
    expect(exerciseUnitDifficultyPlan({ ...unit, learnerContext: { scope: 'level' } }, 25)).toEqual({ 4: 13, 5: 12 })
  })

  it('binds the actual authored lesson while sending it once per review batch', () => {
    const lessonContext = { unitId: 'grammar-week-37', explanations: [{ title: '预期与事实', commonMistake: '条件式只表达预期，不能作为已发生事实。' }] }
    const prepared = prepareExercisePedagogyAudit(exercise().questions, { ...unit, lessonContext })
    const input = prepareExerciseAuditModelInput(prepared.candidates)
    expect(input.lessonContext).toEqual(lessonContext)
    expect(input.candidates.every((c) => !Object.hasOwn(c.unit, 'lessonContext'))).toBe(true)
    lessonContext.explanations[0].commonMistake = '变更后的课堂内容'
    const changed = prepareExercisePedagogyAudit(exercise().questions, { ...unit, lessonContext })
    expect(prepared.candidates[0].candidateHash).not.toBe(changed.candidates[0].candidateHash)
    expect(input.lessonContext.explanations[0].commonMistake).toContain('条件式')
  })
  it('selects a B2 rubric without applying PC/IMP scope restrictions', () => {
    expect(exercisePedagogyRubric(unit)).toBe('b2-grammar-v1')
    expect(exercisePedagogyRubric({ ...unit, concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'] })).toBe('b2-grammar-v1')
    for (const input of [{ ...unit, learnerContext: { scope: 'level' } }, { ...unit, concepts: [] }, { ...unit, kind: 'article' }]) expect(exercisePedagogyRubric(input)).toBeUndefined()
    expect(exercisePedagogyAuditPrompt(unit)).toContain('不强制过去时或叙事视角')
    const prepared = prepareExercisePedagogyAudit(exercise().questions, unit)
    expect(prepared.candidates[0].unit).toMatchObject({ rubric: 'b2-grammar-v1', objectives: unit.objectives })
    expect(validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits: prepared.candidates.map(audit) }).ok).toBe(true)
    const changed = prepareExercisePedagogyAudit(exercise().questions, { ...unit, objectives: ['新任务要求'] })
    expect(validateExercisePedagogyAudit(changed, { schemaVersion: 1, audits: prepared.candidates.map(audit) }).protocolErrors[0].code).toBe('CANDIDATE_HASH_MISMATCH')
  })

  it.each(['second-choice', 'hidden-condition', 'low-demand', 'high-demand', 'out-of-scope', 'unlisted-answer'])('rejects B2 content after the reviewer identifies %s', (fault) => {
    const prepared = prepareExercisePedagogyAudit(exercise().questions, unit), audits = prepared.candidates.map(audit)
    if (fault === 'second-choice') audits[0].alternatives[1].status = 'supported'
    if (fault === 'hidden-condition') audits[0].explanationSupport = { status: 'contradicted', unsupportedClaim: '解析把可能性说成已证实的因果。' }
    if (fault === 'low-demand') audits[0].demand.assessedBand = 2
    if (fault === 'high-demand') audits[0].demand.assessedBand = 5
    if (fault === 'out-of-scope') audits[0].demand.scopeFit = 'contradicted'
    if (fault === 'unlisted-answer') audits[1].perspective.counterReading = { answer: 'pourra', compatibleWithVisibleTask: true, reason: '测试一个审核员认定仍符合任务但未列出的变体。' }
    const result = validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits })
    expect(result.ok).toBe(false)
    expect(result.repairs).not.toHaveLength(0)
    if (fault === 'low-demand') expect(result.repairs.some((repair) => repair.code === 'DEMAND_BELOW_SLOT')).toBe(true)
    if (fault === 'high-demand') expect(result.repairs.some((repair) => repair.code === 'DEMAND_ABOVE_SLOT')).toBe(true)
  })

  it('does not rewrite a free-answer question because the reviewer rediscovers an already accepted variant', () => {
    const questions = exercise().questions
    questions[1].acceptableAnswers = ['pourra']
    const prepared = prepareExercisePedagogyAudit(questions, unit), audits = prepared.candidates.map(audit)
    audits[1].perspective.counterReading = { answer: 'pourra', compatibleWithVisibleTask: true, reason: '协议样例。' }
    const result = validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits })
    expect(result.repairs).toEqual([])
    expect(result.protocolErrors[0].code).toBe('COUNTER_READING_ALREADY_ACCEPTED')
  })

  it('uses the learner grading equivalence for punctuation, case, apostrophes and Unicode counterexamples', () => {
    const questions = exercise().questions
    questions[2].answer = 'J’adhère à cette décision.'
    const prepared = prepareExercisePedagogyAudit(questions, unit), audits = prepared.candidates.map(audit)
    audits[2].perspective.counterReading = { answer: "j'adhère à cette décision".normalize('NFD'), compatibleWithVisibleTask: true, reason: '只有判分允许的书写差异。' }
    const checked = validateExercisePedagogyAudit(prepared, { schemaVersion: 1, audits })
    expect(checked.repairs).toEqual([])
    expect(checked.protocolErrors[0].code).toBe('COUNTER_READING_ALREADY_ACCEPTED')
  })

  it('marks B2 generation as a draft and audits every final candidate, including a repaired local replacement', async () => {
    const bodies = [], hashes = [], draft = exercise()
    let rejected = false
    const complete = vi.fn(async (body) => {
      bodies.push(body)
      const system = body.messages[0].content
      if (system.includes('你只审固定候选')) {
        const content = body.messages[1].content, input = JSON.parse(content.slice(content.indexOf('{')))
        hashes.push(input.candidates.map((c) => c.candidateHash))
        const audits = input.candidates.map(audit)
        if (!rejected) { audits[1].explanationSupport = { status: 'contradicted', unsupportedClaim: '测试解析条件问题。' }; rejected = true }
        return response({ schemaVersion: 1, audits })
      }
      if (system.includes('你只负责替换')) return response({ questions: [{ ...draft.questions[1], explanation: '修复后的测试解析；实际部署仍需要真实教学验收。' }] })
      return response(draft)
    })
    const provider = { model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', complete, auditConcurrency: 2 }
    const first = await requestDeepSeekJson('exercise', unit, 'gpt-6-astra', { provider })
    expect(first.pedagogyReviewRequired).toBe(true)
    expect(complete).toHaveBeenCalledTimes(1)
    expect(bodies[0].messages[0].content).toContain('B2 单课使用')
    const final = await requestDeepSeekJson('exercise-pedagogy', { unit, exercise: first.data, localReplacementIds: ['limit'] }, 'gpt-6-astra', { provider })
    expect(hashes).toHaveLength(2)
    expect(hashes[0]).toHaveLength(3)
    expect(hashes[1]).toHaveLength(1)
    expect(hashes[1][0]).not.toBe(hashes[0][1])
    expect(final.data.pedagogyReview.rubric).toBe('b2-grammar-v1')
    expect(final.data.pedagogyReview.items[1]).toMatchObject({ origin: 'repaired', repairCount: 1 })
    expect(final.data.questions[0]).toEqual(first.data.questions[0])
    expect(final.data.questions[2]).toEqual(first.data.questions[2])
    expect(bodies.every((body) => body.model === 'gpt-6-astra')).toBe(true)
    // Verify the real generation, repair and blind-review requests share the
    // same boundaries; mock verdicts do not certify the examples' difficulty.
    const systems = bodies.map((body) => body.messages[0].content)
    for (const system of systems) {
      expect(system).toContain(B2_PEDAGOGY_DEMAND_RUBRIC)
      expect(system).toContain(B2_PEDAGOGY_AUTHORING_NOTES)
    }
    const authoringSystems = systems.filter((system) => !system.includes('你只审固定候选'))
    expect(authoringSystems).toHaveLength(2)
    for (const system of authoringSystems) {
      expect(system).toContain('只有目标不是论证组织或句法变换本身时，才可提供连接词骨架')
      expect(system).toContain('不能强制所有改写保留词序')
      expect(system).not.toContain('须指定保留词序、允许改变的词与连接词骨架')
    }
  })
})
