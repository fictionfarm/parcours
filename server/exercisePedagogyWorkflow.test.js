import { describe, expect, it, vi } from 'vitest'
import { prepareExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'
import { runExercisePedagogyWorkflow } from './exercisePedagogyWorkflow.mjs'
import b2Uncertain from '../tests/fixtures/b2UncertainArgument.json'

const unit = { level: 'B1', kind: 'grammar', concepts: ['复合过去时深化', '未完成过去时深化', '叙事视角'], learnerContext: { scope: 'unit' } }
const cue = 'Présentez une action déjà en cours au moment de mon retour.'
function exercise(count = 3) {
  return { title: '本课精练', questions: Array.from({ length: count }, (_, index) => ({
    id: `b1-final-${index + 1}`, type: 'multiple-choice', difficulty: 3,
    prompt: `${cue} Quand je suis rentré chez mon ami ${index + 1}, il ___ dans la cuisine.`,
    options: ['cuisinait', 'a cuisiné', 'cuisine', 'avait cuisiné'], answer: 'cuisinait', acceptableAnswers: ['cuisinait'],
    explanation: '明确要求动作在返回时正在进行。', conceptKey: '叙事视角',
  })) }
}
const span = (text, quote) => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote })
function audit(candidate) {
  const question = candidate.question
  return { questionId: question.id, candidateHash: candidate.candidateHash, verdict: 'pass',
    perspective: { status: 'explicit', cueSpans: [span(question.prompt, cue)], counterReading: null },
    alternatives: candidate.candidateSurfaces.map((surface) => ({ candidateIndex: surface.candidateIndex, status: surface.answer === question.answer ? 'supported' : 'contradicted', cueIndexes: [0], reason: '依据题中可见视角。' })),
    demand: { assessedBand: candidate.slot.requiredDifficulty, scopeFit: 'supported', operations: [{ kind: 'aspect-relation', promptSpan: span(question.prompt, cue), answerSpan: span(question.answer, question.answer) }] },
    explanationSupport: { status: 'supported', unsupportedClaim: null }, issueCodes: [] }
}
const answer = (candidates) => ({ schemaVersion: 1, audits: candidates.map(audit) })
const fix = (request) => {
  const updated = structuredClone(request.exercise)
  for (const repair of request.repairs) updated.questions[repair.index] = { ...updated.questions[repair.index], type: repair.requiredType, difficulty: repair.requiredDifficulty, prompt: `${updated.questions[repair.index].prompt} Conservez le sujet.` }
  return { exercise: updated, acceptedIds: request.repairs.map((repair) => repair.id), failures: new Map() }
}
function deps(overrides = {}) {
  return { inspect: vi.fn((data) => ({ exercise: data, repairs: [] })), requestAudit: vi.fn(async ({ candidates }) => answer(candidates)), requestRepairs: vi.fn(async (request) => fix(request)), now: () => '2026-09-06T08:00:00.000Z', ...overrides }
}
const run = (dependencies, overrides = {}) => runExercisePedagogyWorkflow({ unit, exercise: exercise(), localReplacementIds: [], model: 'deepseek-v4-pro', ...overrides }, dependencies)

