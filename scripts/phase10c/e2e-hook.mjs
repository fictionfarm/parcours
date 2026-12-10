// Test-only preload. Every fixture is authored and every remote/model call fails closed.
import { registerHooks } from 'node:module'
import { realpath, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
if (process.env.PARCOURS_PHASE10C_FIXTURE !== '1' || process.env.PARCOURS_MAC_APP !== '0') throw new Error('仅供阶段 10c 隔离夹具')
const temp = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_LEARN_DIR, process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_TASK_EVIDENCE]) {
  if (!value || !(await realpath(value)).startsWith(temp + sep)) throw new Error('夹具和证据必须在指定临时目录')
}
if (await readFile(join(process.env.PARCOURS_LEARN_DIR, '.phase10b2-fixture'), 'utf8') !== 'authored-only\n') throw new Error('夹具标记缺失')
const main = new URL('../../server/index.mjs', import.meta.url).href
const replacements = new Map([
  ['tasks.mjs', '../phase10b2/e2e-service.mjs'], ['listeningQuestions.mjs', '../phase10b2/e2e-listening.mjs'], ['listening.mjs', '../phase10b2/e2e-listening.mjs'], ['blindListening.mjs', '../phase10b2/e2e-listening.mjs'],
  ['speaking.mjs', './e2e-speaking.mjs'], ['exams/index.mjs', '../phase10a/e2e-exams.mjs'], ['pruning.mjs', '../phase10a/e2e-pruning.mjs'], ['private-library.mjs', '../phase8a/e2e-library.mjs'],
].map(([file, replacement]) => [new URL(`../../server/${file}`, import.meta.url).href, new URL(replacement, import.meta.url).href]))
registerHooks({ resolve(specifier, context, next) {
  const resolved = next(specifier, context)
  if (/\/server\/(codex|readingProvider)\.mjs$/u.test(resolved.url) && !context.parentURL?.endsWith('/e2e-providers.mjs')) return { url: new URL('../listening-v2/e2e-providers.mjs', import.meta.url).href, shortCircuit: true }
  const replacement = context.parentURL === main && replacements.get(resolved.url)
  return replacement ? { url: replacement, shortCircuit: true } : resolved
} })
globalThis.fetch = async () => { throw new Error('阶段 10c 夹具禁止外部网络请求') }
