import { afterEach, describe, expect, it, vi } from 'vitest'
import { exerciseDifficultyPlan, exerciseQuestionSlotPlan, exerciseQuestionTypePlan, requestDeepSeekJson } from './deepseek.mjs'
import { EXERCISE_PEDAGOGY_DEMAND_RUBRIC } from './exercisePedagogyAudit.mjs'

const originalKey = process.env.DEEPSEEK_API_KEY
afterEach(() => {
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY
  else process.env.DEEPSEEK_API_KEY = originalKey
  vi.unstubAllGlobals()
})

describe('pre-generation joint question plan', () => {
  it('keeps the exact B1 25-question quotas while placing higher demand in production slots', () => {
    const plan = exerciseQuestionSlotPlan(exerciseQuestionTypePlan(25), exerciseDifficultyPlan(25, 'B1'))
    expect(plan.filter((slot) => slot.requiredType === 'multiple-choice')).toHaveLength(9)
    expect(plan.filter((slot) => slot.requiredDifficulty === 3)).toHaveLength(13)
    expect(plan.filter((slot) => slot.requiredDifficulty === 4)).toHaveLength(12)
    expect(plan.slice(0, 9).every((slot) => slot.requiredType === 'multiple-choice' && slot.requiredDifficulty === 3)).toBe(true)
    expect(plan.slice(9, 17).map((slot) => slot.requiredDifficulty)).toEqual([3, 3, 3, 3, 4, 4, 4, 4])
    expect(plan.slice(17).every((slot) => slot.requiredType === 'rewrite' && slot.requiredDifficulty === 4)).toBe(true)
    expect(Object.isFrozen(plan) && plan.every(Object.isFrozen)).toBe(true)
  })

  it('preserves both quotas for every supported count and batch offset without adding or dropping slots', () => {
    for (let count = 1; count <= 75; count++) {
      for (const offset of [0, 25, 50]) {
        const types = exerciseQuestionTypePlan(count, offset), difficulty = exerciseDifficultyPlan(count, 'B1', offset)
        const plan = exerciseQuestionSlotPlan(types, difficulty)
        expect(plan.map((slot) => slot.position)).toEqual(Array.from({ length: count }, (_, i) => i + 1))
        for (const [type, quantity] of Object.entries(types)) expect(plan.filter((slot) => slot.requiredType === type)).toHaveLength(quantity)
        for (const [band, quantity] of Object.entries(difficulty)) expect(plan.filter((slot) => slot.requiredDifficulty === Number(band))).toHaveLength(quantity)
      }
    }
  })

  it('preserves an explicit custom quota instead of silently substituting default counts', () => {
    expect(exerciseQuestionSlotPlan({ 'multiple-choice': 1, 'fill-blank': 1, rewrite: 3 }, { 2: 1, 3: 1, 4: 3 })).toEqual([
      { position: 1, requiredType: 'multiple-choice', requiredDifficulty: 2 },
      { position: 2, requiredType: 'fill-blank', requiredDifficulty: 3 },
      { position: 3, requiredType: 'rewrite', requiredDifficulty: 4 },
      { position: 4, requiredType: 'rewrite', requiredDifficulty: 4 },
      { position: 5, requiredType: 'rewrite', requiredDifficulty: 4 },
    ])
  })

  it.each([
    [{ 'multiple-choice': 2 }, { 3: 1 }],
    [{ 'multiple-choice': 1.5 }, { 3: 1.5 }],
    [{ 'multiple-choice': -1, rewrite: 2 }, { 3: 1 }],
    [{}, {}],
    [{ rewrite: 76 }, { 4: 76 }],
  ])('rejects inconsistent or invalid quotas before authoring %#', (types, difficulty) => {
    expect(() => exerciseQuestionSlotPlan(types, difficulty)).toThrow(/配额/)
  })
})

// Transport fixtures only. No mock here certifies French semantics or d3/d4.
const unit = { title: '计划管线测试', kind: 'grammar', level: 'B1', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit', targetQuestionCount: 6 } }
function questions() {
  return [
    { type: 'multiple-choice', prompt: 'Choisissez PC ou IMP : devant la gare, Luc ___ le journal.', options: ['lisait', 'a lu', 'lira', 'lit'], answer: 'lisait' },
    { type: 'multiple-choice', prompt: 'Choisissez PC ou IMP : les techniciens ___ une méthode pendant la réunion.', options: ['étudiaient', 'ont étudié', 'étudient', 'étudieront'], answer: 'étudiaient' },
    { type: 'fill-blank', prompt: 'Complétez à l’imparfait : nous ___ sur le quai. (attendre)', options: [], answer: 'attendions' },
    { type: 'fill-blank', prompt: 'Complétez au passé composé : elles ___ chez leur amie. (arriver)', options: [], answer: 'sont arrivées' },
    { type: 'rewrite', prompt: 'Réécrivez au passé composé : « Paul prend le train. »', options: [], answer: 'Paul a pris le train.' },
    { type: 'rewrite', prompt: 'Réécrivez à l’imparfait : « Nous dormons dans le grenier. »', options: [], answer: 'Nous dormions dans le grenier.' },
  ].map((question, index) => ({ ...question, id: `plan-${index + 1}`, difficulty: index < 3 ? 3 : 4, acceptableAnswers: [], conceptKey: '叙事视角', explanation: '合成传输测试，不作为教学质量验收。' }))
}

function setup({ wrongPlan = false, labelsOnlyFirst = false, missingLast = false } = {}) {
  process.env.DEEPSEEK_API_KEY = 'isolated-plan-test-credential'
  const requests = [], repairRequests = [], good = questions()
  const completion = (data) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] }))
  const fetchMock = vi.fn(async (url, init) => {
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }] }))
    const body = JSON.parse(init.body); requests.push(body)
    if (body.messages[0].content.includes('你只负责替换')) {
      const text = body.messages[1].content
      const input = JSON.parse(text.slice(text.indexOf('{')))
      repairRequests.push(input)
      return completion({ questions: input.rejectedQuestions.map((repair) => {
        const original = good.find((question) => question.id === repair.id)
          ?? { ...good[repair.index], id: repair.id }
        return labelsOnlyFirst && repairRequests.length === 1 ? original : { ...original, prompt: original.prompt.replace(' : ', ' sans autre changement : ') }
      }) })
    }
    const draft = good.map((question, index) => ({ ...question, difficulty: wrongPlan ? index < 3 ? 4 : 3 : question.difficulty }))
    if (missingLast) draft.pop()
    return completion({ title: '测试初稿', instructions: '不用于教学质量验收。', questions: draft })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { requests, repairRequests, good }
}

