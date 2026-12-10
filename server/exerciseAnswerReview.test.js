import { afterEach, describe, expect, it, vi } from 'vitest'
import { prepareExerciseAnswerReview, validateExerciseAnswerReview } from './exerciseAnswerReview.mjs'
import { requestDeepSeekJson } from './deepseek.mjs'

const input = { questionId: 'q1', type: 'rewrite', prompt: '改为否定句：Il parle français.', answer: 'Il ne parle pas français.', acceptableAnswers: [], userAnswer: 'Il ne parle jamais français.' }
const usable = { questionCheck: 'usable', taskCheck: 'satisfied', frenchCheck: 'correct', explanation: '表达符合题干要求。', correction: null }
const originalKey = process.env.DEEPSEEK_API_KEY
afterEach(() => {
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = originalKey
  vi.unstubAllGlobals()
})

describe('single exercise answer review contract', () => {
  it('sends only the current question and answer, excluding unrelated archive and source fields', () => {
    expect(prepareExerciseAnswerReview({ ...input, sourceText: 'private source', archive: { unrelated: true } })).toEqual(input)
    expect(() => prepareExerciseAnswerReview({ ...input, userAnswer: 'x'.repeat(4_001) })).toThrow(/过长/)
    expect(() => prepareExerciseAnswerReview({ ...input, type: 'multiple-choice' })).toThrow(/填空或改写/)
  })

  it('preserves uncertainty instead of turning missing information into a wrong answer', () => {
    for (const key of ['questionCheck', 'taskCheck', 'frenchCheck']) {
      expect(validateExerciseAnswerReview({ ...usable, [key]: 'uncertain' }).verdict).toBe('uncertain')
    }
    expect(validateExerciseAnswerReview({ ...usable, questionCheck: 'uncertain', frenchCheck: 'incorrect', correction: 'Il ne parle pas français.' }).verdict).toBe('uncertain')
  })

  it('preserves an explicit replacement-fragment unit without converting it to a whole-sentence rewrite', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-only-exercise-answer-key'
    const fragment = { ...input, answerUnit: 'fragment', prompt: '只修正方括号内片段：Hier, je 【suis aller】 au cinéma.', answer: 'suis allé', userAnswer: 'suis allé' }
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-pro' }] }))
      const body = JSON.parse(init.body)
      expect(body.messages[0].content).toContain('若 answerUnit 为 fragment')
      const sent = body.messages[1].content
      expect(JSON.parse(sent.slice(sent.indexOf('{')))).toMatchObject({ answerUnit: 'fragment', answer: 'suis allé', userAnswer: 'suis allé' })
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(usable) } }] }))
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise-answer', fragment, 'deepseek-v4-pro')).resolves.toMatchObject({ data: { verdict: 'correct' } })
    expect(() => prepareExerciseAnswerReview({ ...input, answerUnit: 'guess' })).toThrow(/范围/)
    expect(() => prepareExerciseAnswerReview({ ...input, type: 'fill-blank', answerUnit: 'sentence' })).toThrow(/空格内容/)
  })

  it('requires both task compliance and correct French for a positive judgement', () => {
    expect(validateExerciseAnswerReview(usable).verdict).toBe('correct')
    expect(validateExerciseAnswerReview({ ...usable, taskCheck: 'violated', correction: 'Il ne parle pas français.' }).verdict).toBe('incorrect')
    expect(validateExerciseAnswerReview({ ...usable, frenchCheck: 'incorrect', correction: 'Il ne parle pas français.' }).verdict).toBe('incorrect')
  })

  it('does not publish unverified free-form grammar rationales', () => {
    const result = validateExerciseAnswerReview({ ...usable, frenchCheck: 'incorrect', correction: 'est partie', explanation: '学习者写 a partie，但 partie 没有阴性配合。' })
    expect(result.verdict).toBe('incorrect')
    expect(result.correction).toBe('est partie')
    expect(result.explanation).not.toContain('阴性')
    expect(result.explanation).toBe('经模型核对，这次答案需要修正。')
  })

  it('rejects a whole-sentence correction that would duplicate the fixed fill-blank prefix', () => {
    const fill = { ...input, type: 'fill-blank', prompt: '请用复合过去时：Elle ___ hier. (partir)', answer: 'est partie', userAnswer: 'a partie' }
    const wrong = { ...usable, frenchCheck: 'incorrect', correction: 'Elle est partie hier.' }
    expect(() => validateExerciseAnswerReview(wrong, fill)).toThrow(/整句而非空格/)
    expect(validateExerciseAnswerReview({ ...wrong, correction: 'est partie' }, fill).correction).toBe('est partie')
  })

  it('rejects incomplete or contradictory judgements before they can update learning records', () => {
    expect(() => validateExerciseAnswerReview({ ...usable, frenchCheck: 'incorrect' })).toThrow(/修正/)
    expect(() => validateExerciseAnswerReview({ ...usable, correction: 'Another answer' })).toThrow(/矛盾/)
    expect(() => validateExerciseAnswerReview({ ...usable, explanation: 'Looks right' })).toThrow(/格式/)
    expect(() => validateExerciseAnswerReview({ verdict: 'correct' })).toThrow(/格式/)
  })

  it('uses the requested model and one bounded judgement, without drafting or exercise repair', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-only-exercise-answer-key'
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }))
      const body = JSON.parse(init.body)
      expect(body).toMatchObject({ model: 'deepseek-v4-pro', max_tokens: 1200, temperature: 0, thinking: { type: 'disabled' } })
      expect(body.messages[1].content).not.toContain('private source')
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(usable) } }] }))
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise-answer', { ...input, sourceText: 'private source' }, 'deepseek-v4-pro')).resolves.toMatchObject({ model: 'deepseek-v4-pro', data: { verdict: 'correct' } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('validates the current answer before credential lookup or any external request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise-answer', { ...input, userAnswer: '' }, 'deepseek-v4-pro')).rejects.toThrow(/你的答案/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not silently substitute a different requested answer review model', async () => {
    process.env.DEEPSEEK_API_KEY = 'test-only-exercise-answer-key'
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }] })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise-answer', input, 'deepseek-v4-pro')).rejects.toThrow(/没有改用其他模型/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
