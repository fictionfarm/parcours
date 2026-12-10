import { classifyAnswerType } from './answer-rules.mjs'
import { normalized } from './parsers.mjs'
import { chapterForPage } from '../../../server/books/schema.mjs'

export const CAUSES = {
  example: '范例待确认，但编号可能完整对应',
  'item-counts': '题面编号或题目条数与答案不一致',
  'missing-blanks': 'OCR 漏空位或独立答题横线未归属',
  'blank-counts': '多空数量或顺序与答案段不一致',
  'answer-unsplit': '答案未分条或串行，不能直接分配',
  structure: '跨栏、正文归属或重复编号不明确',
  overlap: '横线与 OCR 文字重叠，字符位置不明',
  table: '表格、分类或字谜的二维结构丢失',
  'answer-key': '答案整题缺失或重复，可能为练习编号误识别',
  'no-items': '未识别出可用小题文字',
  other: '开放题或其他缺文问题',
}
export function alignmentCause(exercise) {
  const a = exercise.itemAlignment, r = a.reasons, ins = normalized(exercise.instruction)
  if (!a.items.length) return 'no-items'
  if (r.includes('answer-key-missing') || r.includes('duplicate-answer-key')) return 'answer-key'
  if (/\b(tableau|colonnes|croises|horizontalement|verticalement|arbre|classez|classement)\b/u.test(ins)) return 'table'
  if (r.includes('exercise-structure-ambiguous') || r.includes('duplicate-item-number')) return 'structure'
  if (r.includes('example-unconfirmed')) return 'example'
  if (r.includes('underline-position-ambiguous')) return 'overlap'
  if (r.includes('blanks-not-recognized')) return 'missing-blanks'
  if (r.includes('different-blank-counts')) return 'blank-counts'
  if (r.includes('answer-items-unsplit')) return 'answer-unsplit'
  if (r.includes('different-item-counts') || r.includes('different-item-numbers')) return 'item-counts'
  return 'other'
}
const eligible = (e, answers) => { const t = classifyAnswerType(e, answers); return t.answerType === 'closed' && !t.needsImage }
export function alignmentDiagnostics(before, after, answers, toc) {
  const totals = (es) => {
    const aligned = es.filter((e) => e.itemAlignment.status === 'items-aligned' && eligible(e, answers))
    return { closedExercises: aligned.length, closedItems: aligned.reduce((n, e) => n + e.itemAlignment.items.length, 0) }
  }
  const categories = Object.entries(CAUSES).map(([cause, label]) => {
    const es = before.filter((e) => e.itemAlignment.status !== 'items-aligned' && alignmentCause(e) === cause)
    const closed = es.filter((e) => eligible(e, answers))
    const remaining = after.filter((e) => e.itemAlignment.status !== 'items-aligned' && alignmentCause(e) === cause)
    const recovered = after.filter((e) => e.alignmentRecovery && eligible(e, answers) && es.some((old) => old.id === e.id))
    return { cause, label, exercises: es.length, items: es.reduce((n, e) => n + e.itemAlignment.items.length, 0),
      closedExercises: closed.length, closedItems: closed.reduce((n, e) => n + e.itemAlignment.items.length, 0),
      remainingClosedItems: remaining.filter((e) => eligible(e, answers)).reduce((n, e) => n + e.itemAlignment.items.length, 0),
      recoveredExercises: recovered.length, recoveredItems: recovered.reduce((n, e) => n + e.itemAlignment.items.length, 0),
      recoveredOldItems: es.filter((e) => recovered.some((n) => n.id === e.id)).reduce((n, e) => n + e.itemAlignment.items.length, 0),
      examples: [...recovered.map((e) => before.find((old) => old.id === e.id)), ...es.filter((e) => !recovered.some((n) => n.id === e.id))].slice(0, 3)
        .map((e) => ({ id: e.id, page: e.page, pdfPage: e.pdfPage, number: e.number, reasons: e.itemAlignment.reasons,
          recovered: recovered.some((n) => n.id === e.id) })) }
  }).filter((c) => c.exercises || c.remainingClosedItems).sort((a, b) => b.recoveredItems - a.recoveredItems || b.closedItems - a.closedItems)
  const unresolved = after.filter((e) => e.itemAlignment.status !== 'items-aligned').map((e) => ({
    id: e.id, page: e.page, pdfPage: e.pdfPage, chapter: chapterForPage(toc, e.page)?.number,
    cause: alignmentCause(e), reasons: e.itemAlignment.reasons, closedTextOnly: eligible(e, answers),
    image: e.layout.image, answerImages: answers.filter((a) => a.page === e.page && a.number === e.number).flatMap((a) => a.layout.images),
  }))
  return { before: totals(before), after: totals(after), categories, unresolved,
    chapters: toc.chapters.map((c) => ({ chapter: c.number,
      before: totals(before.filter((e) => chapterForPage(toc, e.page) === c)),
      after: totals(after.filter((e) => chapterForPage(toc, e.page) === c)) })) }
}
