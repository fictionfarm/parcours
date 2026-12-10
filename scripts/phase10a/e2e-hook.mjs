// Explicit test preload. Shipping entry points contain no fixture/provider switches.
import { registerHooks } from 'node:module'
import { realpath, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
if (process.env.PARCOURS_PHASE10A_FIXTURE !== '1' || process.env.PARCOURS_MAC_APP !== '0') throw new Error('仅供阶段 10a 隔离夹具')
const temp = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_TASK_EVIDENCE]) {
  if (!value || !(await realpath(value)).startsWith(temp + sep)) throw new Error('所有夹具与证据必须在系统临时目录')
}
if (await readFile(join(process.env.PARCOURS_LEARN_DIR, '.phase10a-fixture'), 'utf8') !== 'authored-only\n') throw new Error('夹具标记缺失')
const main = new URL('../../server/index.mjs', import.meta.url).href
const replacements = new Map([
  [new URL('../../server/tasks.mjs', import.meta.url).href, new URL('./e2e-service.mjs', import.meta.url).href],
  [new URL('../../server/exams/index.mjs', import.meta.url).href, new URL('./e2e-exams.mjs', import.meta.url).href],
  [new URL('../../server/pruning.mjs', import.meta.url).href, new URL('./e2e-pruning.mjs', import.meta.url).href],
])
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context), replacement = context.parentURL === main && replacements.get(resolved.url)
  return replacement ? { url: replacement, shortCircuit: true } : resolved
} })
globalThis.fetch = async () => { throw new Error('阶段 10a 夹具禁止外部网络请求') }
