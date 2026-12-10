// Records the review of a batch in the bank (steps 2–4 of docs/learning-system-v3.md 9.4).
// An item goes online only if the rule checks passed and the reviewer accepted it;
// a disagreement with the blind answer needs an explicit decision with a reason.
// Usage: node scripts/content/finalize.mjs batch.json check.json blind.json decisions.json
import { readFileSync, writeFileSync } from 'node:fs'

const [batchPath, checkPath, blindPath, decisionsPath] = process.argv.slice(2)
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const batch = read(batchPath)
const check = read(checkPath)
const blind = read(blindPath)
const decisions = read(decisionsPath)

const failed = new Set(check.problems.map((problem) => problem.id))
const blindById = new Map(blind.results.map((result) => [result.id, result]))
const decisionById = new Map(decisions.items.map((decision) => [decision.id, decision]))
const missing = []

for (const item of batch.items) {
  const result = blindById.get(item.id)
  const decision = decisionById.get(item.id)
  if (!result) missing.push(`${item.id}: 没有盲做结果`)
  if (result && !result.agree && !decision?.note) missing.push(`${item.id}: 盲做答 ${result.answer ?? result.codex}，与答案不一致，需要写明审核结论`)
  const accepted = !failed.has(item.id) && (decision?.decision ?? 'accept') === 'accept'
  item.status = accepted ? 'online' : 'held'
  item.review = {
    reviewer: decisions.reviewer,
    reviewedAt: decisions.reviewedAt,
    ruleCheck: failed.has(item.id) ? 'fail' : 'pass',
    blind: result ? { model: blind.model, effort: blind.effort, answer: result.answer ?? result.codex, agree: result.agree } : null,
    decision: decision?.decision ?? 'accept',
    ...(decision?.note ? { note: decision.note } : {}),
  }
}
if (missing.length) {
  console.error(missing.join('\n'))
  process.exit(1)
}
writeFileSync(batchPath, `${JSON.stringify(batch, null, 2)}\n`)
const online = batch.items.filter((item) => item.status === 'online').length
console.log(`${online}/${batch.items.length} online, ${batch.items.length - online} held`)
