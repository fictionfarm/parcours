import { isExercisePedagogyAuditApplicable, prepareExercisePedagogyAudit, validateExercisePedagogyAudit } from './exercisePedagogyAudit.mjs'
import { exercisePedagogyRubric } from './exercisePedagogyRubrics.mjs'

const copy = (value) => structuredClone(value)
const chunks = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
const staticMetadata = new Set(['fingerprint', 'qualityStatus', 'qualityIssues', 'replacementType', 'replacementDifficulty'])
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  return value
}
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
const content = (question) => Object.fromEntries(Object.entries(question).filter(([key]) => !staticMetadata.has(key)))
function fail(code, message, findings = []) {
  const error = new Error(message)
  error.code = code
  error.findings = copy(findings)
  throw error
}
function checkAbort(signal) {
  if (!signal?.aborted) return
  const error = new Error('练习审校已取消。')
  error.name = 'AbortError'
  error.code = 'ABORT_ERR'
  throw error
}
function questionIds(exercise) {
  if (!exercise || !Array.isArray(exercise.questions)) fail('PEDAGOGY_INPUT_INVALID', '题组缺少 questions。')
  const ids = exercise.questions.map((question) => question?.id)
  if (ids.some((id) => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) fail('PEDAGOGY_INPUT_INVALID', '题号必须非空且唯一。')
  return ids
}
const cacheKey = (candidate) => `${candidate.questionId}:${candidate.candidateHash}`

/** Pure orchestration: the caller supplies all inspection and network effects. */
export async function runExercisePedagogyWorkflow(input, dependencies) {
  const { model, onProgress } = input
  const controller = new AbortController()
  const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal
  const unit = copy(input.unit)
  const { inspect, requestAudit, requestRepairs, now = () => new Date(), auditConcurrency = 1, repairConcurrency = 1 } = dependencies
  checkAbort(signal)
  if (!isExercisePedagogyAuditApplicable(unit)) fail('PEDAGOGY_NOT_APPLICABLE', '当前课程不属于已支持的 B1 叙事或 B2 单课语法审校范围。')
  if (![inspect, requestAudit, requestRepairs, now].every((value) => typeof value === 'function') || typeof model !== 'string' || !model.trim()) fail('PEDAGOGY_INPUT_INVALID', '审校依赖与模型标识不完整。')
  if (![1, 2].includes(auditConcurrency)) fail('PEDAGOGY_INPUT_INVALID', '审核并发必须为一批或两批。')
  if (![1, 2].includes(repairConcurrency)) fail('PEDAGOGY_INPUT_INVALID', '修复并发必须为一批或两批。')
  const ids = questionIds(input.exercise)
  if (ids.length < 3 || ids.length > 75) fail('PEDAGOGY_INPUT_INVALID', '审校题组必须包含 3–75 道题。')
  const localIds = input.localReplacementIds ?? []
  if (!Array.isArray(localIds) || new Set(localIds).size !== localIds.length || localIds.some((id) => !ids.includes(id))) fail('PEDAGOGY_INPUT_INVALID', '本地替题标识必须唯一且属于当前题组。')
  const localSet = new Set(localIds), indexById = new Map(ids.map((id, index) => [id, index]))
  const slots = Object.freeze(input.exercise.questions.map((question) => Object.freeze({ id: question.id, requiredType: question.type, requiredDifficulty: question.difficulty })))
  if (slots.some((slot) => !['multiple-choice', 'fill-blank', 'rewrite'].includes(slot.requiredType) || !Number.isInteger(slot.requiredDifficulty) || slot.requiredDifficulty < 1 || slot.requiredDifficulty > 5)) fail('PEDAGOGY_SLOT_CONTRACT_INVALID', '输入题组必须先确定有效题型与难度；审校阶段不重新分配题位。')
  let exercise = copy(input.exercise), repairAttempts = 0
  const auditCache = new Map(), semanticFailures = new Map(), repairFailures = new Map(), repairCounts = new Map(ids.map((id) => [id, 0]))
  let currentCandidates = new Map(), currentRepairs = new Map()
  let reviewBatchIndex = 1, reviewBatchCount = 1, reviewCompletedBatches = 0

  function inspectCurrent() {
    checkAbort(signal)
    const result = inspect(copy(exercise), copy(unit))
    if (!result || result.then || !Array.isArray(result.repairs) || !same(questionIds(result.exercise), ids)) fail('PEDAGOGY_INSPECTION_INVALID', '静态检查必须同步保留题号、顺序与数量。')
    for (const [index, question] of result.exercise.questions.entries()) {
      const slot = slots[index]
      if (question.type !== slot.requiredType || question.difficulty !== slot.requiredDifficulty) fail('PEDAGOGY_SLOT_CONTRACT_INVALID', '静态检查改变了输入最终题型或难度；审校阶段不重新分配题位。', [{ ...slot, index, code: 'SLOT_MISMATCH', scope: 'candidate', reason: '静态规范化后的题型或难度与输入最终合同不同。' }])
    }
    for (const repair of result.repairs) {
      if (indexById.get(repair.id) !== repair.index) fail('PEDAGOGY_INSPECTION_INVALID', '静态修复要求与题位不一致。')
      const slot = slots[repair.index]
      if (repair.requiredType !== slot.requiredType || repair.requiredDifficulty !== slot.requiredDifficulty) fail('PEDAGOGY_SLOT_CONTRACT_INVALID', '静态修复要求改变了输入最终题型或难度；审校阶段不重新分配题位。', [{ ...slot, index: repair.index, code: 'SLOT_MISMATCH', scope: 'candidate', reason: '静态修复要求与输入最终合同不同。' }])
    }
    exercise = copy(result.exercise)
    const candidates = [], repairs = result.repairs.map(bindRepair)
    for (let offset = 0; offset < ids.length; offset += 25) {
      const prepared = prepareExercisePedagogyAudit(exercise.questions.slice(offset, offset + 25), unit, slots.slice(offset, offset + 25))
      candidates.push(...prepared.candidates.map((candidate) => ({ ...candidate, index: candidate.index + offset })))
      repairs.push(...prepared.repairs.map((repair) => bindRepair({ ...repair, index: repair.index + offset })))
    }
    currentCandidates = new Map(candidates.map((candidate) => [candidate.questionId, candidate]))
    currentRepairs = new Map()
    repairs.forEach(addRepair)
    for (const [id, rejected] of semanticFailures) {
      if (currentCandidates.get(id)?.candidateHash === rejected.hash) rejected.findings.forEach(addRepair)
      else semanticFailures.delete(id)
    }
    for (const [id, failure] of repairFailures) if (currentRepairs.has(id)) addRepair(failure)
    for (const id of currentRepairs.keys()) {
      const candidate = currentCandidates.get(id)
      if (candidate) auditCache.delete(cacheKey(candidate))
    }
  }
  function bindRepair(repair) {
    const index = indexById.get(repair.id)
    return { ...copy(repair), ...slots[index], index, scope: 'candidate' }
  }
  function addRepair(repair) {
    const bound = bindRepair(repair)
    const existing = currentRepairs.get(bound.id)
    if (!existing) currentRepairs.set(bound.id, { ...bound, reasons: [bound.reason], findings: [bound] })
    else {
      if (!existing.reasons.includes(bound.reason)) existing.reasons.push(bound.reason)
      existing.findings.push(bound)
      existing.reason = existing.reasons.join('；')
    }
  }
  function rememberRepair(repair) {
    addRepair(repair)
    const stored = semanticFailures.get(repair.id)
    if (stored?.hash === repair.candidateHash) stored.findings.push(copy(repair))
    else semanticFailures.set(repair.id, { hash: repair.candidateHash, findings: [copy(repair)] })
  }
  function passedCount() {
    return [...currentCandidates.values()].filter((candidate) => !currentRepairs.has(candidate.questionId) && auditCache.has(cacheKey(candidate))).length
  }
  function progress(stage, repairQuestions) {
    checkAbort(signal)
    onProgress?.({ stage, completedQuestions: passedCount(), totalQuestions: ids.length, batchIndex: 1, batchCount: 1,
      reviewedQuestions: passedCount(), reviewTotal: ids.length, reviewBatchIndex, reviewBatchCount, reviewCompletedBatches, ...(repairQuestions === undefined ? {} : { repairQuestions }) })
    checkAbort(signal)
  }
  async function auditBatch(initialCandidates, stage) {
    let candidates = initialCandidates, protocolFeedback = []
    for (let attempt = 1; attempt <= 2; attempt++) {
      progress(stage)
      let result
      try {
        const response = await requestAudit({ candidates: copy(candidates), unit: copy(unit), protocolFeedback: copy(protocolFeedback), attempt, signal })
        checkAbort(signal)
        result = validateExercisePedagogyAudit({ schemaVersion: 1, applicable: true, candidates, repairs: [] }, response)
      } catch (error) {
        checkAbort(signal)
        if (error?.code !== 'PEDAGOGY_PROTOCOL_RESPONSE') throw error
        result = { accepted: [], repairs: [], uncertain: [], protocolErrors: candidates.map((candidate) => ({ ...candidate.slot, index: candidate.index, candidateHash: candidate.candidateHash, scope: 'batch', code: 'SCHEMA_INVALID', reason: '审核响应不是可验证的协议 JSON；请重审原候选。' })) }
      }
      for (const audit of result.accepted) auditCache.set(`${audit.questionId}:${audit.candidateHash}`, copy(audit))
      result.repairs.forEach(rememberRepair)
      protocolFeedback = [...result.protocolErrors, ...result.uncertain]
      if (!protocolFeedback.length) return
      if (attempt === 2) {
        if (result.protocolErrors.length) fail('PEDAGOGY_PROTOCOL_EXHAUSTED', '同一候选经过两次审核仍存在协议或证据绑定问题，题组未交付。', protocolFeedback)
        // Valid uncertainty is not proof of a defect or a pass. After the same
        // candidate's bounded re-review, request a new task in its original slot.
        // The normal three-round repair budget and new-hash audit still apply.
        for (const id of new Set(result.uncertain.map((finding) => finding.id))) {
          const findings = result.uncertain.filter((finding) => finding.id === id)
          rememberRepair({ ...findings[0], code: 'SEMANTIC_UNCERTAINTY_REDESIGN', uncertainties: copy(findings),
            reason: `同一候选经过两次审核，语义仍未能可靠确认；这不证明原题错误，也不能交付。请在原题号、题型、难度和课内范围内重新设计本题，避开未确认的表达关系，保留真实学习要求；新候选及所有接受变体必须重新完整审核，不能只更换标签或宣称通过。未确认之处：${[...new Set(findings.map((finding) => finding.reason))].join('；')}` })
        }
        return
      }
      const retryAll = protocolFeedback.some((finding) => finding.scope === 'batch')
      const retryIds = new Set(protocolFeedback.map((finding) => finding.id))
      candidates = candidates.filter((candidate) => retryAll || retryIds.has(candidate.questionId))
    }
  }
  async function repairBatch(repairs) {
    checkAbort(signal)
    const before = copy(exercise), assigned = new Set(repairs.map((repair) => repair.id))
    const result = await requestRepairs({ exercise: copy(before), repairs: copy(repairs), unit: copy(unit), attempt: repairAttempts, signal })
    checkAbort(signal)
    if (!result || !Array.isArray(result.acceptedIds) || !(result.failures instanceof Map) || new Set(result.acceptedIds).size !== result.acceptedIds.length || [...result.acceptedIds, ...result.failures.keys()].some((id) => !assigned.has(id))) fail('PEDAGOGY_REPAIR_CONTRACT_INVALID', '定向修复返回了未分配题号或无效结果。', repairs)
    const after = result.exercise
    if (!after || !Array.isArray(after.questions) || after.questions.length !== ids.length) fail('PEDAGOGY_REPAIR_CONTRACT_INVALID', '定向修复改变了题组数量。', repairs)
    const { questions: beforeQuestions, ...beforeMetadata } = before
    const { questions: afterQuestions, ...afterMetadata } = after
    if (!same(beforeMetadata, afterMetadata)) fail('PEDAGOGY_REPAIR_SCOPE_VIOLATION', '定向修复越权修改了题组元信息。', repairs)
    for (let index = 0; index < ids.length; index++) {
      if (!assigned.has(ids[index]) && !same(content(beforeQuestions[index]), content(afterQuestions[index] ?? {}))) fail('PEDAGOGY_REPAIR_SCOPE_VIOLATION', '定向修复越权修改了其他题目。', repairs)
    }
    const accepted = new Set(result.acceptedIds)
    for (const repair of repairs) {
      const index = repair.index, next = after.questions[index], slot = slots[index]
      const rejected = (code, reason) => repairFailures.set(repair.id, { ...slot, index, code, reason })
      if (!accepted.has(repair.id) || result.failures.has(repair.id)) {
        const detail = result.failures.get(repair.id)
        rejected('REPAIR_NOT_ACCEPTED', `本轮定向合并未接受此题${typeof detail === 'string' ? `：${detail}` : '。'}`)
        continue
      }
      if (next?.id !== slot.id || next.type !== slot.requiredType || next.difficulty !== slot.requiredDifficulty) {
        rejected('REPAIR_SLOT_MISMATCH', '修复结果改变了原题号、题型或难度合同；旧候选保留。')
        continue
      }
      if (same(content(before.questions[index]), content(next))) {
        rejected('REPAIR_UNCHANGED', '修复没有改变教学内容；旧候选保留。')
        continue
      }
      if (repair.code === 'SEMANTIC_UNCERTAINTY_REDESIGN' && ['prompt', 'answer', 'acceptableAnswers', 'options'].every((key) => same(before.questions[index][key], next[key]))) {
        rejected('REPAIR_UNCHANGED', '未重新设计可见任务或接受答案，仅修改说明不能解除语义不确定；旧候选保留。')
        continue
      }
      const previousCandidate = currentCandidates.get(repair.id)
      const nextCandidate = prepareExercisePedagogyAudit([next], unit, [slot]).candidates[0]
      if (previousCandidate && nextCandidate?.candidateHash === previousCandidate.candidateHash) {
        rejected('REPAIR_UNCHANGED', '修复未产生新的教学候选哈希；旧候选保留。')
        continue
      }
      exercise.questions[index] = copy(next)
      repairCounts.set(repair.id, repairCounts.get(repair.id) + 1)
      repairFailures.delete(repair.id)
    }
  }

  while (true) {
    inspectCurrent()
    const pending = [...currentCandidates.values()].filter((candidate) => !currentRepairs.has(candidate.questionId) && !auditCache.has(cacheKey(candidate)))
    const batches = chunks(pending, 5)
    reviewBatchCount = Math.max(1, batches.length); reviewBatchIndex = 1; reviewCompletedBatches = 0
    const stage = repairAttempts ? 'rechecking' : 'reviewing'
    // Fixed snapshots are independent. Repairs wait for the whole review pass;
    // final records remain in slot order even when batches finish out of order.
    let nextBatch = 0, failed = false, firstError
    async function worker() {
      while (!failed && nextBatch < batches.length) {
        const batch = batches[nextBatch++]
        try {
          checkAbort(signal)
          await auditBatch(batch, stage)
          reviewCompletedBatches++
          reviewBatchIndex = Math.min(reviewCompletedBatches + 1, reviewBatchCount)
          progress(stage)
        } catch (error) {
          if (!failed) {
            failed = true
            firstError = error
            controller.abort(error)
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(auditConcurrency, batches.length) }, worker))
    if (failed) throw firstError
    if (!currentRepairs.size) {
      if (passedCount() !== ids.length) fail('PEDAGOGY_INCOMPLETE', '仍有题目没有当前版本的完整审核，题组未交付。')
      checkAbort(signal)
      const date = new Date(now())
      if (Number.isNaN(date.getTime())) fail('PEDAGOGY_INPUT_INVALID', '审校完成时间无效。')
      const items = slots.map((slot) => {
        const repairCount = repairCounts.get(slot.id)
        return { slot: copy(slot), origin: repairCount ? 'repaired' : localSet.has(slot.id) ? 'local-bank' : 'generated', repairCount, audit: copy(auditCache.get(cacheKey(currentCandidates.get(slot.id)))) }
      })
      return { data: { ...copy(exercise), pedagogyReview: { schemaVersion: 1, rubric: exercisePedagogyRubric(unit), model, reviewedAt: date.toISOString(), items } },
        recovery: { repairAttempts, repairedQuestionCount: items.filter((item) => item.repairCount > 0).length, localReplacementRequired: 0 },
        localReplacementsRetained: items.filter((item) => item.origin === 'local-bank').length }
    }
    if (repairAttempts === 3) fail('PEDAGOGY_REPAIR_EXHAUSTED', '三轮定向修复后仍有题目未通过可靠性确认或原题位检查，题组未交付。', [...currentRepairs.values()])
    repairAttempts++
    const repairs = [...currentRepairs.values()].sort((left, right) => left.index - right.index)
    const repairBatches = chunks(repairs, 8)
    let nextRepairBatch = 0, repairFailed = false, repairError
    // Each batch owns disjoint slots. Validate its response against its own
    // snapshot and merge only those slots; inspect the entire merged round
    // before any new audit, including duplicates created by parallel authors.
    async function repairWorker() {
      while (!repairFailed && nextRepairBatch < repairBatches.length) {
        const batch = repairBatches[nextRepairBatch++]
        try {
          checkAbort(signal)
          progress('repairing', repairs.length)
          await repairBatch(batch)
        } catch (error) {
          if (!repairFailed) {
            repairFailed = true
            repairError = error
            controller.abort(error)
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(repairConcurrency, repairBatches.length) }, repairWorker))
    if (repairFailed) throw repairError
  }
}
