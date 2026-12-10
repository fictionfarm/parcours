import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { BOOKS } from './catalog.mjs'
import { renderBook, recognizeBook } from './prepare.mjs'
import { importBook, verifyBook } from './import.mjs'
import { outputRoot, writeJson, readJson, noSymlinks } from './storage.mjs'

export async function runRound1(command, options) {
  if (!/^(?:sample|full)-(?:render|recognize|import|verify)$/u.test(command)) throw new Error('命令应为 sample/full-render、sample/full-recognize、sample/full-import 或 sample/full-verify')
  const [mode, action] = command.split('-'), to = await outputRoot(options.to)
  const books = options.book ? [options.book] : ['gp-intermediaire', 'vp-a2b1']
  if (books.some((id) => !['gp-intermediaire', 'vp-a2b1'].includes(id))) throw new Error('本轮仅支持 gp-intermediaire 和 vp-a2b1')
  const results = []
  for (const book of books) {
    const params = { ...options, book, to, from: options.from ?? join(homedir(), 'Documents/法语学习/private-data/books/语法'),
      ...(mode === 'sample' ? BOOKS[book].sample : {}), progress: console.error }
    if (action === 'render') { const r = await renderBook(params); results.push({ book, phase: action, fingerprint: r.fingerprint }); continue }
    if (action === 'recognize') { const r = await recognizeBook(params); results.push({ book, phase: action, fingerprint: r.fingerprint }); continue }
    const directory = join(to, 'books', book)
    if (action === 'import') await importBook(params)
    const verified = await verifyBook(directory), report = await readJson(join(directory, 'report.json'))
    if (mode === 'sample' && !report.sampleAcceptance || mode === 'full' && report.importMode !== 'full') throw new Error(`${book} 的产物范围与命令不符`)
    results.push({ ...verified, report: join(directory, 'report.md'), examples: report.examples, issues: report.issues,
      recognitionEvidence: 'hashed-page-cache-readback', humanReview: 'not-run' })
  }
  if (['import', 'verify'].includes(action)) {
    const suffix = options.book ? `-${options.book}` : '', stem = join(to, 'books', `round1-${mode}${suffix}`)
    const summary = { books: results, completeBookSet: books.length === 2,
      sampleCoveragePassed: mode === 'sample' ? results.every((r) => r.sampleAcceptance?.coveragePassed) : null,
      meaning: '识别结果已导入并回读；配对只比较结构数量，未做盲做或看图验收。' }
    await writeJson(`${stem}.json`, summary)
    await noSymlinks(`${stem}.md`, { missing: true })
    await writeFile(`${stem}.md`, [`# 阶段 3b 第 1 轮 · ${mode}`, '', summary.meaning, '',
      '| 书 | paired | count-mismatch | no-answer | no-exercise | free |', '| --- | ---: | ---: | ---: | ---: | ---: |',
      ...results.map((r) => `| ${r.book} | ${r.statistics.paired} | ${r.statistics['count-mismatch']} | ${r.statistics['no-answer']} | ${r.statistics['no-exercise']} | ${r.statistics.free} |`), '',
      ...results.map((r) => `- ${r.book}：${r.report}`), '', `小样页覆盖：${summary.sampleCoveragePassed ?? '不适用'}；人工验收：未运行。`, ''].join('\n'))
    if (mode === 'sample' && !summary.sampleCoveragePassed) throw new Error(`10 页小样覆盖未通过；统计已写到 ${stem}.json，请检查未识别页和结构标注`)
  }
  return results
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, textbooks: { type: 'string' }, points: { type: 'string' }, review: { type: 'string' }, numbering: { type: 'string' }, dpi: { type: 'string' } } })
  await runRound1(positionals[0], { ...values, pointsFile: values.points }).then((r) => console.log(JSON.stringify(r.map(({ book, statistics }) => ({ book, statistics })), null, 2))).catch((e) => { console.error(e.message); process.exitCode = 1 })
}
