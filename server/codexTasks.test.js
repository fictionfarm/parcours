import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { requestCodexJson } from './codexTasks.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// These cases are about the Codex transport: the learner chose Codex (new archives default to DeepSeek).
let learnFolder
beforeEach(() => {
  learnFolder = mkdtempSync(join(tmpdir(), 'parcours-codex-choice-'))
  writeFileSync(join(learnFolder, 'settings.json'), JSON.stringify({ generationService: 'codex' }))
  vi.stubEnv('PARCOURS_LEARN_DIR', learnFolder)
})
afterEach(() => { vi.unstubAllEnvs(); rmSync(learnFolder, { recursive: true, force: true }) })

vi.mock('./codex.mjs', () => ({ createCodexConnection: vi.fn() }))
const complete = vi.fn()
beforeEach(() => {
  vi.mocked(createCodexConnection).mockResolvedValue({ model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', complete })
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Codex path must not contact DeepSeek HTTP') }))
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })
const completion = (data) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] })

test.each(['correct', 'incorrect', 'uncertain'])('uses the raw judgement schema before deriving a %s answer verdict', async verdict => {
  complete.mockImplementation(async (_body, _signal, schema) => {
    // Codex structured output can only emit these requested fields. A schema
    // containing the final client verdict cannot satisfy the host's checks.
    expect(schema.required).toEqual(['questionCheck', 'taskCheck', 'frenchCheck', 'explanation', 'correction'])
    expect(schema.additionalProperties).toBe(false)
    expect(schema.properties.questionCheck.enum).toEqual(['usable', 'uncertain'])
    expect(schema.properties.taskCheck.enum).toEqual(['satisfied', 'violated', 'uncertain'])
    expect(schema.properties.frenchCheck.enum).toEqual(['correct', 'incorrect', 'uncertain'])
    return completion({ questionCheck: verdict === 'uncertain' ? 'uncertain' : 'usable', taskCheck: 'satisfied',
      frenchCheck: verdict === 'incorrect' ? 'incorrect' : 'correct', explanation: '根据可见题干独立核对。', correction: verdict === 'incorrect' ? 'Il ne parle pas.' : null })
  })
  const result = await requestCodexJson('exercise-answer', { questionId: 'q-review', type: 'rewrite', prompt: '改为否定：Il parle.',
    answer: 'Il ne parle pas.', acceptableAnswers: [], userAnswer: 'Il ne parle jamais.' }, 'high')
  expect(result).toMatchObject({ model: 'gpt-6-astra', data: { verdict } })
  expect(result.data.explanation).not.toContain('DeepSeek')
  expect(createCodexConnection).toHaveBeenCalledExactlyOnceWith('high', undefined)
  expect(complete).toHaveBeenCalledTimes(verdict === 'incorrect' ? 2 : 1)
  expect(fetch).not.toHaveBeenCalled()
})

test.each(['correct', 'uncertain', 'different-error'])('keeps a disputed negative answer ungraded when the blind check is %s', async outcome => {
  const first = { questionCheck: 'usable', taskCheck: 'violated', frenchCheck: 'correct', explanation: '初次核对认为不符合任务。', correction: 'REFERENCE_ONLY' }
  const second = { questionCheck: 'usable', taskCheck: outcome === 'uncertain' ? 'uncertain' : 'satisfied',
    frenchCheck: outcome === 'different-error' ? 'incorrect' : 'correct', explanation: '独立核对得到不同结论。', correction: outcome === 'different-error' ? 'Une correction.' : null }
  complete.mockResolvedValueOnce(completion(first)).mockResolvedValueOnce(completion(second))
  const signal = new AbortController().signal
  const result = await requestCodexJson('exercise-answer', { questionId: 'q-disputed', type: 'rewrite', answerUnit: 'sentence',
    prompt: '改为否定句：Il parle.', answer: 'REFERENCE_ONLY', acceptableAnswers: ['ALTERNATIVE_ONLY'], userAnswer: 'Il ne parle jamais.' }, 'high', { signal })
  expect(result.data).toEqual({ verdict: 'uncertain', explanation: '两次独立核对存在分歧，答案已保留，本题暂不记分。', correction: null })
  expect(complete).toHaveBeenCalledTimes(2)
  const [body, sentSignal, schema] = complete.mock.calls[1]
  expect(body.model).toBe('gpt-6-astra')
  expect(sentSignal).toBe(signal)
  expect(schema.required).toContain('questionCheck')
  expect(body.messages[0].content).toContain('独立盲核')
  expect(body.messages[1].content).not.toMatch(/REFERENCE_ONLY|ALTERNATIVE_ONLY|初次核对|correction|acceptableAnswers/u)
  expect(JSON.parse(body.messages[1].content.split('\n')[1])).toEqual({ questionId: 'q-disputed', type: 'rewrite', answerUnit: 'sentence', prompt: '改为否定句：Il parle.', userAnswer: 'Il ne parle jamais.' })
  expect(createCodexConnection).toHaveBeenCalledExactlyOnceWith('high', signal)
  expect(fetch).not.toHaveBeenCalled()
})

