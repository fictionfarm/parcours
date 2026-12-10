import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { renderBook, recognizeBook } from '../prepare.mjs'
import { writeJson, readJson } from '../storage.mjs'
import { bookInfo, inventory, privateOutput } from './common.mjs'
import { splitBook, readPaired } from './import.mjs'
import { audioProposals } from './audio.mjs'
import { blind, review } from './blind.mjs'
import { buildBank, installBank } from './bank.mjs'

export async function run(command, options) {
  if (command === 'install') return installBank(options)
  const book = options.book; bookInfo(book)
  if (command === 'inventory' || command === 'render') {
    const to = await privateOutput(options.to, [options.from]), data = await inventory(options.from, book)
    await writeJson(join(to, 'prep-inventory', `${book}.json`), data)
    if (command === 'render') await renderBook({ book, to, questions: data.documents.questions.path, answers: data.documents.answers.path, dpi: 180, progress: console.error })
    return { book, documents: Object.fromEntries(Object.entries(data.documents).map(([role, d]) => [role, { pages: d.pages, sha256: d.sha256 }])), tracks: data.audio.length, skipped: data.skipped.length }
  }
  if (command === 'recognize') { const to = await privateOutput(options.to); await recognizeBook({ book, to, forceVision: true, progress: console.error }); return { book, recognized: true } }
  if (command === 'split') return splitBook({ ...options, fromWork: options.from })
  if (['blind-dry-run', 'blind-run', 'review', 'bank', 'audio-proposals'].includes(command)) {
    const data = await readJson(join(options.from, 'paired.json'))
    if (data.book !== book) throw new Error('--book 与切分内容不符')
    if (command === 'audio-proposals') return audioProposals(await readPaired(options.from), options)
    if (command.startsWith('blind-')) return blind({ ...options, run: command === 'blind-run' })
    if (command === 'review') return review(options)
    return buildBank(options)
  }
  throw new Error('命令：inventory | render | recognize | split | blind-dry-run | blind-run | review | bank | audio-proposals | install')
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      ...Object.fromEntries(['book', 'from', 'to', 'layout', 'results', 'decisions', 'review-from', 'backup'].map((k) => [k, { type: 'string' }])),
      'replace-prep': { type: 'boolean' },
    } })
    if (positionals.length !== 1) throw new Error('请指定一个步骤')
    console.log(JSON.stringify(await run(positionals[0], values), null, 2))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
