// Explicit sandbox-outside test preload. No fixture switches in shipping code.
import { registerHooks } from 'node:module'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
import topics from '../../tests/fixtures/rotation-topics.json' with { type: 'json' }
if (process.env.PARCOURS_PHASE9A_FIXTURE !== '1') throw new Error('仅供阶段 9a 自编夹具')
const temporary = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR]) {
  if (!value || !(await realpath(value)).startsWith(temporary + sep)) throw new Error('夹具必须在系统临时目录')
}
globalThis.fetch = async () => { throw new Error('阶段 9a 夹具禁止外部网络请求') }
const replacements = new Map([
  [new URL('../../content/grammar/topics.json', import.meta.url).href, topics],
  [new URL('../../content/grammar/topic-map.json', import.meta.url).href, { fixtureOnly: true }],
])
registerHooks({ load(url, context, next) {
  if (replacements.has(url)) return { format: 'json', source: JSON.stringify(replacements.get(url)), shortCircuit: true }
  return next(url, context)
} })