test('does not return a negative grade when independent confirmation fails', async () => {
  complete.mockResolvedValueOnce(completion({ questionCheck: 'usable', taskCheck: 'violated', frenchCheck: 'correct', explanation: '需要独立确认。', correction: 'Il ne parle pas.' }))
    .mockRejectedValue(new Error('Independent check unavailable'))
  await expect(requestCodexJson('exercise-answer', { questionId: 'q-disputed', type: 'rewrite', prompt: '改为否定：Il parle.',
    answer: 'Il ne parle pas.', acceptableAnswers: [], userAnswer: 'Il ne parle jamais.' }, 'high')).rejects.toThrow('Independent check unavailable')
  expect(complete).toHaveBeenCalledTimes(2)
})
const input = { title: '叙事时态', level: 'B1', kind: 'grammar', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit', targetQuestionCount: 3 } }
// Transport fixtures only; mocked audits do not certify French teaching quality.
const questions = [
  { id: 'q1', type: 'multiple-choice', prompt: 'Choisissez à l’imparfait : devant la gare, Luc ___ le journal.', options: ['lisait', 'a lu', 'lira', 'lit'], answer: 'lisait', difficulty: 3 },
  { id: 'q2', type: 'fill-blank', prompt: 'Complétez au passé composé : elles ___ chez leur amie. (arriver)', options: [], answer: 'sont arrivées', difficulty: 3 },
  { id: 'q3', type: 'rewrite', prompt: 'Réécrivez au passé composé : « Paul prend le train. »', options: [], answer: 'Paul a pris le train.', difficulty: 4 },
].map((q) => ({ ...q, acceptableAnswers: [], explanation: '合成接口验证样例。', conceptKey: '叙事视角' }))

test('uses only the Codex transport for generation, targeted repair and final audit', async () => {
  complete.mockImplementation(async (body) => {
    const system = body.messages[0].content, raw = body.messages[1].content
    const data = JSON.parse(raw.slice(raw.indexOf('{')))
    if (system.includes('你只负责替换')) return completion({ questions: data.rejectedQuestions.map((repair) => ({ ...questions[2], id: repair.id })) })
    if (system.includes('candidateSurfaces')) {
      const span = (text) => ({ start: 0, end: 1, quote: text.slice(0, 1) })
      return completion({ schemaVersion: 1, audits: data.candidates.map((candidate) => ({
        questionId: candidate.questionId, candidateHash: candidate.candidateHash, verdict: 'pass',
        perspective: { status: 'explicit', cueSpans: [span(candidate.question.prompt)], counterReading: null },
        alternatives: candidate.candidateSurfaces.map((surface) => ({ candidateIndex: surface.candidateIndex, status: candidate.question.type !== 'multiple-choice' || surface.answer === candidate.question.answer ? 'supported' : 'contradicted', cueIndexes: [0], reason: '接口测试' })),
        demand: { assessedBand: candidate.question.type === 'rewrite' ? 4 : 3, scopeFit: 'supported', operations: [{ kind: 'aspect-relation', promptSpan: span(candidate.question.prompt), answerSpan: span(candidate.question.answer) }] },
        explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [],
      })) })
    }
    return completion({ title: '测试', instructions: '仅用于接口验证', questions: questions.slice(0, 2) })
  })
  const draft = await requestCodexJson('exercise', input, 'high')
  expect(draft.pedagogyReviewRequired).toBe(true)
  const final = await requestCodexJson('exercise-pedagogy', { unit: input, exercise: draft.data, localReplacementIds: [] }, 'high')
  expect(final.data.pedagogyReview.model).toBe('gpt-6-astra')
  expect(final.data.questions).toHaveLength(3)
  expect(complete.mock.calls.every(([body, , schema]) => body.model === 'gpt-6-astra' && schema?.type === 'object' && schema?.additionalProperties === false)).toBe(true)
  expect(complete.mock.calls.some(([body]) => body.messages[0].content.includes('你只负责替换'))).toBe(true)
  expect(createCodexConnection.mock.calls.map(([effort]) => effort)).toEqual(['high', 'high'])
  expect(fetch).not.toHaveBeenCalled()
})

test('stops when Codex is unavailable instead of trying a legacy provider', async () => {
  vi.mocked(createCodexConnection).mockRejectedValue(new Error('Codex 未登录'))
  await expect(requestCodexJson('writing', { body: 'Texte.' }, 'low')).rejects.toThrow('Codex 未登录')
  expect(complete).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

test.each(['AbortError', 'TimeoutError', 'Error'])('preserves the caller %s reason by identity without rewriting its message', async (name) => {
  const controller = new AbortController()
  const reason = name === 'Error' ? new Error('DeepSeek caller reason') : new DOMException('DeepSeek caller reason', name)
  controller.abort(reason)
  await expect(requestCodexJson('exercise', input, 'high', { signal: controller.signal })).rejects.toBe(reason)
  expect(reason.message).toBe('DeepSeek caller reason')
  expect(complete).not.toHaveBeenCalled()
})

test.each(['writable', 'frozen', 'accessor'])('translates legacy provider wording only for a %s safe Error message', async (kind) => {
  const error = new Error('DeepSeek synthetic failure')
  if (kind === 'frozen') Object.freeze(error)
  if (kind === 'accessor') Object.defineProperty(error, 'message', { get: () => 'DeepSeek synthetic failure' })
  complete.mockRejectedValue(error)
  await expect(requestCodexJson('reading', { selection: 'Bonjour.' }, 'high')).rejects.toBe(error)
  expect(error.message).toBe(kind === 'writable' ? 'Codex synthetic failure' : 'DeepSeek synthetic failure')
})

test('requests an explicit writing error versus optional-expression classification with the selected Codex effort', async () => {
  const data = { summary: '请先修正主谓一致，措辞优化可以保留原句。', strengths: ['意思清楚。'], priorities: ['优先修正语言错误。'],
    corrections: [
      { original: 'pourraient', suggestion: 'pourrait', reason: '单数主语须使用单数谓语。', kind: 'language-error' },
      { original: 'très utile', suggestion: 'utile', reason: '可选的表达建议，原表达正确；可以减弱强调程度。', kind: 'expression-suggestion' },
    ], nextStep: '逐项核对后决定是否采用。' }
  complete.mockResolvedValue(completion(data))
  const result = await requestCodexJson('writing', { body: 'Une infirmière pourraient proposer quelque chose de très utile.' }, 'high')
  expect(result.data.corrections).toEqual(data.corrections)
  expect(createCodexConnection).toHaveBeenCalledWith('high', undefined)
  expect(complete).toHaveBeenCalledOnce()
  const [body, , schema] = complete.mock.calls[0]
  expect(body.model).toBe('gpt-6-astra')
  expect(schema.properties.corrections.items.required).toContain('kind')
  expect(schema.properties.corrections.items.properties.kind.enum).toEqual(['language-error', 'expression-suggestion'])
  expect(body.messages[0].content).toContain('原表达正确时可选')
  expect(body.messages[0].content).toContain('不确定原表达是否错误时不得标为 language-error')
})
