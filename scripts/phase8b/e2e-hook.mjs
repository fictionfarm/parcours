// Explicit test preload. No provider switch or fixture data in shipping entry points.
import { registerHooks } from 'node:module'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
if (process.env.PARCOURS_PHASE8B_FIXTURE !== '1') throw new Error('仅供阶段 8b 自编夹具')
const root = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_MATERIAL_EVIDENCE]) {
  if (!value || !(await realpath(value)).startsWith(root + sep)) throw new Error('夹具和证据目录必须在系统临时目录')
}
// An accidental fallback fails closed; these tests have no reason to use the network.
globalThis.fetch = async () => { throw new Error('阶段 8b 夹具禁止外部网络请求') }
const main = new URL('../../server/index.mjs', import.meta.url).href
const replacements = Object.fromEntries([
  ['materialQuestions.mjs', './e2e-engine.mjs'], ['materialPrompts.mjs', './e2e-engine.mjs'],
  ['private-library.mjs', '../phase8a/e2e-library.mjs'], ['listening.mjs', './e2e-listening.mjs'],
  ['blindListening.mjs', './e2e-listening.mjs'], ['listeningQuestions.mjs', './e2e-listening.mjs'],
  ['writingCorrection.mjs', './e2e-output.mjs'], ['speakingDebate.mjs', './e2e-output.mjs'],
].map(([file, replacement]) => [new URL(`../../server/${file}`, import.meta.url).href, new URL(replacement, import.meta.url).href]))
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context)
  return context.parentURL === main && replacements[resolved.url] ? { url: replacements[resolved.url], shortCircuit: true } : resolved
} })
