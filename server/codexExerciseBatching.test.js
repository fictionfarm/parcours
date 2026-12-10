import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { requestCodexJson } from './codexTasks.mjs'
import { exerciseQuestionSlotPlan, exerciseQuestionTypePlan, exerciseUnitDifficultyPlan } from './deepseek.mjs'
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
const completion = (value) => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] })
const inputOf = (body) => JSON.parse(body.messages[1].content.slice(body.messages[1].content.indexOf('{')))
const lesson = (count = 25) => ({ title: '合成题位测试', level: 'B2', kind: 'grammar', concepts: ['论证组织', '表达同意与反对', '原因与结果深化'],
  learnerContext: { scope: 'unit', targetQuestionCount: count, recentPrompts: [], recentFingerprints: [] } })
const planFor = (input) => exerciseQuestionSlotPlan(input.learnerContext.questionTypePlan ?? exerciseQuestionTypePlan(input.learnerContext.targetQuestionCount),
  input.learnerContext.difficultyPlan ?? exerciseUnitDifficultyPlan(input, input.learnerContext.targetQuestionCount))

// Deliberately synthetic vocabulary makes every slot distinct. These fixtures
// test transport/slot boundaries, never certify a B2 task's teaching difficulty.
function question(slot, variant = '') {
  const n = `${slot.position}${variant}`, type = slot.requiredType
  const common = { id: 'batch-local-id', type, difficulty: slot.requiredDifficulty, acceptableAnswers: [], conceptKey: '论证组织', explanation: '合成传输样例，不作为教学质量验收。' }
  if (type === 'multiple-choice') return { ...common, prompt: `Choisissez PC ou IMP : personne${n} ___ objet${n}.`, options: ['lisait', 'a lu', 'lit', 'lira'], answer: 'lisait' }
  if (type === 'fill-blank') return { ...common, prompt: `Complétez à l’imparfait : personne${n} ___ objet${n}.`, options: [], answer: 'lisait' }
  return { ...common, prompt: `Réécrivez à l’imparfait : « Personne${n} lit objet${n}. »`, options: [], answer: `Personne${n} lisait objet${n}.` }
}
function draft(input) {
  return { title: '完整题位初稿', instructions: `本批共 ${input.learnerContext.targetQuestionCount} 题。`, questions: input.learnerContext.questionPlan.map((slot) => question(slot)) }
}
function repairResponse(input, variant = 'revised') {
  return completion({ questions: input.rejectedQuestions.map((repair) => ({ ...question({ position: repair.index + 1, requiredType: repair.requiredType, requiredDifficulty: repair.requiredDifficulty }, variant), id: repair.id })) })
}
function providerWith(complete) {
  vi.mocked(createCodexConnection).mockResolvedValue({ model: 'gpt-6-astra', reviewModel: 'gpt-6-astra', auditConcurrency: 2, complete })
}
beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected HTTP provider') })))
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })

