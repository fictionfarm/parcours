import { registerHooks } from 'node:module'
import { realpath, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
if (process.env.PARCOURS_PHASE10B_FIXTURE !== '1' || process.env.PARCOURS_MAC_APP !== '0') throw new Error('仅供阶段 10b 隔离夹具')
const temp = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_TASK_EVIDENCE]) {
  if (!value || !(await realpath(value)).startsWith(temp + sep)) throw new Error('所有夹具和证据必须在系统临时目录')
}
if (await readFile(join(process.env.PARCOURS_LEARN_DIR, '.phase10b-fixture'), 'utf8') !== 'authored-only\n') throw new Error('夹具标记缺失')
const main = new URL('../../server/index.mjs', import.meta.url).href
const replacements = new Map([
  [new URL('../../server/tasks.mjs', import.meta.url).href, new URL('./e2e-service.mjs', import.meta.url).href],
  [new URL('../../server/materialQuestions.mjs', import.meta.url).href, new URL('./e2e-engine.mjs', import.meta.url).href],
  [new URL('../../server/private-library.mjs', import.meta.url).href, new URL('./e2e-library.mjs', import.meta.url).href],
  [new URL('../../server/exams/index.mjs', import.meta.url).href, new URL('../phase10a/e2e-exams.mjs', import.meta.url).href],
  [new URL('../../server/pruning.mjs', import.meta.url).href, new URL('../phase10a/e2e-pruning.mjs', import.meta.url).href],
])
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context), replacement = context.parentURL === main && replacements.get(resolved.url)
  return replacement ? { url: replacement, shortCircuit: true } : resolved
} })
globalThis.fetch = async () => { throw new Error('阶段 10b 夹具禁止外部网络请求') }
