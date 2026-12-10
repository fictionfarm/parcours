import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveDeepSeekModel } from './deepseekModels.mjs'
import { requestDeepSeekJson } from './deepseek.mjs'

const currentModels = ['deepseek-flash', 'deepseek-v4-pro']
const originalKey = process.env.DEEPSEEK_API_KEY
afterEach(() => {
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = originalKey
  vi.unstubAllGlobals()
})

describe('official DeepSeek model compatibility', () => {
  it.each(['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'])('keeps the retired %s name on the documented Flash route', (requested) => {
    expect(resolveDeepSeekModel(currentModels, requested)).toBe('deepseek-flash')
    expect(resolveDeepSeekModel(['deepseek-v4-pro'], requested)).toBeUndefined()
  })
  it('honors an available explicit model and refuses an unavailable choice', () => {
    expect(resolveDeepSeekModel(currentModels, 'deepseek-v4-pro')).toBe('deepseek-v4-pro')
    expect(resolveDeepSeekModel(['deepseek-v4-flash', 'deepseek-v4-pro'], 'deepseek-v4-flash')).toBe('deepseek-v4-flash')
    expect(resolveDeepSeekModel(currentModels, 'unknown-model')).toBeUndefined()
    expect(resolveDeepSeekModel(currentModels, 'deepseek-reasoner')).toBeUndefined()
    expect(resolveDeepSeekModel([], 'deepseek-flash')).toBeUndefined()
  })
  it('uses the same Flash default regardless of provider list order', () => {
    expect(resolveDeepSeekModel([...currentModels].reverse())).toBe('deepseek-flash')
    expect(resolveDeepSeekModel([])).toBeUndefined()
  })
})

const writingResponse = { summary: '句子清楚。', strengths: [], priorities: [], corrections: [], nextStep: '继续写下一句。' }
function setup() {
  process.env.DEEPSEEK_API_KEY = 'isolated-model-routing-test'
  const requests = []
  const fetchMock = vi.fn(async (url, init) => {
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: currentModels.map((id) => ({ id })) }))
    requests.push(JSON.parse(init.body))
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(writingResponse) } }] }))
  })
  vi.stubGlobal('fetch', fetchMock)
  return { requests, fetchMock }
}

describe('actual completion request model selection', () => {
  it('sends the documented Flash alias instead of the observed unintended Pro fallback', async () => {
    const { requests } = setup()
    const result = await requestDeepSeekJson('writing', { body: 'Bonjour.' }, 'deepseek-v4-flash')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } })
    expect(result.model).toBe('deepseek-flash')
  })
  it.each(['writing', 'exercise', 'exercise-answer'])('does not generate with another family when the requested %s model is unavailable', async (task) => {
    const { requests, fetchMock } = setup()
    const payload = task === 'exercise-answer'
      ? { questionId: 'q1', type: 'fill-blank', prompt: 'Je ___ ici.', answer: 'suis', acceptableAnswers: [], userAnswer: 'suis' }
      : { body: 'Bonjour.' }
    await expect(requestDeepSeekJson(task, payload, 'unavailable-model')).rejects.toThrow(/没有改用其他模型/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(requests).toEqual([])
  })
})
