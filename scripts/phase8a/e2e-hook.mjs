// Explicit test preload only. Shipping entry points contain no provider switch.
import { registerHooks } from 'node:module'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
if (process.env.PARCOURS_MATERIAL_FIXTURE !== '1') throw new Error('仅供阶段 8a 自编夹具')
const root = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_MATERIAL_EVIDENCE]) {
  if (!value || !(await realpath(value)).startsWith(root + sep)) throw new Error('所有夹具和证据目录必须在系统临时目录')
}
const main = new URL('../../server/index.mjs', import.meta.url).href
const engine = new URL('../../server/materialQuestions.mjs', import.meta.url).href
const library = new URL('../../server/private-library.mjs', import.meta.url).href
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context)
  if (context.parentURL === main && resolved.url === engine) return { url: new URL('./e2e-engine.mjs', import.meta.url).href, shortCircuit: true }
  if (context.parentURL === main && resolved.url === library) return { url: new URL('./e2e-library.mjs', import.meta.url).href, shortCircuit: true }
  return resolved
} })