describe('bounded fixed-candidate pedagogy workflow', () => {
  it('overlaps disjoint repair batches, merges out-of-order responses and rechecks the complete round', async () => {
    const waiting = [], original = exercise(24)
    const dependencies = deps({ repairConcurrency: 2,
      inspect: vi.fn(data => ({ exercise: data, repairs: data.questions.flatMap((question, index) => question.prompt.endsWith('Conservez le sujet.') ? [] : [{
        id: question.id, index, requiredType: question.type, requiredDifficulty: question.difficulty, code: 'STATIC_CONTRACT', reason: '修正合成测试题。',
      }]) })),
      requestRepairs: vi.fn(request => new Promise(resolve => waiting.push({ request, resolve }))),
    })
    const result = run(dependencies, { exercise: original })
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    expect(waiting.map(item => item.request.repairs[0].index)).toEqual([0, 8])
    waiting[1].resolve(fix(waiting[1].request))
    await vi.waitFor(() => expect(waiting).toHaveLength(3))
    expect(waiting[2].request.repairs[0].index).toBe(16)
    waiting[2].resolve(fix(waiting[2].request))
    await vi.waitFor(() => expect(dependencies.requestRepairs).toHaveBeenCalledTimes(3))
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
    waiting[0].resolve(fix(waiting[0].request))
    const completed = await result
    expect(completed.data.questions.map(item => item.id)).toEqual(original.questions.map(item => item.id))
    expect(completed.data.questions.every(item => item.prompt.endsWith('Conservez le sujet.'))).toBe(true)
    expect(completed.data.pedagogyReview.items.every(item => item.repairCount === 1)).toBe(true)
    expect(completed.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 24 })
    expect(dependencies.inspect.mock.calls.at(-1)[0].questions).toEqual(completed.data.questions)
  })

  it.each(['caller', 'network', 'scope'])('cancels sibling repairs on %s failure and never starts queued batches', async mode => {
    const controller = new AbortController(), waiting = []
    const dependencies = deps({ repairConcurrency: 2,
      inspect: data => ({ exercise: data, repairs: data.questions.map((question, index) => ({
        id: question.id, index, requiredType: question.type, requiredDifficulty: question.difficulty, reason: '修正合成测试题。',
      })) }),
      requestRepairs: vi.fn(request => new Promise((resolve, reject) => {
        waiting.push({ request, resolve, reject })
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
      })),
    })
    const result = run(dependencies, { exercise: exercise(24), signal: controller.signal })
    const rejected = expect(result).rejects.toMatchObject(mode === 'caller' ? { name: 'AbortError' }
      : mode === 'network' ? { message: 'repair transport failed' } : { code: 'PEDAGOGY_REPAIR_SCOPE_VIOLATION' })
    await vi.waitFor(() => expect(waiting).toHaveLength(2))
    if (mode === 'caller') controller.abort()
    else if (mode === 'network') waiting[1].reject(new Error('repair transport failed'))
    else {
      const response = fix(waiting[1].request)
      response.exercise.questions[0].prompt += ' Unassigned change.'
      waiting[1].resolve(response)
    }
    await rejected
    expect(waiting.every(item => item.request.signal.aborted)).toBe(true)
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(2)
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
  })

  it.each([0, 3, 1.5])('rejects unsupported repair concurrency %s before network activity', async repairConcurrency => {
    const dependencies = deps({ repairConcurrency })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_INPUT_INVALID' })
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('overlaps at most two audit batches and retains slot order when responses arrive out of order', async () => {
    const waiting = [], progress = [], original = exercise(15)
    const dependencies = deps({ auditConcurrency: 2, requestAudit: vi.fn(request => new Promise(resolve => waiting.push({ request, resolve }))) })
    const result = run(dependencies, { exercise: original, onProgress: event => progress.push(event) })
    expect(waiting).toHaveLength(2)
    expect(waiting.map(item => item.request.candidates[0].index)).toEqual([0, 5])
    waiting[1].resolve(answer(waiting[1].request.candidates))
    await vi.waitFor(() => expect(waiting).toHaveLength(3))
    expect(waiting[2].request.candidates[0].index).toBe(10)
    waiting[2].resolve(answer(waiting[2].request.candidates))
    await vi.waitFor(() => expect(progress.at(-1).reviewCompletedBatches).toBe(2))
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
    waiting[0].resolve(answer(waiting[0].request.candidates))
    const completed = await result
    expect(completed.data.questions).toEqual(original.questions)
    expect(completed.data.pedagogyReview.items.map(item => item.slot.id)).toEqual(original.questions.map(item => item.id))
    expect(progress.at(-1)).toMatchObject({ reviewCompletedBatches: 3, reviewBatchCount: 3, reviewedQuestions: 15 })
    expect(progress.map(item => item.reviewCompletedBatches)).toEqual([...progress.map(item => item.reviewCompletedBatches)].sort((a, b) => a - b))
  })

  it.each(['caller', 'network'])('cancels the other active batch on %s failure without starting queued audits or repairs', async mode => {
    const controller = new AbortController(), waiting = []
    const dependencies = deps({ auditConcurrency: 2, requestAudit: vi.fn(request => new Promise((resolve, reject) => {
      waiting.push({ request, reject })
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    })) })
    const result = run(dependencies, { exercise: exercise(25), signal: controller.signal })
    const expected = mode === 'caller' ? { name: 'AbortError' } : { message: 'transport failed' }
    const rejected = expect(result).rejects.toMatchObject(expected)
    expect(waiting).toHaveLength(2)
    if (mode === 'caller') controller.abort()
    else waiting[1].reject(new Error('transport failed'))
    await rejected
    expect(waiting.every(item => item.request.signal.aborted)).toBe(true)
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(2)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('waits for all audit batches before repairing, then rechecks only the changed question', async () => {
    const waiting = [], original = exercise(10)
    const dependencies = deps({ auditConcurrency: 2, requestAudit: vi.fn(request => new Promise(resolve => waiting.push({ request, resolve }))) })
    const result = run(dependencies, { exercise: original })
    const response = answer(waiting[1].request.candidates)
    response.audits[0].demand.assessedBand = 2
    waiting[1].resolve(response)
    await vi.waitFor(() => expect(dependencies.requestAudit).toHaveBeenCalledTimes(2))
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
    waiting[0].resolve(answer(waiting[0].request.candidates))
    await vi.waitFor(() => expect(waiting).toHaveLength(3))
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(1)
    expect(waiting[2].request.candidates.map(item => item.questionId)).toEqual(['b1-final-6'])
    expect(waiting[2].request.candidates[0].candidateHash).not.toBe(waiting[1].request.candidates[0].candidateHash)
    waiting[2].resolve(answer(waiting[2].request.candidates))
    expect((await result).recovery.repairedQuestionCount).toBe(1)
  })

  it.each([0, 3, 1.5])('rejects an unsupported concurrency of %s before network activity', async auditConcurrency => {
    const dependencies = deps({ auditConcurrency })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_INPUT_INVALID' })
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
  })

  it.each([3, 50, 75])('audits %i final IDs in batches of five with complete immutable evidence', async (count) => {
    const original = exercise(count), progress = [], dependencies = deps()
    const result = await run(dependencies, { exercise: original, onProgress: (event) => progress.push(event) })
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(Math.ceil(count / 5))
    const candidates = dependencies.requestAudit.mock.calls.flatMap(([request]) => request.candidates)
    expect(candidates.map((candidate) => candidate.index)).toEqual(Array.from({ length: count }, (_, index) => index))
    expect(candidates.map((candidate) => candidate.questionId)).toEqual(original.questions.map((question) => question.id))
    expect(result.data.questions).toEqual(original.questions)
    expect(result.data.pedagogyReview.items).toHaveLength(count)
    expect(result.data.pedagogyReview.items.every((item, index) => item.slot.id === candidates[index].questionId && item.audit.candidateHash === candidates[index].candidateHash)).toBe(true)
    expect(result.recovery).toEqual({ repairAttempts: 0, repairedQuestionCount: 0, localReplacementRequired: 0 })
    expect(progress.at(-1)).toMatchObject({ completedQuestions: count, reviewedQuestions: count, reviewTotal: count, reviewBatchIndex: Math.ceil(count / 5), totalQuestions: count })
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it.each(['bad-offset', 'transport-json', 'duplicate-id'])('retries %s on identical candidates without content repair', async (mode) => {
    const dependencies = deps(), seen = []
    dependencies.requestAudit.mockImplementation(async (request) => {
      seen.push(structuredClone(request))
      if (seen.length === 1 && mode === 'transport-json') throw Object.assign(new Error('invalid JSON'), { code: 'PEDAGOGY_PROTOCOL_RESPONSE' })
      const response = answer(request.candidates)
      if (seen.length === 1 && mode === 'bad-offset') { response.audits[0].perspective.cueSpans[0].start++; response.audits[0].demand.assessedBand = 1 }
      if (seen.length === 1 && mode === 'duplicate-id') response.audits.push(structuredClone(response.audits[0]))
      return response
    })
    const result = await run(dependencies)
    expect(seen).toHaveLength(2); expect(seen[1].attempt).toBe(2)
    expect(seen[1].candidates.map((candidate) => candidate.candidateHash)).toEqual(seen[0].candidates.slice(0, mode === 'bad-offset' ? 1 : 3).map((candidate) => candidate.candidateHash))
    expect(seen[1].protocolFeedback.length).toBeGreaterThan(0)
    expect(result.data.pedagogyReview.items).toHaveLength(3)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it.each(['hash', 'bad-offset', 'unknown-id'])('exhausts two %s protocol failures without rewriting or returning partial content', async (mode) => {
    const dependencies = deps()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      response.audits[0].verdict = 'uncertain'
      if (mode === 'hash') response.audits[0].candidateHash = '0'.repeat(64)
      if (mode === 'bad-offset') response.audits[0].perspective.cueSpans[0].start++
      if (mode === 'unknown-id') response.audits[0].questionId = 'unknown-question'
      return response
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_PROTOCOL_EXHAUSTED', findings: expect.arrayContaining([expect.objectContaining({ id: 'b1-final-1', index: 0, requiredDifficulty: 3 })]) })
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(2)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('keeps a candidate that passes its bounded semantic re-review without redesign', async () => {
    const dependencies = deps(), hashes = []
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      hashes.push(candidates.map((candidate) => candidate.candidateHash))
      const response = answer(candidates)
      if (hashes.length === 1) response.audits[0].verdict = 'uncertain'
      return response
    })
    const result = await run(dependencies)
    expect(hashes).toHaveLength(2)
    expect(hashes[1]).toEqual([hashes[0][0]])
    expect(result.recovery.repairAttempts).toBe(0)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('finishes the other 24 slots, redesigns the observed ambiguous B2 q10, and fully audits its new hash', async () => {
    const original = exercise(25), seenIds = new Set(), q10Hashes = [], progress = []
    original.questions[9] = structuredClone(b2Uncertain.question)
    const b2Unit = { level: 'B2', kind: 'grammar', concepts: ['论证组织', '表达同意与反对', '原因与结果深化'], learnerContext: { scope: 'unit' } }
    const dependencies = deps({ auditConcurrency: 2 })
    dependencies.requestAudit.mockImplementation(async ({ candidates, attempt }) => ({ schemaVersion: 1, audits: candidates.map((candidate) => {
      seenIds.add(candidate.questionId)
      if (candidate.questionId !== 'q10') return audit(candidate)
      q10Hashes.push(candidate.candidateHash)
      if (candidate.question.prompt === b2Uncertain.question.prompt) return { ...structuredClone(b2Uncertain.audits[attempt - 1]), candidateHash: candidate.candidateHash }
      // The new verdict is a protocol fixture, not a claim that a mock proves
      // this redesigned item's semantics or difficulty in the actual model.
      const result = audit(candidate), q = candidate.question, cueSpan = span(q.prompt, q.prompt.slice(0, 40))
      result.perspective.cueSpans = [cueSpan]
      result.demand.operations = [{ kind: 'logical-relation', promptSpan: cueSpan, answerSpan: span(q.answer, q.answer.slice(0, 40)) }]
      return result
    }) }))
    dependencies.requestRepairs.mockImplementation(async (request) => {
      expect(seenIds.size).toBe(25)
      expect(request.repairs).toHaveLength(1)
      const repair = request.repairs[0]
      expect(repair).toMatchObject({ id: 'q10', index: 9, requiredType: 'fill-blank', requiredDifficulty: 3, code: 'SEMANTIC_UNCERTAINTY_REDESIGN' })
      expect(repair.reason).toContain('这不证明原题错误')
      expect(repair.reason).toContain('car')
      expect(repair.uncertainties.map((finding) => finding.code)).toEqual(expect.arrayContaining(['ALTERNATIVE_UNCERTAIN', 'COUNTER_READING_UNCERTAIN', 'EXPLANATION_UNCERTAIN']))
      const updated = structuredClone(request.exercise)
      updated.questions[9].prompt = updated.questions[9].prompt.replace('将三个片段各用一次', '以 A 为首；理由须紧接其解释对象。将三个片段各用一次')
      updated.questions[9].acceptableAnswers = [updated.questions[9].answer]
      return { exercise: updated, acceptedIds: ['q10'], failures: new Map() }
    })
    const result = await run(dependencies, { exercise: original, unit: b2Unit, model: 'gpt-6-astra', onProgress: (event) => progress.push(event) })
    expect(q10Hashes).toHaveLength(3)
    expect(q10Hashes[1]).toBe(q10Hashes[0])
    expect(q10Hashes[2]).not.toBe(q10Hashes[0])
    expect(dependencies.requestAudit.mock.calls.at(-1)[0].candidates.map((candidate) => candidate.questionId)).toEqual(['q10'])
    expect(result.data.questions.filter((question) => question.id !== 'q10')).toEqual(original.questions.filter((question) => question.id !== 'q10'))
    expect(result.data.pedagogyReview.items[9]).toMatchObject({ origin: 'repaired', repairCount: 1, audit: { verdict: 'pass', candidateHash: q10Hashes[2] } })
    expect(result.recovery).toEqual({ repairAttempts: 1, repairedQuestionCount: 1, localReplacementRequired: 0 })
    expect(progress.filter((event) => event.stage === 'repairing').every((event) => event.reviewedQuestions === 24)).toBe(true)
    expect(original.questions[9]).toEqual(b2Uncertain.question)
  })

  it('rejects persistent semantic uncertainty after the shared three repair rounds', async () => {
    const dependencies = deps(), hashes = []
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      hashes.push(candidates[0].candidateHash)
      const response = answer(candidates)
      response.audits[0].verdict = 'uncertain'
      return response
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_REPAIR_EXHAUSTED', findings: [expect.objectContaining({ id: 'b1-final-1', code: 'SEMANTIC_UNCERTAINTY_REDESIGN' })] })
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(3)
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(8)
    expect(new Set(hashes).size).toBe(4)
    for (let index = 0; index < hashes.length; index += 2) expect(hashes[index + 1]).toBe(hashes[index])
    expect(dependencies.requestRepairs.mock.calls.map(([request]) => request.attempt)).toEqual([1, 2, 3])
    expect(dependencies.requestAudit.mock.calls.slice(1).every(([request]) => request.candidates.length === 1)).toBe(true)
  })

  it.each(['unchanged', 'explanation-only'])('does not restart uncertainty review when a redesign is %s', async (mode) => {
    const dependencies = deps()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates); response.audits[0].verdict = 'uncertain'; return response
    })
    dependencies.requestRepairs.mockImplementation(async (request) => {
      const updated = structuredClone(request.exercise)
      if (mode === 'explanation-only') updated.questions[0].explanation = '仅更新说明，没有重新设计题目。'
      return { exercise: updated, acceptedIds: [updated.questions[0].id], failures: new Map() }
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_REPAIR_EXHAUSTED' })
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(3)
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(2)
  })

  it('repairs a confirmed multiple-answer defect despite independent uncertainty, then audits the new candidate', async () => {
    const dependencies = deps(), original = exercise()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      if (dependencies.requestAudit.mock.calls.length === 1) {
        const review = response.audits[1]
        review.verdict = 'revise'
        review.alternatives[1].status = 'supported'
        review.alternatives[2].status = 'uncertain'
      }
      return response
    })
    const result = await run(dependencies, { exercise: original })
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(1)
    expect(dependencies.requestRepairs.mock.calls[0][0].repairs).toMatchObject([{ id: 'b1-final-2', code: 'MULTIPLE_VALID_ANSWERS' }])
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(2)
    const first = dependencies.requestAudit.mock.calls[0][0].candidates[1]
    const rechecked = dependencies.requestAudit.mock.calls[1][0].candidates
    expect(rechecked).toHaveLength(1)
    expect(rechecked[0].questionId).toBe(first.questionId)
    expect(rechecked[0].candidateHash).not.toBe(first.candidateHash)
    expect(result.data.pedagogyReview.items[1]).toMatchObject({ origin: 'repaired', repairCount: 1 })
    expect(result.data.questions.filter((q) => q.id !== first.questionId)).toEqual(original.questions.filter((q) => q.id !== first.questionId))
  })

  it('reaudits only the unchanged MC whose demand evidence invented form production', async () => {
    const dependencies = deps(), seen = []
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      seen.push(structuredClone(candidates))
      const response = answer(candidates)
      if (seen.length === 1) response.audits[0].demand.operations[0].kind = 'verb-form-production'
      return response
    })
    const result = await run(dependencies)
    expect(seen).toHaveLength(2)
    expect(seen[1]).toEqual([seen[0][0]])
    expect(result.recovery.repairedQuestionCount).toBe(0)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it.each([2, 4])('repairs a model-assessed band %i while preserving the original band-3 slot and all passed items', async (band) => {
    const dependencies = deps(), original = exercise()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      if (dependencies.requestAudit.mock.calls.length === 1) response.audits[1].demand.assessedBand = band
      return response
    })
    const result = await run(dependencies, { exercise: original })
    const repairRequest = dependencies.requestRepairs.mock.calls[0][0]
    expect(repairRequest.repairs).toMatchObject([{ id: 'b1-final-2', index: 1, requiredDifficulty: 3, code: band < 3 ? 'DEMAND_BELOW_SLOT' : 'DEMAND_ABOVE_SLOT' }])
    expect(result.data.questions[0]).toEqual(original.questions[0]); expect(result.data.questions[2]).toEqual(original.questions[2])
    expect(dependencies.requestAudit.mock.calls[1][0].candidates.map((candidate) => candidate.questionId)).toEqual(['b1-final-2'])
    expect(result.data.pedagogyReview.items[1]).toMatchObject({ origin: 'repaired', repairCount: 1, slot: { requiredDifficulty: 3 } })
    expect(result.data.pedagogyReview.items[1].audit.candidateHash).not.toBe(dependencies.requestAudit.mock.calls[0][0].candidates[1].candidateHash)
    expect(original).toEqual(exercise())
  })

  it('counts only current-hash passes, never reviewed-but-rejected items, with a stable whole-set denominator', async () => {
    const dependencies = deps(), progress = []
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      if (dependencies.requestAudit.mock.calls.length === 1) response.audits.slice(2).forEach((item) => { item.demand.assessedBand = 2 })
      return response
    })
    await run(dependencies, { exercise: exercise(5), onProgress: (event) => progress.push(event) })
    expect(progress.filter((event) => event.stage === 'reviewing').map((event) => event.reviewedQuestions)).toEqual([0, 2])
    expect(progress.filter((event) => event.stage === 'repairing').every((event) => event.reviewedQuestions === 2)).toBe(true)
    expect(progress.filter((event) => event.stage === 'rechecking').map((event) => event.reviewedQuestions)).toEqual([2, 5])
    expect(progress.every((event) => event.reviewTotal === 5 && event.reviewedQuestions === event.completedQuestions)).toBe(true)
  })

  it.each(['repair-type', 'repair-difficulty', 'normalized-type', 'normalized-difficulty'])('rejects initial %s slot changes before spending any audit or repair request', async (mode) => {
    const dependencies = deps()
    dependencies.inspect.mockImplementation((data) => {
      if (mode === 'normalized-type') data.questions[0].type = 'rewrite'
      if (mode === 'normalized-difficulty') data.questions[0].difficulty = 4
      return { exercise: data, repairs: mode.startsWith('repair-') ? [{ id: data.questions[0].id, index: 0, requiredType: mode === 'repair-type' ? 'rewrite' : 'multiple-choice', requiredDifficulty: mode === 'repair-difficulty' ? 4 : 3, reason: '静态配额要求发生变化。' }] : [] }
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_SLOT_CONTRACT_INVALID', findings: [expect.objectContaining({ id: 'b1-final-1', requiredType: 'multiple-choice', requiredDifficulty: 3 })] })
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('also rejects later inspect slot changes before another audit or repair request', async () => {
    const dependencies = deps()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => { const response = answer(candidates); response.audits[0].demand.assessedBand = 2; return response })
    dependencies.inspect.mockImplementation((data) => ({ exercise: data, repairs: dependencies.inspect.mock.calls.length > 1 ? [{ id: data.questions[0].id, index: 0, requiredType: 'multiple-choice', requiredDifficulty: 4, reason: '复查要求调高配额。' }] : [] }))
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_SLOT_CONTRACT_INVALID' })
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(1)
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(1)
  })

  it.each(['id', 'type', 'difficulty', 'unchanged'])('does not accept a targeted repair with invalid %s or reset its slot', async (field) => {
    const dependencies = deps()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => { const response = answer(candidates); response.audits[0].demand.assessedBand = 2; return response })
    dependencies.requestRepairs.mockImplementation(async (request) => {
      const result = field === 'unchanged' ? { exercise: request.exercise, acceptedIds: [request.repairs[0].id], failures: new Map() } : fix(request)
      if (field === 'id') result.exercise.questions[0].id = 'new-id'
      if (field === 'type') result.exercise.questions[0].type = 'rewrite'
      if (field === 'difficulty') result.exercise.questions[0].difficulty = 2
      return result
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_REPAIR_EXHAUSTED' })
    expect(dependencies.requestRepairs).toHaveBeenCalledTimes(3)
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(1)
    expect(dependencies.requestRepairs.mock.calls.every(([request]) => request.repairs[0].requiredDifficulty === 3 && request.exercise.questions[0].difficulty === 3)).toBe(true)
  })

  it('uses eight-item repair batches and inspects the full set after each round for cross-question failures', async () => {
    const dependencies = deps(), data = exercise(12)
    dependencies.inspect.mockImplementation((current) => ({ exercise: current, repairs: current.questions.flatMap((question, index) => question.prompt.endsWith('Conservez le sujet.') ? [] : [{ id: question.id, index, requiredType: question.type, requiredDifficulty: 3, reason: '全组静态检查发现需修复。' }]) }))
    const result = await run(dependencies, { exercise: data })
    expect(dependencies.requestRepairs.mock.calls.map(([request]) => request.repairs.length)).toEqual([8, 4])
    expect(dependencies.inspect.mock.calls.every(([current]) => current.questions.length === 12)).toBe(true)
    expect(result.recovery).toMatchObject({ repairAttempts: 1, repairedQuestionCount: 12 })
  })

  it('rechecks cross-question duplication after repairs before auditing the changed candidate', async () => {
    const dependencies = deps()
    dependencies.inspect.mockImplementation((data) => ({ exercise: data, repairs: data.questions[0].prompt === data.questions[1].prompt ? [{ id: data.questions[1].id, index: 1, requiredType: 'multiple-choice', requiredDifficulty: 3, reason: '与题 1 重复。' }] : [] }))
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      if (dependencies.requestAudit.mock.calls.length === 1) response.audits[1].demand.assessedBand = 2
      return response
    })
    dependencies.requestRepairs.mockImplementation(async (request) => {
      const result = fix(request)
      if (request.attempt === 1) result.exercise.questions[1].prompt = result.exercise.questions[0].prompt
      return result
    })
    const result = await run(dependencies)
    expect(result.recovery).toMatchObject({ repairAttempts: 2, repairedQuestionCount: 1 })
    expect(result.data.pedagogyReview.items[1].repairCount).toBe(2)
    expect(dependencies.requestRepairs.mock.calls[1][0].repairs[0].reason).toContain('重复')
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(2)
    expect(dependencies.requestAudit.mock.calls[1][0].candidates).toHaveLength(1)
  })

  it('repairs an un-auditable no-op source before asking for any judgment of that item', async () => {
    const data = exercise(), dependencies = deps()
    data.questions[0] = { ...data.questions[0], type: 'rewrite', options: [], prompt: "Mettez à l’imparfait : « Je lisais un livre. »", answer: 'Je lisais un livre.', acceptableAnswers: ['Je lisais un livre.'] }
    dependencies.requestRepairs.mockImplementation(async (request) => {
      const updated = structuredClone(request.exercise)
      updated.questions[0].prompt = `${cue} Mettez à l’imparfait : « Je lis un livre. »`
      return { exercise: updated, acceptedIds: [updated.questions[0].id], failures: new Map() }
    })
    const result = await run(dependencies, { exercise: data })
    expect(result.data.pedagogyReview.items[0].origin).toBe('repaired')
    expect(dependencies.requestRepairs.mock.calls[0][0].repairs[0].code).toBe('NO_TRANSFORMATION')
    expect(dependencies.requestAudit.mock.calls[0][0].candidates.map((candidate) => candidate.questionId)).toEqual(['b1-final-2', 'b1-final-3'])
  })

  it('does not count a failed targeted merge or only non-pedagogical metadata changes as a repair', async () => {
    const dependencies = deps()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => { const response = answer(candidates); response.audits[0].demand.assessedBand = 2; return response })
    dependencies.requestRepairs.mockImplementation(async (request) => {
      const result = fix(request)
      if (request.attempt === 1) result.failures.set(request.repairs[0].id, 'merge rejected')
      else { result.exercise.questions[0] = { ...request.exercise.questions[0], displayNote: 'metadata only' } }
      return result
    })
    await expect(run(dependencies)).rejects.toMatchObject({ code: 'PEDAGOGY_REPAIR_EXHAUSTED' })
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(1)
    expect(dependencies.requestRepairs.mock.calls[2][0].exercise.questions[0]).toEqual(exercise().questions[0])
    expect(dependencies.requestRepairs.mock.calls[1][0].repairs[0].reason).toContain('merge rejected')
    expect(dependencies.requestRepairs.mock.calls[2][0].repairs[0].reason).toContain('新的教学候选哈希')
  })

  it('keeps a snapshot of the unit and caller data across asynchronous injected effects', async () => {
    const activeUnit = structuredClone(unit), data = exercise(), dependencies = deps()
    dependencies.requestAudit.mockImplementation(async (request) => {
      activeUnit.level = 'A1'; data.questions[0].answer = 'user changed external object'
      const response = answer(request.candidates)
      request.candidates[0].question.answer = 'injected mutation'
      request.unit.level = 'A2'
      return response
    })
    const result = await run(dependencies, { unit: activeUnit, exercise: data })
    expect(result.data.questions[0].answer).toBe('cuisinait')
    expect(result.data.pedagogyReview.items).toHaveLength(3)
  })

  it('does not convert an ordinary network failure into a content repair request', async () => {
    const dependencies = deps(), error = Object.assign(new Error('Network unavailable'), { code: 'ECONNRESET' })
    dependencies.requestAudit.mockRejectedValue(error)
    await expect(run(dependencies)).rejects.toBe(error)
    expect(dependencies.requestRepairs).not.toHaveBeenCalled()
  })

  it('requires audit of local-bank content and does not reuse an old audit after that item is rewritten', async () => {
    const data = exercise(), dependencies = deps()
    data.questions[1].id = 'local-bank-w21-extra-1'
    const old = prepareExercisePedagogyAudit(data.questions, unit).candidates
    data.pedagogyReview = { items: old.map((candidate) => ({ audit: audit(candidate) })) }
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => {
      const response = answer(candidates)
      if (dependencies.requestAudit.mock.calls.length === 1) response.audits[1].demand.assessedBand = 2
      if (dependencies.requestAudit.mock.calls.length === 2) response.audits[0] = audit(old[1])
      return response
    })
    const result = await run(dependencies, { exercise: data, localReplacementIds: [data.questions[1].id, data.questions[2].id] })
    expect(dependencies.requestAudit).toHaveBeenCalledTimes(3)
    expect(result.localReplacementsRetained).toBe(1)
    expect(result.data.pedagogyReview.items[1]).toMatchObject({ origin: 'repaired', repairCount: 1 })
    expect(result.data.pedagogyReview.items[2].origin).toBe('local-bank')
    expect(dependencies.requestAudit.mock.calls[2][0].protocolFeedback[0].code).toBe('CANDIDATE_HASH_MISMATCH')
  })

  it.each(['audit', 'repair', 'progress'])('propagates cancellation during %s and returns no partial group', async (phase) => {
    const controller = new AbortController(), dependencies = deps()
    dependencies.requestAudit.mockImplementation(async (request) => {
      expect(request.signal.aborted).toBe(false)
      const response = answer(request.candidates)
      if (phase === 'audit') { controller.abort(); expect(request.signal.aborted).toBe(true) }
      if (phase === 'repair') response.audits[0].demand.assessedBand = 2
      return response
    })
    dependencies.requestRepairs.mockImplementation(async (request) => { expect(request.signal.aborted).toBe(false); controller.abort(); expect(request.signal.aborted).toBe(true); return fix(request) })
    await expect(run(dependencies, { signal: controller.signal, onProgress: () => { if (phase === 'progress') controller.abort() } })).rejects.toMatchObject({ name: 'AbortError' })
    if (phase === 'progress') expect(dependencies.requestAudit).not.toHaveBeenCalled()
    else expect(dependencies.requestAudit).toHaveBeenCalledTimes(1)
  })

  it('rejects repair mutation of an already passed item even when the dependency mutates its argument', async () => {
    const dependencies = deps(), original = exercise()
    dependencies.requestAudit.mockImplementation(async ({ candidates }) => { const response = answer(candidates); response.audits[1].demand.assessedBand = 2; return response })
    dependencies.requestRepairs.mockImplementation(async (request) => { request.exercise.questions[0].answer = 'a cuisiné'; return fix(request) })
    await expect(run(dependencies, { exercise: original })).rejects.toMatchObject({ code: 'PEDAGOGY_REPAIR_SCOPE_VIOLATION' })
    expect(original).toEqual(exercise())
  })

  it.each([['b1-final-1', 'b1-final-1'], ['not-in-this-set']])('rejects untrustworthy local replacement metadata %j', async (localReplacementIds) => {
    const dependencies = deps()
    await expect(run(dependencies, { localReplacementIds })).rejects.toMatchObject({ code: 'PEDAGOGY_INPUT_INVALID' })
    expect(dependencies.requestAudit).not.toHaveBeenCalled()
  })
})
