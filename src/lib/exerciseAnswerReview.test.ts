import { db } from '@/db/db'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type ExerciseAnswerReviewInput } from './api'

const input: ExerciseAnswerReviewInput = { questionId: 'q1', type: 'rewrite', prompt: '改为否定句：Il parle français.', answer: 'Il ne parle pas français.', acceptableAnswers: [], userAnswer: 'Il ne parle jamais français.' }
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('answer review API', () => {
  it('sends only the explicitly reviewed question and answer with the selected model', async () => {
    const fetchMock = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => {
      void _url; void _init
      return Promise.resolve(new Response(JSON.stringify({ model: 'deepseek-v4-pro', data: { verdict: 'correct', explanation: '符合否定句要求。', correction: null } })))
    })
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const result = await api.reviewExerciseAnswer({ ...input, sourceText: 'unrelated material' } as ExerciseAnswerReviewInput, 'deepseek-v4-pro', { signal: controller.signal })
    expect(result.data.verdict).toBe('correct')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/exercise-answer')
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    expect(fetchMock.mock.calls[0][1]?.body).toBe(JSON.stringify({ model: 'gpt-6-astra', reasoningEffort: 'low', input }))
  })

  it('rejects a contradictory response instead of counting it as a score', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ model: 'deepseek-v4-pro', data: { verdict: 'correct', explanation: '正确但要改。', correction: 'Il ne parle pas français.' } })))))
    await expect(api.reviewExerciseAnswer(input)).rejects.toThrow()
  })

  it('keeps cancellation distinct from a missing local service and ignores late success', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(() => {
      controller.abort()
      return Promise.resolve(new Response(JSON.stringify({ model: 'deepseek-v4-pro', data: { verdict: 'correct', explanation: '正确。', correction: null } })))
    }))
    await expect(api.reviewExerciseAnswer(input, undefined, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('bounds a stalled answer review without turning it into a wrong answer', async () => {
    vi.useFakeTimers()
    vi.spyOn(db.preferences, 'get').mockResolvedValue(undefined)
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        const reason: unknown = init.signal?.reason
        reject(reason instanceof Error ? reason : new Error('cancelled'))
      }, { once: true })
    })))
    const assertion = expect(api.reviewExerciseAnswer(input)).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(600_000)
    await assertion
  })
})
