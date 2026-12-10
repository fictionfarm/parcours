// Test-only preload. The shipped server has no test endpoint or provider switch.
import { registerHooks } from 'node:module'
const main = new URL('../../../server/index.mjs', import.meta.url).href
const target = new URL('../../../server/exams/index.mjs', import.meta.url).href
const fixture = new URL('./ai-e2e-routes.mjs', import.meta.url).href
if (process.env.PARCOURS_AI_FIXTURE !== '1') throw new Error('仅可用于阶段 6b-2 自编夹具')
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context)
  return context.parentURL === main && resolved.url === target ? { url: fixture, shortCircuit: true } : resolved
} })