describe('Codex small drafts preserve the whole-set contract', () => {
  it.each([25, 50, 75])('authors %i slots in batches of at most ten using one captured Codex effort', async (count) => {
    const input = lesson(count), requests = [], progress = []
    let active = 0, peak = 0
    const complete = vi.fn(async (body) => {
      const payload = inputOf(body); requests.push({ body, payload }); active++; peak = Math.max(peak, active)
      await Promise.resolve()
      active--
      return completion(draft(payload))
    })
    providerWith(complete)
    const result = await requestCodexJson('exercise', input, 'high', { onProgress: (event) => progress.push(event) })
    expect(requests).toHaveLength(Math.ceil(count / 10))
    expect(peak).toBe(2)
    expect(requests.every(({ body, payload }) => body.model === 'gpt-6-astra' && payload.learnerContext.targetQuestionCount <= 10)).toBe(true)
    expect(requests.flatMap(({ payload }) => payload.learnerContext.questionPlan)).toEqual(planFor(input))
    expect(result.data.questions.map(({ type, difficulty }) => [type, difficulty])).toEqual(planFor(input).map((slot) => [slot.requiredType, slot.requiredDifficulty]))
    expect(result.data.questions.map(({ id }) => id)).toEqual(Array.from({ length: count }, (_, index) => `q${index + 1}`))
    expect(result.data.instructions).toContain(`本组共 ${count} 题`)
    expect(result.data.instructions).not.toContain('本批共')
    expect(result.pedagogyReviewRequired).toBe(true)
    expect(result.data.pedagogyReview).toBeUndefined()
    expect(result.recovery.repairAttempts).toBe(0)
    expect(createCodexConnection).toHaveBeenCalledExactlyOnceWith('high', undefined)
    expect(fetch).not.toHaveBeenCalled()
    expect(progress.at(-1)).toMatchObject({ completedQuestions: count, totalQuestions: count, batchCount: Math.ceil(count / 10) })
    expect(progress.map((event) => event.completedQuestions)).toEqual([...progress.map((event) => event.completedQuestions)].sort((a, b) => a - b))
  })

  it('keeps the explicit global type-by-difficulty slots rather than balancing each batch again', async () => {
    const input = lesson(), requests = []
    input.learnerContext.questionTypePlan = { 'multiple-choice': 7, 'fill-blank': 7, rewrite: 11 }
    input.learnerContext.difficultyPlan = { 2: 4, 3: 7, 4: 8, 5: 6 }
    input.learnerContext.questionPlan = [{ position: 1, requiredType: 'rewrite', requiredDifficulty: 1 }]
    providerWith(vi.fn(async (body) => { const data = inputOf(body); requests.push(data); return completion(draft(data)) }))
    const result = await requestCodexJson('exercise', input, 'high')
    expect(requests.flatMap((request) => request.learnerContext.questionPlan)).toEqual(planFor(input))
    expect(result.data.questions.map(({ type, difficulty }) => [type, difficulty])).toEqual(planFor(input).map((slot) => [slot.requiredType, slot.requiredDifficulty]))
    expect(input.learnerContext.questionPlan).toHaveLength(1)
  })

  it('merges out-of-order drafts by their global assignments and waits for every batch', async () => {
    const waiting = [], input = lesson(), progress = []
    providerWith(vi.fn((body) => new Promise((resolve) => waiting.push({ input: inputOf(body), resolve }))))
    let settled = false
    const pending = requestCodexJson('exercise', input, 'high', { onProgress: (event) => progress.push(event) }).then((value) => { settled = true; return value })
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    input.concepts.push('调用后修改，不应进入后续批次')
    waiting[1].resolve(completion(draft(waiting[1].input)))
    await vi.waitFor(() => expect(waiting).toHaveLength(3))
    expect(waiting[2].input.concepts).not.toContain('调用后修改，不应进入后续批次')
    waiting[2].resolve(completion(draft(waiting[2].input)))
    await vi.waitFor(() => expect(progress.at(-1).completedQuestions).toBe(15))
    expect(settled).toBe(false)
    waiting[0].resolve(completion(draft(waiting[0].input)))
    const result = await pending
    expect(result.data.questions.map((q) => q.id)).toEqual(Array.from({ length: 25 }, (_, i) => `q${i + 1}`))
    expect(result.data.questions[0].prompt).toContain('personne1 ')
    expect(result.data.questions[10].prompt).toContain('personne11 ')
    expect(result.data.questions[20].prompt).toContain('Personne21 ')
  })

  it('repairs a cross-batch duplicate only after all drafts have arrived', async () => {
    const input = lesson(), plan = planFor(input), repairs = [], draftsSeen = []
    providerWith(vi.fn(async (body) => {
      const data = inputOf(body)
      if (body.messages[0].content.includes('你只负责替换')) {
        expect(draftsSeen).toHaveLength(3); repairs.push(data)
        return repairResponse(data)
      }
      draftsSeen.push(data)
      const result = draft(data)
      if (data.learnerContext.batchIndex === 2) result.questions[0].prompt = question(plan[0]).prompt
      return completion(result)
    }))
    const result = await requestCodexJson('exercise', input, 'high')
    expect(repairs).toHaveLength(1)
    expect(repairs[0].rejectedQuestions).toMatchObject([{ id: 'q11', index: 10, requiredType: plan[10].requiredType, requiredDifficulty: plan[10].requiredDifficulty }])
    expect(repairs[0].protectedQuestions).toHaveLength(24)
    expect(result.data.questions[0].prompt).toBe(question(plan[0]).prompt)
    expect(result.data.questions[10].prompt).toContain('11revised')
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
  })

  it('fills a short first batch without moving the next batch into its missing slot', async () => {
    const input = lesson(), plan = planFor(input), repairs = []
    providerWith(vi.fn(async (body) => {
      const data = inputOf(body)
      if (body.messages[0].content.includes('你只负责替换')) { repairs.push(data); return repairResponse(data) }
      const result = draft(data)
      if (data.learnerContext.batchIndex === 1) result.questions.pop()
      return completion(result)
    }))
    const result = await requestCodexJson('exercise', input, 'high')
    expect(repairs).toHaveLength(1)
    expect(repairs[0].rejectedQuestions).toMatchObject([{ id: 'q10', index: 9, requiredType: plan[9].requiredType, requiredDifficulty: plan[9].requiredDifficulty }])
    expect(result.data.questions[9].prompt).toContain('10revised')
    expect(result.data.questions[10]).toMatchObject({ id: 'q11', prompt: question(plan[10]).prompt })
    expect(result.data.questions).toHaveLength(25)
  })

  it('repairs cross-batch slot swaps even when whole-set type and difficulty totals still match', async () => {
    const input = lesson(), plan = planFor(input), repairs = []
    providerWith(vi.fn(async (body) => {
      const data = inputOf(body)
      if (body.messages[0].content.includes('你只负责替换')) { repairs.push(data); return repairResponse(data) }
      const result = draft(data)
      result.questions.forEach((q, position) => {
        const index = data.learnerContext.questionOffset + position
        if (index === 0) q.difficulty = plan[14].requiredDifficulty
        if (index === 14) q.difficulty = plan[0].requiredDifficulty
      })
      return completion(result)
    }))
    const result = await requestCodexJson('exercise', input, 'high')
    expect(repairs).toHaveLength(1)
    expect(repairs[0].rejectedQuestions.map(({ index, requiredType, requiredDifficulty, kind }) => [index, requiredType, requiredDifficulty, kind])).toEqual([
      [0, plan[0].requiredType, plan[0].requiredDifficulty, 'plan'],
      [14, plan[14].requiredType, plan[14].requiredDifficulty, 'plan'],
    ])
    expect(result.data.questions.map(({ type, difficulty }) => [type, difficulty])).toEqual(plan.map((slot) => [slot.requiredType, slot.requiredDifficulty]))
    expect(result.data.questions[0].prompt).toContain('1revised')
    expect(result.data.questions[14].prompt).toContain('15revised')
  })

  it.each(['caller', 'transport', 'malformed'])('stops queued work and aborts the other active batch on %s failure', async (mode) => {
    const controller = new AbortController(), waiting = []
    const complete = vi.fn((body, signal) => new Promise((resolve, reject) => {
      waiting.push({ body, signal, resolve, reject })
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    providerWith(complete)
    const pending = requestCodexJson('exercise', lesson(75), 'high', { signal: controller.signal })
    const rejected = mode === 'caller' ? expect(pending).rejects.toMatchObject({ name: 'AbortError' }) : expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    if (mode === 'caller') controller.abort()
    else if (mode === 'transport') waiting[0].reject(new Error('Synthetic connection failure'))
    else waiting[0].resolve(completion({ unusable: true }))
    await rejected
    expect(complete).toHaveBeenCalledTimes(2)
    expect(waiting.every((item) => item.signal.aborted)).toBe(true)
  })

  it('shares three draft repair rounds across the whole group and never passes unresolved duplicates', async () => {
    const input = lesson(75), plan = planFor(input), repairs = [], initial = new Map()
    providerWith(vi.fn(async (body) => {
      const data = inputOf(body)
      if (body.messages[0].content.includes('你只负责替换')) {
        repairs.push(data)
        return completion({ questions: data.rejectedQuestions.map((repair) => ({ ...initial.get(repair.index), id: repair.id })) })
      }
      const result = draft(data)
      result.questions.forEach((q, position) => {
        const index = data.learnerContext.questionOffset + position
        if (position === 0 && index > 0) q.prompt = question(plan[0]).prompt
        initial.set(index, structuredClone(q))
      })
      return completion(result)
    }))
    const result = await requestCodexJson('exercise', input, 'high')
    expect(repairs).toHaveLength(3)
    expect(result.recovery.repairAttempts).toBe(3)
    expect(result.recovery.localReplacementRequired).toBeGreaterThan(0)
    expect(result.data.questions.some((q) => q.qualityStatus === 'rejected')).toBe(true)
    expect(result.data.pedagogyReview).toBeUndefined()
    expect(result.pedagogyReviewRequired).toBe(true)
  })
})
