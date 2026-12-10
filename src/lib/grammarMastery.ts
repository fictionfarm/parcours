import type { GrammarRecord } from '@/types/domain'
import { calendarDaysBetween, isValidLocalISODate, toLocalISODate } from '@/lib/dates'

export interface GrammarMasteryResult {
  mastered: boolean
  controlledAccuracy: number
  reasons: string[]
}

export function normalizeGrammarLines(lines: string[]): string[] {
  return lines.map((line) => line.trim()).filter(Boolean)
}

export function grammarEvidenceErrors(record: GrammarRecord, today = toLocalISODate()): string[] {
  const errors: string[] = []
  if (!Number.isInteger(record.controlledCorrect) || !Number.isInteger(record.controlledTotal) || record.controlledCorrect < 0 || record.controlledTotal < 0 || record.controlledCorrect > record.controlledTotal) {
    errors.push('控制练习分数必须是非负整数，且正确数不能超过总题数')
  }
  if (!Number.isInteger(record.writingUsageCount) || record.writingUsageCount < 0) errors.push('写作使用次数必须是非负整数')
  if (record.transformations.some((line) => !line.trim()) || record.personalExamples.some((line) => !line.trim())) {
    errors.push('转换和例句不能包含空白证据行')
  }
  if (record.retestScore !== undefined && (!Number.isFinite(record.retestScore) || record.retestScore < 0 || record.retestScore > 1)) {
    errors.push('复测正确率必须在 0–100% 之间')
  }
  for (const [label, value] of [['首次完成日', record.firstCompletedAt], ['复测日', record.retestAt]] as const) {
    if (value && !isValidLocalISODate(value)) errors.push(`${label}不是有效日历日期`)
    else if (value && value > today) errors.push(`${label}不能晚于今天`)
  }
  if (record.retestAt && !record.firstCompletedAt) errors.push('填写复测日前必须先填写首次完成日')
  if (record.firstCompletedAt && record.retestAt && isValidLocalISODate(record.firstCompletedAt) && isValidLocalISODate(record.retestAt) && record.retestAt < record.firstCompletedAt) {
    errors.push('复测日不能早于首次完成日')
  }
  return errors
}

export function evaluateGrammarMastery(record: GrammarRecord, today = toLocalISODate()): GrammarMasteryResult {
  const evidenceErrors = grammarEvidenceErrors(record, today)
  const controlledAccuracy = evidenceErrors.some((reason) => reason.startsWith('控制练习')) || record.controlledTotal === 0
    ? 0
    : record.controlledCorrect / record.controlledTotal
  const reasons: string[] = []

  if (!record.rule.trim()) reasons.push('缺少一句话规则')
  if (!record.contrast.trim()) reasons.push('缺少相近结构对比')
  if (record.controlledTotal < 20 || controlledAccuracy < 0.9) reasons.push('控制练习未达到 20 题与 90%')
  if (normalizeGrammarLines(record.transformations).length < 10) reasons.push('句子转换不足 10 个')
  if (normalizeGrammarLines(record.personalExamples).length < 5) reasons.push('个人例句不足 5 个')
  if (record.writingUsageCount < 3 || !record.writingVerified) reasons.push('写作使用证据不足')
  if (!record.rationale.trim()) reasons.push('缺少选用理由')
  if (!record.firstCompletedAt || !record.retestAt || !isValidLocalISODate(record.firstCompletedAt) || !isValidLocalISODate(record.retestAt) || record.retestAt > today || calendarDaysBetween(record.firstCompletedAt, record.retestAt) < 14) {
    reasons.push('复测未间隔至少 14 天')
  }
  if (record.retestScore === undefined || record.retestScore < 0.85) reasons.push('复测未达到 85%')
  reasons.push(...evidenceErrors)

  return { mastered: reasons.length === 0, controlledAccuracy, reasons: [...new Set(reasons)] }
}