describe('joint plan in the actual generation/repair interface', () => {
  it('sends host-owned positions and a shared demand rubric before generating the draft', async () => {
    const { requests } = setup()
    const input = structuredClone(unit)
    input.learnerContext.questionPlan = [{ position: 1, requiredType: 'rewrite', requiredDifficulty: 1 }]
    const result = await requestDeepSeekJson('exercise', input, 'deepseek-v4-flash')
    expect(requests).toHaveLength(1)
    expect(requests[0].messages[0].content).toContain(EXERCISE_PEDAGOGY_DEMAND_RUBRIC)
    const raw = requests[0].messages[1].content
    const sent = JSON.parse(raw.slice(raw.indexOf('{')))
    expect(sent.learnerContext.questionPlan).toEqual([
      { position: 1, requiredType: 'multiple-choice', requiredDifficulty: 3 },
      { position: 2, requiredType: 'multiple-choice', requiredDifficulty: 3 },
      { position: 3, requiredType: 'fill-blank', requiredDifficulty: 3 },
      { position: 4, requiredType: 'fill-blank', requiredDifficulty: 4 },
      { position: 5, requiredType: 'rewrite', requiredDifficulty: 4 },
      { position: 6, requiredType: 'rewrite', requiredDifficulty: 4 },
    ])
    expect(result.data.questions.map(({ type, difficulty }) => [type, difficulty])).toEqual(questions().map(({ type, difficulty }) => [type, difficulty]))
    expect(input.learnerContext.questionPlan).toHaveLength(1)
    expect(result.pedagogyReviewRequired).toBe(true)
    expect(result.data.pedagogyReview).toBeUndefined()
  })

  it('repairs the wrong joint allocation even when both overall quotas match', async () => {
    const { requests, repairRequests, good } = setup({ wrongPlan: true })
    const result = await requestDeepSeekJson('exercise', unit, 'deepseek-v4-flash')
    expect(repairRequests).toHaveLength(1)
    expect(repairRequests[0].rejectedQuestions).toHaveLength(6)
    expect(repairRequests[0].rejectedQuestions.map(({ id, requiredDifficulty }) => [id, requiredDifficulty])).toEqual(good.map(({ id, difficulty }) => [id, difficulty]))
    expect(result.data.questions.map(({ id, type, difficulty }) => [id, type, difficulty])).toEqual(good.map(({ id, type, difficulty }) => [id, type, difficulty]))
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 6, localReplacementRequired: 0 })
    expect(requests.map(({ model }) => model)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro'])
    expect(requests[1].messages[0].content).toContain(EXERCISE_PEDAGOGY_DEMAND_RUBRIC)
  })

  it('does not satisfy a demand mismatch by changing the difficulty numbers alone', async () => {
    const { repairRequests } = setup({ wrongPlan: true, labelsOnlyFirst: true })
    const result = await requestDeepSeekJson('exercise', unit, 'deepseek-v4-flash')
    expect(repairRequests).toHaveLength(2)
    expect(repairRequests[1].rejectedQuestions.every((repair) => repair.previousFailure.includes('不能只修改难度标签'))).toBe(true)
    expect(result.recovery).toMatchObject({ repairAttempts: 2, repairedQuestionCount: 6, localReplacementRequired: 0 })
  })

  it('fills a missing final question using its planned type and difficulty', async () => {
    const { repairRequests } = setup({ missingLast: true })
    const result = await requestDeepSeekJson('exercise', unit, 'deepseek-v4-flash')
    expect(repairRequests[0].rejectedQuestions).toMatchObject([{ index: 5, requiredType: 'rewrite', requiredDifficulty: 4 }])
    expect(result.data.questions[5]).toMatchObject({ type: 'rewrite', difficulty: 4, qualityStatus: 'validated' })
    expect(result.recovery.localReplacementRequired).toBe(0)
  })
})
