// A model other than the one that drafted the batch answers it without seeing the keys (step 3 of
// the review in docs/learning-system-v3.md 9.4). Every item where its answer differs from the key is
// listed for the reviewer; the key is never changed automatically. Claude Opus 5.5 at medium effort
// since 2026-12-10 (the user's choice; batches 01–04 were solved by Codex, whose reports keep `codex`).
// Usage: node scripts/content/blind-solve.mjs content/grammar/batch-01.json report.json [effort]
// Without an API key (2026-12-10, the user's choice: Fable drafts, an Opus 5.5 subagent solves):
//   … batch.json --questions questions.txt        writes the instructions and questions, no answers
//   … batch.json report.json [effort] --answers answers.json   compares answers written by the solver
//   (answers.json: { "answers": [{ "id", "answer" }] })
import { readFileSync, writeFileSync } from 'node:fs'
import { CLAUDE_MODEL, createClaudeConnection } from '../../server/claude.mjs'
import { normalizeAnswer } from '../../src/learn/conjugation.mjs'

const argv = process.argv.slice(2)
const flag = (name) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv.splice(at, 2)[1] }
const questionsPath = flag('--questions'), answersPath = flag('--answers')
const [file, reportPath, effort = 'medium'] = argv
const batch = JSON.parse(readFileSync(file, 'utf8'))

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['answers'],
  properties: { answers: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'answer'],
    properties: { id: { type: 'string' }, answer: { type: 'string' } } } } },
}
const SYSTEM = `你在做法语练习题。每道题只写出应该填进空格 ___ 的内容，不要解释，不要重复整句。
- form 题：写出主语加动词的完整形式（例如 j’ai fait、elles sont arrivées）。提示里的「elle」「elles」「（男性）」决定配合。
- cloze 题：只写空格里的词。括号提示给出动词原形（有时也给时态；没给时态时按语境判断），或者说明要填哪一类词。
- choice 题：从选项中选一个，原样写出。
- 用法语撇号 ’。`

function question(item) {
  if (item.type === 'form') return `[${item.id}] form：写出「${item.hint}」`
  if (item.type === 'choice') return `[${item.id}] choice：${item.prompt}　选项：${item.options.join(' / ')}`
  return `[${item.id}] cloze：${item.prompt}${item.hint ? `　（${item.hint}）` : ''}`
}

const results = []
const compare = (item, answer) => results.push({ id: item.id, key: item.answer, answer,
  agree: [item.answer, ...(item.accept ?? [])].some((key) => normalizeAnswer(key) === normalizeAnswer(answer)) })
if (questionsPath) {
  writeFileSync(questionsPath, `${SYSTEM}\n\n${batch.items.map(question).join('\n')}\n`)
  console.log(`${batch.items.length} questions written`)
  process.exit(0)
}
if (answersPath) {
  const answers = new Map(JSON.parse(readFileSync(answersPath, 'utf8')).answers.map((entry) => [entry.id, entry.answer]))
  for (const item of batch.items) compare(item, answers.get(item.id) ?? '')
} else {
  const provider = await createClaudeConnection({ effort })
  for (let offset = 0; offset < batch.items.length; offset += 25) {
    const slice = batch.items.slice(offset, offset + 25)
    const response = await provider.complete({ model: CLAUDE_MODEL, messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: slice.map(question).join('\n') },
    ] }, undefined, SCHEMA)
    const answers = new Map(JSON.parse(response.choices?.[0]?.message?.content ?? '{}').answers?.map((entry) => [entry.id, entry.answer]) ?? [])
    for (const item of slice) compare(item, answers.get(item.id) ?? '')
    console.log(`${Math.min(offset + 25, batch.items.length)}/${batch.items.length}`)
  }
}
const disagreements = results.filter((result) => !result.agree)
writeFileSync(reportPath, JSON.stringify({ batch: batch.batch, model: CLAUDE_MODEL, effort, ...(answersPath ? { via: 'subagent' } : {}), items: results.length, disagreements: disagreements.length, results }, null, 2))
console.log(`${results.length} answered, ${disagreements.length} disagreements`)
for (const result of disagreements) console.log(`${result.id}: key ${result.key} | ${CLAUDE_MODEL} ${result.answer}`)
