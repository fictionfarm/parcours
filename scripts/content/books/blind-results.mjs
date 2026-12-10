import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJson, noSymlinks } from './storage.mjs'
import { classifyAnswerType, compareAnswer, groupItems, aggregateStatus, resultSummary } from './answer-rules.mjs'

export const BLIND_VERSION = 3

export function classifyResult(exercise, completion, { failureReason = null, answerClassification = classifyAnswerType(exercise) } = {}) {
  const a = exercise.itemAlignment, type = { ...classifyAnswerType(exercise), ...answerClassification }, choice = completion?.choices?.[0]
  let reason = failureReason, data
  if (!reason && type.needsImage) reason = 'needs-image'
  if (!reason && exercise.kind === 'free') reason = 'free-expression'
  if (!reason && a?.status !== 'items-aligned') reason = 'items-not-aligned'
  if (!reason && (choice?.finish_reason !== 'stop' || choice.message?.refusal)) reason = 'model-refusal-or-incomplete'
  if (!reason) {
    try { data = JSON.parse(choice.message.content) } catch { reason = 'invalid-json' }
    if (!reason && data?.status !== 'answered') reason = typeof data?.reason === 'string' ? data.reason : 'model-unclear'
    if (!reason && !Array.isArray(data?.answers)) reason = 'invalid-answers'
  }
  const comparisons = (a?.units ?? []).map((u) => {
    const found = Array.isArray(data?.answers) ? data.answers.filter((answer) => answer?.id === u.id) : []
    const answer = found[0], invalid = found.length !== 1 || typeof answer?.answer !== 'string' || !answer.answer.trim() || answer.status === 'unclear'
    const actual = typeof answer?.answer === 'string' ? answer.answer : null
    return { id: u.id, item: u.item, blank: u.blank ?? null, expected: u.answer, actual,
      ...(reason || invalid ? { status: 'unclear', reason: reason ?? 'missing-duplicate-or-invalid-item' }
        : compareAnswer(u.answer, actual, { instruction: a.instruction, kind: exercise.kind, itemText: a.items?.find((i) => i.n === u.item)?.text ?? '' })) }
  })
  const items = groupItems(comparisons, a ?? {}, type.answerType, type.needsImage)
  return { ...type, status: aggregateStatus(items), ...(reason ? { reason } : {}), comparisons, items,
    closeAccents: comparisons.filter((c) => c.status === 'close-accent').map((c) => c.id),
    unexpectedIds: Array.isArray(data?.answers) ? data.answers.filter((answer) => !(a?.units ?? []).some((u) => u.id === answer?.id)).map((answer) => answer?.id ?? null) : [] }
}

export function exerciseFromRecord(record) {
  return { kind: record.question.kind, itemAlignment: { ...record.question, status: 'items-aligned', units: record.expected } }
}

export function scoreRecord(record, { answerClassification } = {}) {
  // Legacy batches did not retain finish_reason. Preserve known refusal,
  // truncation and request failure instead of promoting a partial model return.
  const failures = ['model-refusal-or-incomplete', 'request-failed', 'credential-missing', 'interrupted-request-usage-unknown', 'items-not-aligned']
  const failureReason = record.status === 'in-flight' ? 'interrupted-request-usage-unknown' : failures.includes(record.reason) ? record.reason : null
  return classifyResult(exerciseFromRecord(record), { choices: [{ finish_reason: record.finishReason ?? 'stop',
    message: { content: record.modelText, refusal: record.refusal } }] }, { failureReason, answerClassification })
}

export function refreshResults(state) {
  state.statistics = resultSummary(state.results)
  state.items = state.results.flatMap((r) => (r.items ?? []).map((i) => ({ ...i, exerciseId: r.exerciseId, answerType: r.answerType,
    sourceRef: r.sourceRef, images: r.images, question: r.question })))
  state.openExercises = state.results.filter((r) => r.answerType === 'open').map((r) => ({ exerciseId: r.exerciseId,
    instruction: r.question.instruction, reasons: r.answerTypeReasons, longestAnswerWords: r.longestAnswerWords, images: r.images }))
  state.needsImageExercises = state.results.filter((r) => r.needsImage).map((r) => ({ exerciseId: r.exerciseId,
    instruction: r.question.instruction, reasons: r.needsImageReasons, items: r.needsImageItems, images: r.images }))
  return state
}

