import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { draftNotes } from './note-draft.mjs'
import { installFinalNotes, reviewNotes, validateFinalNotes } from './note-review.mjs'

export async function notes(command, options) {
  switch (command) {
    case 'dry-run': return draftNotes(options)
    case 'run': return draftNotes({ ...options, run: true })
    case 'review': return reviewNotes(options)
    case 'validate-final': {
      const { document, ...check } = await validateFinalNotes(options)
      return { ...check, topics: document.notes.length }
    }
    case 'install-final': return installFinalNotes(options)
    default: throw new Error('命令应为 dry-run、run、review、validate-final 或 install-final')
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['from', 'to', 'results', 'final'].map((key) => [key, { type: 'string' }])) })
    if (positionals.length !== 1) throw new Error('需要一个子命令')
    console.log(JSON.stringify(await notes(positionals[0], values), null, 2))
  } catch (error) {
    console.error(`补充讲解处理失败（${error.code ?? 'NOTES_FAILED'}）：${error instanceof SyntaxError ? 'JSON格式无效，请在私有目录核对' : error.message}`)
    process.exitCode = 1
  }
}
