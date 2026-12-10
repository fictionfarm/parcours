// Explicit test-only preload. Shipping code has no fixture switch.
import { registerHooks } from 'node:module'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
if (process.env.PARCOURS_LISTENING_V2_FIXTURE !== '1' || process.env.PARCOURS_MAC_APP !== '0') throw new Error('仅供盲听加强自编夹具')
const root = await realpath(tmpdir())
for (const path of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_LISTENING_EVIDENCE]) {
  if (!path || !(await realpath(path)).startsWith(root + sep)) throw new Error('夹具、学习档案和证据目录必须在系统临时目录')
}
globalThis.fetch = async () => { throw new Error('盲听加强夹具禁止外部网络') }
const main = new URL('../../server/index.mjs', import.meta.url).href
const replacements = Object.fromEntries([
  ['listeningQuestions.mjs', './e2e-engine.mjs'], ['listeningRetell.mjs', './e2e-engine.mjs'],
  ['blindListening.mjs', './e2e-engine.mjs'], ['listening.mjs', './e2e-engine.mjs'],
  ['private-library.mjs', '../phase8a/e2e-library.mjs'],
].map(([file, replacement]) => [new URL(`../../server/${file}`, import.meta.url).href, new URL(replacement, import.meta.url).href]))
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context)
  // Protect every provider import, not just the top-level route.
  if (/\/server\/(codex|readingProvider)\.mjs$/u.test(resolved.url) && !context.parentURL?.endsWith('/e2e-providers.mjs')) {
    return { url: new URL('./e2e-providers.mjs', import.meta.url).href, shortCircuit: true }
  }
  return context.parentURL === main && replacements[resolved.url] ? { url: replacements[resolved.url], shortCircuit: true } : resolved
} })
