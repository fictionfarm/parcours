#!/usr/bin/env node
// No implicit profile paths: CLI callers must name the authorized learning directory.
import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createUtilityService, magazineUtilityCatalogue } from '../../server/pruning.mjs'
import { createPruningStore, PruningError } from '../../server/pruning-store.mjs'

export async function runPruningCli(args, print = console.log) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    learn: { type: 'string' }, content: { type: 'string' }, list: { type: 'string' }, input: { type: 'string' },
    apply: { type: 'boolean' }, force: { type: 'boolean' }, undo: { type: 'string' }, 'cahiers-index': { type: 'string' },
  } })
  if (!values.learn || positionals.length !== 1 || !['generate', 'decide', 'undo'].includes(positionals[0])) throw new PruningError('用法：pruning.mjs generate|decide|undo --learn <指定学习目录>；generate 另需 --content。')
  const directory = resolve(values.learn), store = createPruningStore(directory)
  if (positionals[0] === 'generate') {
    if (!values.content || values.apply || values.input || values.undo) throw new PruningError('生成清单需要 --content <指定内容目录>。')
    const service = createUtilityService({ directory, content: resolve(values.content), extraMaterials: async () => values['cahiers-index']
      ? magazineUtilityCatalogue(JSON.parse(await readFile(resolve(values['cahiers-index']), 'utf8'))) : [] })
    const result = await service.generate({ force: values.force })
    print(JSON.stringify({ generated: result.generated, listId: result.list?.id ?? null, candidates: result.list?.candidates.length ?? 0 }))
    return result
  }
  const preview = (rows) => print(JSON.stringify({ apply: Boolean(values.apply), decisions: rows }, null, 2))
  if (positionals[0] === 'undo') {
    if (!values.undo || values.input) throw new PruningError('恢复需要 --undo <原决定 id>。')
    return store.undo(values.undo, { executor: 'claude', apply: values.apply, print: preview })
  }
  if (!values.list || !values.input) throw new PruningError('写决定需要 --list YYYY-MM-DD --input <JSON 文件>；加 --apply 才写入。')
  const input = JSON.parse(await readFile(resolve(values.input), 'utf8'))
  return store.decide(values.list, Array.isArray(input) ? input : [input], { apply: values.apply, print: preview })
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runPruningCli(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1 })
}