const mdText = (text) => String(text).replace(/[<>]/gu, (s) => s === '<' ? '&lt;' : '&gt;')
export function disagreementsMarkdown(state) {
  const lines = [`# ${state.book} · closed 小题不一致清单`, '', `批次：${state.batch}；待审 ${state.statistics.closedItems.disagree} 小题。`, '',
    '只列 closed / disagree 小题。open、needsImage、close-accent、unclear 保留在 JSON；open / needsImage 指令见 summary.md。',
    'closed、无需图片且小题 agree 才是以后入库候选；本轮不建题库、不提升准确度。disagree 是规则比对不一致，仍须看图审核。', '']
  for (const item of state.items.filter((i) => i.answerType === 'closed' && !i.needsImage && i.status === 'disagree')) {
    const r = state.results.find((r) => r.exerciseId === item.exerciseId)
    lines.push(`## ${r.exerciseId} · 小题 ${item.id}`, '',
      ...r.images.flatMap((p) => [`页面图：${p}`, '', `![原页](<${p}>)`, '']),
      `指令：${mdText(r.question.instruction)}`, '',
      ...r.question.context.map((text) => `背景：${mdText(text)}`), ...r.question.choices.map((text) => `选项：${mdText(text)}`), ...r.question.examples.map((text) => `范例：${mdText(text)}`), '',
      '整道题上下文：', ...r.question.items.map((i) => `${i.n}. ${mdText(i.text)}`), '',
      ...item.comparisons.map((c) => `- ${c.id} · ${c.status}；答案册：${mdText(c.expected)}；模型：${mdText(c.actual)}`), '')
  }
  if (!state.items.some((i) => i.answerType === 'closed' && !i.needsImage && i.status === 'disagree')) lines.push('本批没有 closed / disagree 小题。', '')
  return lines.join('\n')
}

export function summaryMarkdown(state) {
  const stats = state.statistics, rate = (n) => n === null ? '无分母' : `${(n * 100).toFixed(1)}%`
  const lines = [`# ${state.book} · 盲做比对汇总`, '', `批次：${state.batch}`, '',
    `本批 ${stats.exercises.total} 道练习：closed ${stats.exercises.closed}，open ${stats.exercises.open}；needsImage ${stats.exercises.needsImage}（可与 open 重叠）。`, '',
    '| closed 小题 | 数量 |', '| --- | ---: |',
    ...['total', 'agree', 'close-accent', 'disagree', 'unclear'].map((s) => `| ${s} | ${stats.closedItems[s]} |`), '',
    `一致率：${rate(stats.closedItems.agreeRate)}；入库候选 ${stats.candidates} 小题（未入库）。`, '',
    `${state.rescore ? '历史' : '本批'}请求：${state.usage?.requests ?? '未知'}；用量与费用估算保留在 JSON。`, '',
    '小题一致率 = 无需图片的 closed / agree 小题数 ÷ 无需图片的 closed 全部小题数（含 unclear、close-accent）；多空按所属小题合并。needsImage 整题不参与文字盲做和自动判分。', '']
  if (state.rescore) {
    const { before, after, sourceStatistics, previouslyRetainedClosedItems } = state.rescore.comparison
    if (sourceStatistics) lines.push('## 来源轮次 → 本轮（各轮原口径）', '',
      `closed 小题：${sourceStatistics.closedItems.agree}/${sourceStatistics.closedItems.total}（${rate(sourceStatistics.closedItems.agreeRate)}） → ${after.closedItems.agree}/${after.closedItems.total}（${rate(after.closedItems.agreeRate)}）；分类及排除图片后分母可能变化。`, '')
    lines.push('## 同口径比较（均按本轮分类与图片排除）', '', '| 一致数量口径 | 改前 | 改后 |', '| --- | ---: | ---: |',
      `| 全部整题 | ${before.exercises.agree} | ${after.exercises.agree} |`,
      `| 全部小题 | ${before.items.agree} | ${after.items.agree} |`,
      `| closed 小题 | ${before.closedItems.agree} | ${after.closedItems.agree} |`,
      `| closed 小题一致率 | ${rate(before.closedItems.agreeRate)} | ${rate(after.closedItems.agreeRate)} |`, '',
      `旧的整题门槛能留下 ${previouslyRetainedClosedItems} 个 closed 小题；新规则留下 ${after.candidates} 个候选。`, '',
      state.rescore.note, '', '本次新请求：0；费用：0。', '')
  }
  lines.push('## 本批 open 指令', '', ...state.openExercises.map((r) => `- ${r.exerciseId}：${mdText(r.instruction)}；${r.reasons.join(', ')}；最长答案 ${r.longestAnswerWords} 词`), '')
  lines.push('## 本批 needsImage 指令', '', ...state.needsImageExercises.map((r) => `- ${r.exerciseId}：${mdText(r.instruction)}；${r.reasons.join(', ')}；无文字小题 ${r.items.join(', ') || '无'}`), '')
  if (state.answerTypes) lines.push('## 全书题型（含未对齐、未盲做）', '', `closed ${state.answerTypes.closed}；open ${state.answerTypes.open}；needsImage ${state.answerTypes.needsImage}（可重叠）`, '',
    ...state.answerTypes.openExercises.map((r) => `- ${r.exerciseId}：${mdText(r.instruction)}；${r.answerTypeReasons.join(', ')}；最长答案 ${r.longestAnswerWords} 词`), '',
    '## 全书 needsImage 指令（含未对齐、未盲做）', '',
    ...state.answerTypes.needsImageExercises.map((r) => `- ${r.exerciseId}：${mdText(r.instruction)}；${r.needsImageReasons.join(', ')}；无文字小题 ${r.needsImageItems.join(', ') || '无'}`), '')
  return lines.join('\n')
}

export async function saveReports(output, state) {
  refreshResults(state)
  await writeJson(join(output, 'blind-check.json'), state)
  for (const [name, content] of [['disagreements.md', disagreementsMarkdown(state)], ['summary.md', summaryMarkdown(state)]]) {
    const path = join(output, name); await noSymlinks(path, { missing: true }); await writeFile(path, content)
  }
}

