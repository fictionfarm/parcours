import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestDeepSeekJson } from './deepseek.mjs'

const originalKey = process.env.DEEPSEEK_API_KEY
afterEach(() => {
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = originalKey
  vi.unstubAllGlobals()
})
const unit = { title: '叙事视角', kind: 'grammar', level: 'B1', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], sourceText: '', learnerContext: { scope: 'unit', targetQuestionCount: 3, recentFingerprints: [], recentPrompts: [] } }
// These are transport/contract fixtures, not pedagogically accepted d3/d4 items.
function exercise() {
  return { title: '接口合成样本', instructions: '仅用于接口测试。', questions: [
    { id: 'b1-choice', type: 'multiple-choice', difficulty: 3, conceptKey: '未完成过去时深化', prompt: 'Comparez passé composé et imparfait et décrivez une activité en cours : quand Marc est arrivé, Léa ___ le dîner.', options: ['préparait', 'a préparé', 'préparera', 'prépare'], answer: 'préparait', acceptableAnswers: [], explanation: '合成测试说明，非语言难度验收。' },
    { id: 'local-replacement-2-fill', type: 'fill-blank', difficulty: 4, conceptKey: '未完成过去时深化', prompt: 'Décrivez une attente en cours : pendant que le train ralentissait, nous ___ sur le quai (attendre).', options: [], answer: 'attendions', acceptableAnswers: [], explanation: '合成测试说明，非语言难度验收。' },
    { id: 'b2-rewrite', type: 'rewrite', difficulty: 3, conceptKey: '未完成过去时深化', prompt: 'Réécrivez au passé, à l’imparfait, sans autre changement : « Les enfants jouent dans le jardin. »', options: [], answer: 'Les enfants jouaient dans le jardin.', acceptableAnswers: [], explanation: '合成测试说明，非语言难度验收。' },
  ] }
}
function generationExercise() {
  const draft = exercise()
  // Same 2×d3 + 1×d4 quota, paired before generation with the production slot.
  draft.questions[1].difficulty = 3
  draft.questions[2].difficulty = 4
  return draft
}
function span(value) { return { start: 0, end: 4, quote: value.slice(0, 4) } }
function mockAudit(candidate) {
  // Expected test demand belongs to the fixture, not a generator label leaked
  // into the request. These assertions still do not prove model judgment.
  const difficulty = exercise().questions.find((question) => question.id === candidate.questionId).difficulty
  return { questionId: candidate.questionId, candidateHash: candidate.candidateHash, verdict: 'pass',
    perspective: { status: 'explicit', cueSpans: [span(candidate.question.prompt)], counterReading: null },
    alternatives: candidate.candidateSurfaces.map((surface) => ({ candidateIndex: surface.candidateIndex, status: candidate.question.type === 'multiple-choice' && surface.answer !== candidate.question.answer ? 'contradicted' : 'supported', cueIndexes: [0], reason: '仅验证协议传输结构。' })),
    demand: { assessedBand: difficulty, scopeFit: 'supported', operations: [{ kind: 'aspect-relation', promptSpan: span(candidate.question.prompt), answerSpan: span(candidate.question.answer) }] },
    explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [],
  }
}
function setup({ truncateFirst = false, malformedRepairFirst = false } = {}) {
  process.env.DEEPSEEK_API_KEY = 'synthetic-test-key'
  const bodies = [], batches = [], repairs = []
  const fetchMock = vi.fn(async (url, init) => {
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }))
    const body = JSON.parse(init.body); bodies.push(body)
    // DeepSeek rejects json_object mode before generation unless a message
    // explicitly mentions JSON (observed on the real second endpoint).
    if (body.response_format?.type === 'json_object'
      && !body.messages.some((message) => /json/i.test(message.content))) {
      return new Response(JSON.stringify({ error: { message: "Prompt must contain the word 'json' in some form to use 'response_format' of type 'json_object'." } }), { status: 400 })
    }
    if (body.messages[0].content.includes('你只负责替换')) {
      repairs.push(body)
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: malformedRepairFirst && repairs.length === 1 ? '{broken' : JSON.stringify({ questions: [exercise().questions[2]] }) } }] }))
    }
    if (body.messages[0].content.includes('你只审固定候选')) {
      const content = body.messages[1].content
      const input = JSON.parse(content.slice(content.indexOf('{')))
      batches.push(input.candidates)
      const value = { schemaVersion: 1, audits: input.candidates.map(mockAudit) }
      return new Response(JSON.stringify({ choices: [{ finish_reason: truncateFirst && batches.length === 1 ? 'length' : 'stop', message: { content: JSON.stringify(value) } }] }))
    }
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(generationExercise()) } }] }))
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, bodies, batches, repairs }
}

