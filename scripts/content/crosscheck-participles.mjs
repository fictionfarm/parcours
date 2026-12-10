// Asks Codex, without showing it the engine, for each verb's past and present
// participles and its auxiliary in intransitive use, and lists every difference.
// Usage: node scripts/content/crosscheck-participles.mjs <report.json> [effort]
import { writeFileSync } from 'node:fs'
import { closeCodex, createCodexConnection } from '../../server/codex.mjs'
import { CODEX_MODEL } from '../../server/codexPreferences.mjs'
import { auxiliary, knownVerbs, normalizeAnswer, participle } from '../../src/learn/conjugation.mjs'

const [report = 'participle-crosscheck.json', effort = 'medium'] = process.argv.slice(2)
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['verbs'],
  properties: { verbs: { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['infinitive', 'participePasse', 'participePresent', 'auxiliaire'],
    properties: { infinitive: { type: 'string' }, participePasse: { type: 'string' }, participePresent: { type: 'string' },
      auxiliaire: { type: 'string', enum: ['avoir', 'être'] } } } } },
}
const SYSTEM = `你是法语动词专家。对每个动词给出：阳性单数过去分词、现在分词、复合时态的助动词。
- 助动词按不带直接宾语的用法回答（例如 sortir 写 être，因为 elle est sortie）。
- infinitive 原样抄写请求里的动词，只写一种拼写。
- 没有现在分词的动词写空字符串。不要解释。`

const verbs = knownVerbs()
const provider = await createCodexConnection(effort)
const differences = []
let compared = 0
try {
  for (let offset = 0; offset < verbs.length; offset += 40) {
    const batch = verbs.slice(offset, offset + 40)
    const response = await provider.complete({ model: CODEX_MODEL, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: batch.join('\n') }] }, undefined, SCHEMA)
    for (const entry of JSON.parse(response.choices?.[0]?.message?.content ?? '{}').verbs ?? []) {
      const infinitive = entry.infinitive.normalize('NFC').split('/')[0].trim()
      if (!batch.includes(infinitive)) { differences.push({ infinitive, note: 'Codex 返回了不在请求里的动词' }); continue }
      const checks = [
        ['participe passé', participle(infinitive, 'passé'), entry.participePasse],
        ['participe présent', participle(infinitive, 'présent'), entry.participePresent],
        ['auxiliaire', [auxiliary(infinitive)], entry.auxiliaire],
      ]
      for (const [field, ours, theirs] of checks) {
        compared += 1
        const theirForms = String(theirs).split('/').map(normalizeAnswer).filter(Boolean)
        const ourForms = ours.map(normalizeAnswer)
        if (theirForms.length !== ourForms.length || theirForms.some((form) => !ourForms.includes(form))) differences.push({ infinitive, field, engine: ours, codex: theirs })
      }
    }
    console.log(`${Math.min(offset + 40, verbs.length)}/${verbs.length}`)
  }
} finally {
  closeCodex()
}
writeFileSync(report, JSON.stringify({ model: CODEX_MODEL, effort, verbs: verbs.length, compared, differences }, null, 2))
console.log(`compared ${compared} fields; ${differences.length} differences → ${report}`)
