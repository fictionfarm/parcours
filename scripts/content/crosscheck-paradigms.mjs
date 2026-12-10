// Asks Codex for full paradigms without showing it the engine, then lists every
// cell where Codex and the engine share no form. The engine stays the source of
// truth; each difference is reviewed by hand.
//
// Usage: node scripts/content/crosscheck-paradigms.mjs <report.json> [effort]
import { writeFileSync } from 'node:fs'
import { closeCodex, createCodexConnection } from '../../server/codex.mjs'
import { CODEX_MODEL } from '../../server/codexPreferences.mjs'
import { conjugate, knownVerbs, normalizeAnswer, PERSONS } from '../../src/learn/conjugation.mjs'

const [report = 'paradigm-crosscheck.json', effort = 'medium', ...only] = process.argv.slice(2)
const TENSES = ['présent', 'imparfait', 'passé simple', 'futur simple', 'conditionnel présent', 'subjonctif présent']
const PRONOMINAL = { lever: 'se lever', promener: 'se promener', reposer: 'se reposer', dépêcher: 'se dépêcher', habiller: 's’habiller' }

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verbs'],
  properties: {
    verbs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['infinitive', 'tenses', 'imperative'],
      properties: {
        infinitive: { type: 'string' },
        tenses: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['tense', 'forms'],
          properties: { tense: { type: 'string', enum: TENSES }, forms: { type: 'array', minItems: 6, maxItems: 6, items: { type: 'string' } } } } },
        imperative: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } },
      } } },
  },
}

const SYSTEM = `你是法语动词变位专家。按要求给出每个动词的完整变位，只写变位形式本身，不写主语代词（例如 parler 现在时写 parle, parles, parle, parlons, parlez, parlent）。
- forms 依次对应 je, tu, il, nous, vous, ils 六个人称。
- 无人称动词（falloir, pleuvoir）只有 il 有形式，其余人称写空字符串。
- imperative 依次对应 tu, nous, vous 的命令式；没有命令式的动词写空字符串。
- 两种写法都正确时（如 paie / paye，1990 年拼写改革前后的写法），用「 / 」分隔全部写出。
- 只按标准法语书面语，不要解释。`

const verbs = only.length ? only : knownVerbs()
const provider = await createCodexConnection(effort)
const differences = []
let compared = 0
try {
  for (let offset = 0; offset < verbs.length; offset += 8) {
    const batch = verbs.slice(offset, offset + 8)
    const user = `给出这些动词在 ${TENSES.join('、')} 六个时态的变位，以及命令式现在时：\n${batch.join('\n')}`
    const response = await provider.complete({ model: CODEX_MODEL, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] }, undefined, SCHEMA)
    const answer = JSON.parse(response.choices?.[0]?.message?.content ?? '{}')
    for (const entry of answer.verbs ?? []) {
      // Codex may write both spellings of the infinitive (« connaître / connaitre »).
      const infinitive = entry.infinitive.normalize('NFC').split('/')[0].trim()
      if (!batch.includes(infinitive)) { differences.push({ infinitive, note: 'Codex 返回了不在请求里的动词' }); continue }
      const check = (tense, person, codexValue) => {
        const theirs = String(codexValue ?? '').split('/').map(normalizeAnswer).filter(Boolean)
        const ours = conjugate(infinitive, tense, person).map(normalizeAnswer)
        if (!theirs.length && !ours.length) return
        compared += 1
        if (!theirs.some((form) => ours.includes(form)) || !ours.slice(0, 1).every((form) => theirs.includes(form))) {
          differences.push({ infinitive, tense, person, engine: ours, codex: theirs })
        }
      }
      for (const { tense, forms } of entry.tenses) forms.forEach((form, index) => check(tense, PERSONS[index], form))
      entry.imperative.forEach((form, index) => check('impératif présent', ['tu', 'nous', 'vous'][index], form))
    }
    console.log(`${Math.min(offset + 8, verbs.length)}/${verbs.length} verbs, ${differences.length} differences so far`)
  }
} finally {
  closeCodex()
}
writeFileSync(report, JSON.stringify({ model: CODEX_MODEL, effort, verbs: verbs.length, compared, differences, pronominalBases: PRONOMINAL }, null, 2))
console.log(`compared ${compared} cells; ${differences.length} differences → ${report}`)
