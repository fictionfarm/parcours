import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeAnswer } from '../../../server/acfle/grade.mjs'
import { verifiedAcfle } from '../../../server/acfle/verification.mjs'
import { promptSimilarity } from '../../../server/exercisePromptSimilarity.mjs'
import { acfleSegments } from '../../../src/learn/acfle.mjs'
import { BOOK_IDS } from '../../../server/books/schema.mjs'
import { readCorpus, readJson, privateOutput, writeNewDirectory } from './check-data.mjs'

export const normalizedPrompt = (text) => normalizeAnswer(text.replace(/^\s*\d+[.)]\s*/gmu, '')
  .replace(/\{\{\d+\}\}|_{2,}|\.{3,}|…/gu, ' ___ ')).replace(/\s+/gu, ' ').trim()
const sameAnswers = (a, b) => a.length === b.length && a.every((answers, i) => answers.some((answer) => b[i].some((other) => normalizeAnswer(answer) === normalizeAnswer(other))))

function editSimilarity(a, b) {
  if (Math.min(a.length, b.length) / Math.max(a.length, b.length) < 0.92) return 0
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = current
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length)
}
export function duplicateMatch(left, right) {
  const a = normalizedPrompt(left.prompt), b = normalizedPrompt(right.prompt)
  if (!a || !b || !/[\p{L}]/u.test(a)) return null
  if (a === b) return { kind: 'exact-prompt', similarity: 1, answersAgree: sameAnswers(left.answers, right.answers) }
  if (Math.min(a.length, b.length) < 20 || !sameAnswers(left.answers, right.answers) || promptSimilarity(a, b) < 0.92) return null
  const similarity = editSimilarity(a, b)
  return similarity >= 0.92 ? { kind: 'same-answer-near-prompt', similarity, answersAgree: true } : null
}

export function acfleParts(items) {
  return items.flatMap((item) => {
    const parts = item.kind === 'choice' ? [item.prompt] : acfleSegments(item.prompt)
    return parts.flatMap((prompt, index) => {
      const blanks = [...prompt.matchAll(/\{\{([1-9]\d*)\}\}/gu)].map((m) => Number(m[1]))
      if (item.kind !== 'choice' && !blanks.length) return []
      return [{ id: item.id, part: index + 1, source: 'acfle', prompt, instruction: item.instruction,
        answers: item.kind === 'choice' ? item.answers : blanks.map((n) => item.answers[n - 1]),
        choices: item.choices ?? [], sourceRef: item.sourceRef, sources: item.sources,
        checked: verifiedAcfle(item), provenance: item.sources?.some((s) => s.url) ? 3 : 1 }]
    })
  })
}
function recommendation(left, right) {
  let keep, reason
  if (left.checked !== right.checked) { keep = left.checked ? left : right; reason = '优先保留已经盲做一致或人工核定的一边。' }
  else if (left.provenance !== right.provenance) { keep = left.provenance > right.provenance ? left : right; reason = '核对状态相同时，优先保留带原页 URL 或书页定位的一边。' }
  else { keep = right; reason = '核对状态与出处完整度相同，建议保留现有题库条目，由 Claude 最终确认。' }
  return { source: keep.source, id: keep.id, reason }
}
export function findDuplicates(items, references) {
  const parts = acfleParts(items), pairs = []
  for (const left of parts) for (const right of references) {
    const match = duplicateMatch(left, right)
    if (match) pairs.push({ acfle: left, existing: right, ...match, suggestedKeep: recommendation(left, right), status: 'candidate' })
  }
  return { schemaVersion: 1, status: 'candidate', policy: '仅列清单；Claude 确认前保留两边，不删除题目。近似条件为逐空答案相交且词集合与编辑相似度均至少 0.92。',
    counts: { acfleItems: items.length, acfleParts: parts.length, referenceItems: references.length, pairs: pairs.length,
      affectedAcfleItems: new Set(pairs.map((p) => p.acfle.id)).size,
      bySource: Object.fromEntries([...new Set(references.map((r) => r.source))].map((source) => [source, pairs.filter((p) => p.existing.source === source).length])),
      byKind: Object.fromEntries(['exact-prompt', 'same-answer-near-prompt'].map((kind) => [kind, pairs.filter((p) => p.kind === kind).length])) }, pairs }
}
export async function duplicates({ from, grammar, books, to }) {
  const output = await privateOutput(to, [from, grammar, books]), data = await readCorpus(from), references = [], inputCounts = {}
  if (!grammar || !books) throw new Error('必须指定 --grammar 语法目录和 --books 练习书目录')
  const batches = (await readdir(grammar)).filter((name) => /^batch-.*\.json$/u.test(name)).sort()
  if (!batches.length) throw new Error('没有找到语法题库批次')
  for (const file of batches) {
    const batch = await readJson(join(grammar, file))
    inputCounts[file] = batch.items.length
    references.push(...batch.items.map((item) => ({ id: item.id, source: 'grammar', file, prompt: item.prompt, instruction: item.instruction,
      answers: [[item.answer, ...(item.accept ?? [])]], choices: item.options ?? [],
      checked: item.review?.decision === 'accept' && item.review?.blind?.agree === true,
      sourceRef: item.sourceRef ?? { kind: 'free', id: file }, provenance: 1 })))
  }
  for (const book of BOOK_IDS) {
    const items = await readJson(join(books, book, 'bank.json'))
    inputCounts[book] = items.length
    references.push(...items.map((item) => ({ id: item.id, source: book, prompt: item.prompt, instruction: item.instruction,
      answers: [item.answers], choices: item.options ?? [], sourceRef: item.sourceRef,
      checked: item.blindCheck?.status === 'agree', provenance: item.sourceRef?.page ? 3 : 1 })))
  }
  const report = { ...findDuplicates(data.items, references), sourceFingerprint: data.fingerprint, inputCounts }
  await writeNewDirectory(output, { 'duplicates.json': report })
  return { output, counts: report.counts, inputCounts }
}
