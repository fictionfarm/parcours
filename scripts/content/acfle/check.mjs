import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { blind } from './blind.mjs'
import { review, buildBank } from './review.mjs'
import { candidates } from './candidates.mjs'
import { duplicates } from './duplicates.mjs'

export async function check(command, options) {
  switch (command) {
    case 'blind-dry-run': return blind(options)
    case 'blind-run': return blind({ ...options, run: true })
    case 'review': return review(options)
    case 'build': return buildBank(options)
    case 'candidates': return candidates(options)
    case 'duplicates': return duplicates(options)
    default: throw new Error('命令应为 blind-dry-run、blind-run、review、build、candidates 或 duplicates')
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(
      ['from', 'to', 'results', 'decisions', 'candidates', 'grammar', 'books'].map((key) => [key, { type: 'string' }])) })
    if (positionals.length !== 1) throw new Error('需要一个子命令')
    console.log(JSON.stringify(await check(positionals[0], values), null, 2))
  } catch (error) { console.error(`ac-fle 核对失败（${error.code ?? 'CHECK_FAILED'}）：${error.message}`); process.exitCode = 1 }
}
