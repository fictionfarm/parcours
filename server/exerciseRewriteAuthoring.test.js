import { describe, expect, it, vi } from 'vitest'
import { compileExerciseRewriteSource, EXERCISE_REWRITE_AUTHORING_PROTOCOL } from './exerciseRewriteAuthoring.mjs'
import { extractExerciseRewriteSource } from './exerciseRewriteSource.mjs'
import { prepareExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'
import { requestDeepSeekJson, validateExerciseQuestions } from './deepseek.mjs'
import { AI_TASK_SCHEMAS, EXERCISE_REPAIR_SCHEMA } from './aiOutputSchemas.mjs'
import realRound2 from '../tests/fixtures/b2RewriteAuthoringRound2.json'

const unit = { title: '作者协议合成测试', kind: 'grammar', level: 'B2', concepts: ['论证组织'],
  learnerContext: { scope: 'unit', targetQuestionCount: 3, recentPrompts: [], recentFingerprints: [] } }
const authored = () => ({ id: 'q3', type: 'rewrite', difficulty: 3, prompt: '改为过去时，保留其他内容。',
  rewriteSource: 'Je lis un livre.', answer: 'Je lisais un livre.', options: [], acceptableAnswers: [],
  conceptKey: '论证组织', explanation: '合成接口测试，不作为难度验收。' })
const completion = (value) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] })
const inputOf = (body) => JSON.parse(body.messages[1].content.slice(body.messages[1].content.indexOf('{')))
const draft = () => ({ title: '合成接口测试', instructions: '仅验证传输与检查。', questions: [
  { id: 'q1', type: 'multiple-choice', difficulty: 2, prompt: 'Choisissez : la bibliothèque ___ fermée.',
    rewriteSource: null, options: ['est', 'sont', 'sommes', 'êtes'], answer: 'est', acceptableAnswers: [], conceptKey: '论证组织', explanation: '合成测试。' },
  { id: 'q2', type: 'fill-blank', difficulty: 3, prompt: 'Complétez : nous ___ une réunion (organiser, présent).',
    rewriteSource: null, options: [], answer: 'organisons', acceptableAnswers: [], conceptKey: '论证组织', explanation: '合成测试。' },
  authored(),
] })
function validateOne(question) {
  return validateExerciseQuestions([question], { ...unit, learnerContext: { ...unit.learnerContext,
    targetQuestionCount: 1, questionTypePlan: { rewrite: 1 }, difficultyPlan: { [question.difficulty]: 1 } } })[0]
}