describe('final exercise pedagogy HTTP model integration', () => {
  it('marks the B1 first stage as a draft and skips the old whole-set Pro rewrite', async () => {
    const { fetchMock, bodies } = setup()
    const result = await requestDeepSeekJson('exercise', unit, 'deepseek-v4-flash')
    expect(result.pedagogyReviewRequired).toBe(true)
    expect(result.data.pedagogyReview).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodies.map((body) => body.model)).toEqual(['deepseek-v4-flash'])
    expect(result.data.questions.map(({ type, difficulty }) => ({ type, difficulty }))).toEqual([
      { type: 'multiple-choice', difficulty: 3 }, { type: 'fill-blank', difficulty: 3 }, { type: 'rewrite', difficulty: 4 },
    ])
  })
  it('audits final prefixed IDs and actual local replacements using the existing Pro route', async () => {
    const { bodies, batches } = setup()
    const input = exercise(), progress = []
    const result = await requestDeepSeekJson('exercise-pedagogy', { unit, exercise: input, localReplacementIds: [input.questions[1].id] }, 'deepseek-v4-flash', { onProgress: (value) => progress.push(value) })
    expect(result.model).toBe('deepseek-v4-pro')
    expect(bodies.every((body) => body.model === 'deepseek-v4-pro')).toBe(true)
    expect(batches[0].map((candidate) => candidate.questionId)).toEqual(input.questions.map((question) => question.id))
    for (const candidate of batches[0]) {
      expect(candidate.slot).toBeUndefined()
      expect(candidate.question.difficulty).toBeUndefined()
      expect(candidate.question.conceptKey).toBeUndefined()
      expect(candidate.evidence.prompt.every((entry) => entry.quote.length <= 100
        && candidate.question.prompt.slice(entry.start, entry.end) === entry.quote)).toBe(true)
    }
    expect(result.localReplacementsRetained).toBe(1)
    expect(result.data.pedagogyReview.items.map((item) => item.slot.id)).toEqual(input.questions.map((question) => question.id))
    expect(result.data.pedagogyReview.items[1].origin).toBe('local-bank')
    expect(result.data.questions.every((question) => question.qualityStatus === 'validated')).toBe(true)
    expect(progress.some((event) => event.stage === 'reviewing')).toBe(true)
  })
  it('retries a truncated audit against identical candidates without requesting question rewrites', async () => {
    const { bodies, batches } = setup({ truncateFirst: true })
    const result = await requestDeepSeekJson('exercise-pedagogy', { unit, exercise: exercise(), localReplacementIds: [] }, 'deepseek-v4-flash')
    expect(batches).toHaveLength(2)
    expect(batches[0]).toEqual(batches[1])
    expect(bodies.every((body) => body.messages[0].content.includes('你只审固定候选'))).toBe(true)
    expect(result.recovery.repairedQuestionCount).toBe(0)
  })
  it('rejects unsupported scope before using credentials or the network', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await expect(requestDeepSeekJson('exercise-pedagogy', { unit: { ...unit, level: 'A2' }, exercise: exercise() }, 'deepseek-v4-flash')).rejects.toThrow(/支持 B1.*B2/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('retains the original repair slot after malformed repair JSON and retries without regenerating good questions', async () => {
    const { repairs } = setup({ malformedRepairFirst: true })
    const input = exercise(), good = structuredClone(input.questions.slice(0, 2))
    input.questions[2].answer = 'Les enfants jouent dans le jardin.'
    const result = await requestDeepSeekJson('exercise-pedagogy', { unit, exercise: input, localReplacementIds: [] }, 'deepseek-v4-flash')
    expect(repairs).toHaveLength(2)
    expect(result.recovery).toMatchObject({ repairAttempts: 2, repairedQuestionCount: 1 })
    expect(result.data.questions.slice(0, 2).map(({ prompt, answer }) => ({ prompt, answer }))).toEqual(good.map(({ prompt, answer }) => ({ prompt, answer })))
    expect(result.data.questions[2]).toMatchObject({ id: 'b2-rewrite', type: 'rewrite', difficulty: 3, answer: 'Les enfants jouaient dans le jardin.' })
    expect(result.data.pedagogyReview.items[2]).toMatchObject({ origin: 'repaired', repairCount: 1 })
  })
})
