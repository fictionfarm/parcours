import { digest, privateOutput, readJson, writeNewDirectory } from './check-data.mjs'
import { readBaseline, readInventory } from './lesson-data.mjs'
import { readDrafts, validateDraft } from './lesson-draft.mjs'
import { cell, tally } from './lesson-inventory.mjs'

export function reviewDocument(inventory, baseline, drafts) {
  const document = { schemaVersion: 1, sourceFingerprint: inventory.sourceFingerprint, baselineFingerprint: baseline.fingerprint,
    planFingerprint: drafts.plan.fingerprint, limitation: baseline.limitation, rows: drafts.rows }
  return { ...document, reviewFingerprint: digest(JSON.stringify(document)), counts: tally(drafts.rows, 'status') }
}

export function validateReview(document, inventory, baseline) {
  const lessons = inventory.pages.filter((page) => page.kind === 'lesson')
  if (document?.schemaVersion !== 1 || document.sourceFingerprint !== inventory.sourceFingerprint || document.baselineFingerprint !== baseline.fingerprint
    || !Array.isArray(document.rows) || document.rows.length !== lessons.length || new Set(document.rows.map((row) => row?.id)).size !== lessons.length) throw new Error('审核表课号、基准或来源无效')
  for (const row of document.rows) {
    const lesson = lessons.find((page) => page.id === row?.id)
    if (!lesson || row.lessonFingerprint !== lesson.lessonFingerprint || !['drafted', 'invalid', 'pending'].includes(row.status)
      || ['title', 'url', 'level', 'topic', 'structure', 'flags'].some((key) => JSON.stringify(row[key]) !== JSON.stringify(lesson[key]))) throw new Error('审核表课程元数据无效')
    if (row.status === 'drafted') validateDraft(row.draft, lesson, baseline)
    else if (row.draft !== null) throw new Error('未完成起草的审核行不能含分类')
  }
  const { reviewFingerprint, counts, ...payload } = document
  if (reviewFingerprint !== digest(JSON.stringify(payload)) || JSON.stringify(counts) !== JSON.stringify(tally(document.rows, 'status'))) throw new Error('审核表指纹或计数无效')
  return document
}

export function decisionsTemplate(review) {
  return { schemaVersion: 1, sourceFingerprint: review.sourceFingerprint, baselineFingerprint: review.baselineFingerprint,
    reviewFingerprint: review.reviewFingerprint, decisions: [] }
}

/** Claude authors this independent file. A draft never implies adoption. */
export function validateDecisions(file, review) {
  if (file?.schemaVersion !== 1 || file.sourceFingerprint !== review.sourceFingerprint || file.baselineFingerprint !== review.baselineFingerprint
    || file.reviewFingerprint !== review.reviewFingerprint || !Array.isArray(file.decisions)) throw new Error('结论文件与审核表或材料指纹不符')
  const seen = new Set()
  for (const decision of file.decisions) {
    const row = review.rows.find((item) => item.id === decision?.id)
    if (!row || seen.has(decision.id) || decision.lessonFingerprint !== row.lessonFingerprint
      || !['adopt', 'reject', 'defer'].includes(decision.decision) || decision.reviewedBy !== 'Claude'
      || typeof decision.reviewedAt !== 'string' || !Number.isFinite(Date.parse(decision.reviewedAt))
      || typeof decision.reason !== 'string' || !decision.reason.trim() || typeof decision.evidence !== 'string' || !decision.evidence.trim()
      || Object.keys(decision).some((key) => !['id', 'lessonFingerprint', 'decision', 'reason', 'evidence', 'reviewedBy', 'reviewedAt'].includes(key))) throw new Error('结论课号、指纹、结论、审核人或依据无效')
    if (decision.decision === 'adopt' && row.status !== 'drafted') throw new Error('缺少有效起草结果的课程不能采纳')
    seen.add(decision.id)
  }
  return { ...tally(file.decisions, 'decision'), unreviewed: review.rows.length - seen.size, complete: seen.size === review.rows.length }
}

export function reviewMarkdown(review, decisions) {
  const rows = new Map((decisions?.decisions ?? []).map((row) => [row.id, row]))
  return ['# 课程对照审核表（私有）', '', review.limitation, '',
    '| 课号 / 指纹 | 标题 | 等级 | 主题 | 状态 / 分类 | 单元 / 章节 | 中文理由 | 中文摘要 | Claude 结论 / 理由 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...review.rows.map((row) => {
      const decision = rows.get(row.id)
      return `| ${[`${row.id} / ${row.lessonFingerprint}`, row.title, row.level, row.topic,
        `${row.status} / ${row.draft?.category ?? '—'}`, [...(row.draft?.unitIds ?? []), ...(row.draft?.chapterIds ?? [])].join(', '),
        row.draft?.reason ?? row.error, row.draft?.summary, decision ? `${decision.decision} / ${decision.reason}` : '未审核'].map(cell).join(' | ')} |`
    }), ''].join('\n')
}

export async function reviewLessons({ from, toc, grammar, results, decisions, to }) {
  if (!results) throw new Error('需要 --results 起草批次目录')
  const output = await privateOutput(to, [from, toc, grammar, results, decisions].filter(Boolean))
  const inventory = await readInventory(from), baseline = await readBaseline(toc, grammar)
  const drafts = await readDrafts(inventory, baseline, results), document = reviewDocument(inventory, baseline, drafts)
  validateReview(document, inventory, baseline)
  const file = decisions ? await readJson(decisions) : decisionsTemplate(document), decisionCounts = validateDecisions(file, document)
  await writeNewDirectory(output, { 'review.json': document, 'review.md': reviewMarkdown(document, file),
    'decisions-template.json': decisionsTemplate(document), ...(decisions ? { 'decisions.json': file } : {}) })
  return { output, counts: document.counts, decisions: decisionCounts }
}
