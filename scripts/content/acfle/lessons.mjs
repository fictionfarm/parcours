import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inventory } from './lesson-data.mjs'
import { draftLessons } from './lesson-draft.mjs'
import { reviewLessons } from './lesson-review.mjs'

export async function lessons(command, options) {
  switch (command) {
    case 'inventory': return inventory(options)
    case 'dry-run': return draftLessons(options)
    case 'run': return draftLessons({ ...options, run: true })
    case 'review': return reviewLessons(options)
    default: throw new Error('命令应为 inventory、dry-run、run 或 review')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true,
      options: Object.fromEntries(['from', 'to', 'toc', 'grammar', 'results', 'decisions'].map((key) => [key, { type: 'string' }])) })
    if (positionals.length !== 1) throw new Error('需要一个子命令')
    console.log(JSON.stringify(await lessons(positionals[0], values), null, 2))
  } catch (error) {
    const message = error instanceof SyntaxError ? '输入 JSON 格式无效，请在私有目录检查' : error.message
    console.error(`ac-fle 课程处理失败（${error.code ?? 'LESSONS_FAILED'}）${message}`)
    process.exitCode = 1
  }
}
