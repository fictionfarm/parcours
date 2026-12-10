import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { writeFile } from 'node:fs/promises'
import { prepareReviewSample } from './sample.mjs'
import { cacheRoot } from './prepare.mjs'
import { detectBookCircles, recognizeBookCircles } from './circle-cache.mjs'
import { importBook, verifyBook } from './import.mjs'
import { outputRoot, readJson, writeJson, noSymlinks } from './storage.mjs'

export async function runReview1(command, options) {
  if (!['prepare', 'detect', 'recognize', 'import', 'verify'].includes(command)) throw new Error('命令：run-review1.mjs prepare|detect|recognize|import|verify --to 临时内容库')
  const books = options.book ? [options.book] : ['gp-intermediaire', 'vp-a2b1']
  if (books.some((b) => !['gp-intermediaire', 'vp-a2b1'].includes(b))) throw new Error('本轮仅支持两本小样')
  const to = await outputRoot(options.to), results = []
  for (const book of books) {
    const params = { ...options, to, book, requireCircles: true, progress: options.progress ?? console.error }
    if (command === 'prepare') { results.push(await prepareReviewSample(params)); continue }
    const source = await readJson(join(cacheRoot(to, book), 'recognized.json'))
    if (source.sampleSelection?.method !== 'exercise-banner-and-answer-targets') throw new Error('此目录不是 prepare 创建的审核小样；原小样只读，请先用不同 --to 运行 prepare')
    if (command === 'detect') { const r = await detectBookCircles(params); results.push({ book, circles: r.pages.reduce((n, p) => n + p.markers.length, 0), vision: 'not-run' }); continue }
    if (command === 'recognize') { const r = await recognizeBookCircles(params); results.push({ book, circles: r.pages.reduce((n, p) => n + p.markers.length, 0), recognized: r.pages.reduce((n, p) => n + p.markers.filter((c) => c.recognizedNumber !== null).length, 0) }); continue }
    if (command === 'import') await importBook(params)
    const directory = join(to, 'books', book), verified = await verifyBook(directory), report = await readJson(join(directory, 'report.json'))
    if (!report.sampleSelection || !report.circleRecognition) throw new Error('产物不是审核第 1 轮的小样；先运行 prepare/detect/recognize')
    results.push({ ...verified, circleRecognition: report.circleRecognition, exerciseCounts: report.exerciseCounts, unmatched: report.unmatched,
      report: join(directory, 'report.md'), examples: report.examples, issues: report.issues })
  }
  if (['import', 'verify'].includes(command)) {
    const path = join(to, 'books', `review1-sample${options.book ? '-' + options.book : ''}`)
    const summary = { books: results, completeBookSet: books.length === 2, targetPassed: results.every((r) => r.sampleAcceptance?.targetPassed),
      humanReview: 'not-run', meaning: '结构统计门槛；不代表 OCR 正确、逐题完整或通过盲做。' }
    await writeJson(`${path}.json`, summary); await noSymlinks(`${path}.md`, { missing: true })
    await writeFile(`${path}.md`, ['# 阶段 3b 审核第 1 轮小样', '', summary.meaning, '',
      '| 书 | 解析页 | paired | paired 比例 | 达到门槛 |', '| --- | ---: | ---: | ---: | --- |',
      ...results.map((r) => `| ${r.book} | ${r.sampleAcceptance.parsed}/10 | ${r.statistics.paired} | ${(r.sampleAcceptance.pairedRatio * 100).toFixed(1)}% | ${r.sampleAcceptance.targetPassed} |`), '',
      ...results.map((r) => `- ${r.book}：${r.report}`), ''].join('\n'))
    if (!summary.targetPassed) throw new Error(`小样尚未达到解析率 90% / paired 70%；实际报告已保存：${path}.json`)
  }
  return results
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, 'from-content': { type: 'string' }, to: { type: 'string' }, textbooks: { type: 'string' }, points: { type: 'string' }, review: { type: 'string' }, numbering: { type: 'string' } } })
  await runReview1(positionals[0], { ...values, fromContent: values['from-content'], pointsFile: values.points }).then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => { console.error(e.message); process.exitCode = 1 })
}
