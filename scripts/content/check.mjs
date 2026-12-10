// Rule checks for a question batch (step 2 of the review in docs/learning-system-v3.md 9.4).
// Usage: node scripts/content/check.mjs content/grammar/batch-01.json [report.json]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { agreeParticiple, conjugate, isKnownVerb, normalizeAnswer, participle, startsWithVowelSound, withSubject } from '../../src/learn/conjugation.mjs'

const [file, reportPath] = process.argv.slice(2)
const batch = JSON.parse(readFileSync(file, 'utf8'))
const points = new Map(JSON.parse(readFileSync(join(dirname(file), 'points.json'), 'utf8')).points.map((point) => [point.key, point]))
const others = readdirSync(dirname(file)).filter((name) => /^batch-.*\.json$/u.test(name) && name !== basename(file))
  .flatMap((name) => JSON.parse(readFileSync(join(dirname(file), name), 'utf8')).items)

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1']
const problems = []
const report = (item, rule, detail) => problems.push({ id: item.id, rule, detail })
const french = (item) => [item.prompt, item.answer, ...(item.options ?? []), ...(item.accept ?? [])]
const key = (item) => normalizeAnswer(`${item.prompt}|${item.hint ?? ''}|${(item.options ?? []).join('/')}`)

/** The forms the engine accepts for an item's verb specification. */
function expected(item) {
  const { inf, tense, person, gender, plural, transitive } = item.verb
  if (!isKnownVerb(inf)) throw new Error(`引擎不认识 ${inf}`)
  if (tense === 'infinitif') return [inf]
  if (tense === 'participe passé') {
    return [...new Set([participle(inf)[0], ...['m', 'f'].flatMap((g) => [false, true].map((p) => agreeParticiple(inf, { gender: g, plural: p })))])]
  }
  const forms = conjugate(inf, tense, person, { gender, plural, transitive })
  return item.type === 'form' ? forms.map((form) => withSubject(person, form, { gender })) : forms
}

const seen = new Map(others.map((item) => [key(item), item.id]))
const ids = new Set()
for (const item of batch.items) {
  if (ids.has(item.id)) report(item, '编号', '编号重复')
  ids.add(item.id)
  const point = points.get(item.point)
  if (!point) report(item, '语法点', `语法进阶表里没有 ${item.point}`)
  else if (point.level !== item.level) report(item, '等级', `语法点标为 ${point.level}，题目标为 ${item.level}`)
  if (!LEVELS.includes(item.level)) report(item, '等级', `未知等级 ${item.level}`)
  if (!['form', 'cloze', 'choice'].includes(item.type)) report(item, '题型', `未知题型 ${item.type}`)
  if ((item.prompt.match(/___/gu) ?? []).length !== 1) report(item, '空格', '题干必须正好有一个 ___')
  if (!/\p{Script=Han}/u.test(item.explanationZh ?? '') || item.explanationZh.length < 10) report(item, '解释', '缺少中文解释或太短')
  if (item.type === 'choice') {
    const options = (item.options ?? []).map(normalizeAnswer)
    if (options.length < 2 || new Set(options).size !== options.length) report(item, '选项', '选项少于两个或有重复')
    if (options.filter((option) => option === normalizeAnswer(item.answer)).length !== 1) report(item, '选项', '答案必须正好出现在一个选项里')
  } else if (item.options) report(item, '选项', '只有选择题才有选项')
  for (const text of french(item)) {
    if (/'/u.test(text)) report(item, '排版', `用直撇号 ' 而不是 ’：${text}`)
    if (/ {2}/u.test(text)) report(item, '排版', `连续空格：${text}`)
    if (/[^\s  ][?!;:]/u.test(text)) report(item, '排版', `法语的 ? ! ; : 前要有空格：${text}`)
  }
  // Elision written in the prompt must match the answer: « j’___ » needs a vowel, « je ___ » must not have one.
  const before = item.prompt.slice(0, item.prompt.indexOf('___'))
  const answerStartsWithVowel = startsWithVowelSound(item.answer, item.verb?.inf)
  if (/’$/u.test(before) && !answerStartsWithVowel) report(item, '省音', '题干写了省音，但答案以辅音开头')
  if (/(?:^|\s)(?:je|me|te|se|de|que|ne|le|la)\s$/iu.test(before) && answerStartsWithVowel) report(item, '省音', '答案以元音开头，题干应该省音')
  if (item.verb) {
    try {
      const forms = expected(item)
      if (!forms.some((form) => normalizeAnswer(form) === normalizeAnswer(item.answer))) report(item, '变位', `答案 ${item.answer} 不在引擎形式里：${forms.join(' / ')}`)
      for (const extra of item.accept ?? []) {
        if (!forms.some((form) => normalizeAnswer(form) === normalizeAnswer(extra))) report(item, '变位', `可接受答案 ${extra} 不在引擎形式里`)
      }
      for (const option of item.options ?? []) {
        if (normalizeAnswer(option) !== normalizeAnswer(item.answer) && forms.some((form) => normalizeAnswer(form) === normalizeAnswer(option))) {
          report(item, '干扰项', `干扰项 ${option} 也是正确形式`)
        }
      }
    } catch (error) {
      report(item, '变位', error.message)
    }
  }
  if (seen.has(key(item))) report(item, '重复', `与 ${seen.get(key(item))} 重复`)
  seen.set(key(item), item.id)
}

const summary = { batch: batch.batch, items: batch.items.length, problems }
if (reportPath) writeFileSync(reportPath, JSON.stringify(summary, null, 2))
console.log(`${batch.items.length} items, ${problems.length} problems`)
for (const problem of problems) console.log(`${problem.id} [${problem.rule}] ${problem.detail}`)
process.exitCode = problems.length ? 1 : 0