describe('explicit rewrite authoring source is compiled before checking', () => {
  it.each([AI_TASK_SCHEMAS.exercise, EXERCISE_REPAIR_SCHEMA])('requires the transport field in both Codex schemas', (schema) => {
    const question = schema.properties.questions.items
    expect(question.required).toContain('rewriteSource')
    expect(question.properties.rewriteSource).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] })
    expect(question.additionalProperties).toBe(false)
  })

  it.each(realRound2)('compiles real rejected round2 $authored.id into a parseable visible source', ({ legacyPrompt, authored: raw }) => {
    expect(extractExerciseRewriteSource(legacyPrompt)).toBeUndefined()
    const question = structuredClone(raw)
    compileExerciseRewriteSource(question)
    expect(question).not.toHaveProperty('rewriteSource')
    expect(question.prompt).toBe(`${raw.prompt}\n\n原文：« ${raw.rewriteSource} »`)
    const prepared = prepareExercisePedagogyAudit([question], unit)
    expect(prepared.repairs).toEqual([])
    expect(prepared.candidates[0].source.source.trim()).toBe(raw.rewriteSource)
    expect(prepared.candidates[0].source.instruction).toContain(raw.prompt)
    // This is eligibility for independent semantic review, never a pass.
    expect(prepared.candidates[0]).not.toHaveProperty('audit')
  })

  it('leaves a saved legacy question, fingerprint and candidate hash exactly unchanged', () => {
    const old = authored()
    delete old.rewriteSource
    old.prompt = 'Réécrivez au passé : « Je lis un livre. »'
    validateOne(old)
    const before = JSON.stringify(old)
    const hash = prepareExercisePedagogyAudit([old], unit).candidates[0].candidateHash
    compileExerciseRewriteSource(old)
    validateOne(old)
    expect(JSON.stringify(old)).toBe(before)
    expect(prepareExercisePedagogyAudit([old], unit).candidates[0].candidateHash).toBe(hash)
  })

  it('fingerprints and binds the compiled visible source, with idempotent subsequent validation', () => {
    const raw = authored(), expected = { ...raw, prompt: `${raw.prompt}\n\n原文：« ${raw.rewriteSource} »` }
    delete expected.rewriteSource
    validateOne(raw); validateOne(expected)
    expect(raw).toEqual(expected)
    const before = prepareExercisePedagogyAudit([raw], unit).candidates[0].candidateHash
    validateOne(raw)
    expect(prepareExercisePedagogyAudit([raw], unit).candidates[0].candidateHash).toBe(before)
    const changed = { ...authored(), rewriteSource: 'Je relis un livre.' }
    validateOne(changed)
    expect(changed.fingerprint).not.toBe(raw.fingerprint)
    expect(prepareExercisePedagogyAudit([changed], unit).candidates[0].candidateHash).not.toBe(before)
  })

  it.each([null, '', '   ', undefined, 12])('refuses an explicitly invalid source without falling back to the old title: %j', (rewriteSource) => {
    const raw = { ...authored(), rewriteSource, prompt: '原句：« Je lis un livre. » 改为过去时。' }
    expect(() => compileExerciseRewriteSource(raw)).toThrow(/rewriteSource/)
    expect(raw).toHaveProperty('rewriteSource', rewriteSource)
  })

  it.each([
    '« Je lis un livre. »', 'Je dis « bonjour ».', 'Je dis “bonjour”.', 'Je dis "bonjour.',
    'Je lis un livre. »', 'Je ___ un livre.', 'Je … un livre.', 'Je [verbe] un livre.',
    'Target: Je lis un livre.', '原句：Je lis un livre.',
  ])('refuses ambiguous quotes, labels and skeletons in the source: %s', (rewriteSource) => {
    const question = { ...authored(), rewriteSource }, before = structuredClone(question)
    expect(() => compileExerciseRewriteSource(question)).toThrow()
    expect(question).toEqual(before)
  })

  it.each([
    '改写：« Je lis un livre. »', '例句：« Tu lis un roman. »，改为过去时。',
    '目标句：“Je lisais un livre.”。按此改写。', '原文：Tu lis un roman. 改为过去时。',
    '请改写。Je lis un livre. 保留主语。', '资料：“有一句话没有结束。改为过去时。',
    '资料：“嵌套“说明””。改为过去时。',
  ])('does not guess between an explicit field and an embedded source/target: %s', (prompt) => {
    expect(() => compileExerciseRewriteSource({ ...authored(), prompt })).toThrow()
  })

  it('reuses no-op checking, including the existing conditional-correction exemption', () => {
    const unchanged = { ...authored(), answer: 'Je lis un livre.' }
    expect(() => compileExerciseRewriteSource(unchanged)).toThrow(/改写没有实际变化/)
    expect(() => compileExerciseRewriteSource({ ...authored(), acceptableAnswers: ['Je lis un livre.'] })).toThrow(/改写没有实际变化/)
    const checking = { ...unchanged, prompt: '检查句子，必要时改写，否则保持原样。' }
    expect(() => compileExerciseRewriteSource(checking)).not.toThrow()
    expect(prepareExercisePedagogyAudit([checking], unit).repairs).toEqual([])
  })

  it('accepts null only for non-rewrite questions and consumes it without changing their text', () => {
    const question = draft().questions[0], prompt = question.prompt
    compileExerciseRewriteSource(question)
    expect(question.prompt).toBe(prompt)
    expect(question).not.toHaveProperty('rewriteSource')
    expect(() => compileExerciseRewriteSource({ ...question, rewriteSource: 'Je lis un livre.' })).toThrow(/非改写题/)
  })

  it('repairs only the malformed source slot, preserving the other questions and shared bounded pipeline', async () => {
    const requests = [], bad = draft()
    bad.questions[2].rewriteSource = null
    const provider = { model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', complete: vi.fn(async (body, signal, schema) => {
      signal?.throwIfAborted()
      requests.push({ body, schema })
      expect(body.messages[0].content).toContain(EXERCISE_REWRITE_AUTHORING_PROTOCOL)
      expect(body.messages[0].content).toContain('"rewriteSource":string|null')
      if (body.messages[0].content.includes('你只负责替换')) {
        const input = inputOf(body)
        expect(input.rejectedQuestions.map((q) => q.id)).toEqual(['q3'])
        expect(input.protectedQuestions.map((q) => q.id)).toEqual(['q1', 'q2'])
        return completion({ questions: [authored()] })
      }
      return completion(bad)
    }) }
    const result = await requestDeepSeekJson('exercise', unit, provider.model, { provider })
    expect(requests).toHaveLength(2)
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    expect(result.data.questions.every((q) => !Object.hasOwn(q, 'rewriteSource'))).toBe(true)
    expect(result.data.questions.slice(0, 2).map((q) => q.prompt)).toEqual(bad.questions.slice(0, 2).map((q) => q.prompt))
    expect(result.data.questions[2].prompt).toBe('改为过去时，保留其他内容。\n\n原文：« Je lis un livre. »')
    expect(result.pedagogyReviewRequired).toBe(true)
    expect(result.data).not.toHaveProperty('pedagogyReview')
  })

  it('keeps an invalid source rejected after the existing three repair rounds', async () => {
    const bad = draft(), repairs = []
    bad.questions[2].rewriteSource = null
    const provider = { model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', complete: vi.fn(async (body) => {
      if (body.messages[0].content.includes('你只负责替换')) {
        repairs.push(inputOf(body))
        return completion({ questions: [bad.questions[2]] })
      }
      return completion(bad)
    }) }
    const result = await requestDeepSeekJson('exercise', unit, provider.model, { provider })
    expect(provider.complete).toHaveBeenCalledTimes(4)
    expect(repairs).toHaveLength(3)
    expect(repairs.every((input) => input.rejectedQuestions.length === 1 && input.rejectedQuestions[0].id === 'q3')).toBe(true)
    expect(result.recovery).toMatchObject({ repairAttempts: 3, localReplacementRequired: 1 })
    expect(result.data.questions[2].qualityStatus).toBe('rejected')
    expect(result.data.questions.slice(0, 2).map((q) => q.qualityStatus)).toEqual(['validated', 'validated'])
    expect(result.data).not.toHaveProperty('pedagogyReview')
  })

  it('still sends the compiled text and hash to the independent audit instead of accepting the source field', async () => {
    const input = draft(), canonical = structuredClone(input)
    validateExerciseQuestions(canonical.questions, unit)
    const expected = prepareExercisePedagogyAudit(canonical.questions, unit)
    const provider = { model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', complete: vi.fn(async (body) => {
      expect(body.messages[0].content).toContain('你只审固定候选')
      const candidates = inputOf(body).candidates
      expect(candidates.map((candidate) => candidate.candidateHash)).toEqual(expected.candidates.map((candidate) => candidate.candidateHash))
      expect(candidates[2].source.source.trim()).toBe('Je lis un livre.')
      expect(candidates[2].question.prompt).toBe(canonical.questions[2].prompt)
      expect(candidates.every((candidate) => !Object.hasOwn(candidate.question, 'rewriteSource'))).toBe(true)
      throw new Error('Synthetic audit deliberately unavailable')
    }) }
    await expect(requestDeepSeekJson('exercise-pedagogy', { unit, exercise: input, localReplacementIds: [] }, provider.model, { provider }))
      .rejects.toThrow('Synthetic audit deliberately unavailable')
    expect(provider.complete).toHaveBeenCalledOnce()
  })
})
