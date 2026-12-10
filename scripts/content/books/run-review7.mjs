import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { renderBook, recognizeBook, cacheRoot } from './prepare.mjs'
import { detectBookCircles, recognizeBookCircles } from './circle-cache.mjs'
import { importBook, verifyBook } from './import.mjs'
import { numberPages } from './numbering.mjs'
import { outputRoot, readJson, writeJson, safePath } from './storage.mjs'

export const REVIEW7_COUNTS = { questions: 209, answers: 33 }
export function verifyFullScope(manifest) {
  for (const [role, count] of Object.entries(REVIEW7_COUNTS)) {
    const doc = manifest.documents?.[role]
    if (!doc || doc.totalPages !== count || doc.pages.length !== count || doc.selection.length !== count
      || doc.selection.some((n, i) => n !== i + 1) || doc.exercisePages) throw new Error(`VP B2-C1 ${role} 需要完整 ${count} 页`)
  }
}
export function footerAudit(pages, suppliedRule) {
  const numbered = numberPages(pages, suppliedRule), rule = numbered.printedPageOffset
  const observed = numbered.pages.filter((p) => p.observedPageNumbers.length === 1)
  const consistent = rule ? observed.filter((p) => p.observedPageNumbers[0] - p.pdfPage === rule.offset).length : 0
  return { printedPageOffset: rule, footerObservations: observed.length, consistent,
    consistency: observed.length ? consistent / observed.length : null,
    unresolvedPdfPages: numbered.pages.filter((p) => p.page === null).map((p) => p.pdfPage), issues: numbered.issues }
}

/** Claude runs the native render/Vision steps outside the sandbox. No implicit
 * recognition in import; no guessed numbering or automatic approved TOC. */
export async function runReview7(command, options) {
  if (!['render', 'recognize', 'detect', 'digits', 'import', 'verify'].includes(command)) throw new Error('命令：run-review7.mjs render|recognize|detect|digits|import|verify --to 新内容库')
  if (options.book && options.book !== 'vp-b2c1') throw new Error('此导入命令只处理 VP B2-C1')
  const book = 'vp-b2c1', to = await outputRoot(options.to), cache = cacheRoot(to, book)
  const params = { ...options, book, to, from: options.from ?? join(homedir(), 'Documents/法语学习/private-data/books/语法'),
    fullBook: true, requireCircles: true, alignItems: true, progress: options.progress ?? console.error }
  if (command === 'render') { verifyFullScope(await renderBook(params)); return { book, phase: command } }
  verifyFullScope(await readJson(join(cache, 'render.json')))
  const action = { recognize: recognizeBook, detect: detectBookCircles, digits: recognizeBookCircles }[command]
  if (action) { await action(params); return { book, phase: command } }
  const recognized = await readJson(join(cache, 'recognized.json'))
  verifyFullScope(recognized)
  const supplied = options.numbering ? await readJson(options.numbering) : null
  if (supplied && supplied.book !== book) throw new Error('页码规则书号不符')
  const audit = {}
  for (const role of ['questions', 'answers']) {
    const pages = await Promise.all(recognized.documents[role].pages.map(async (p) => readJson(await safePath(cache, p.text))))
    audit[role] = footerAudit(pages, supplied?.[role])
  }
  await writeJson(join(cache, 'review7-numbering-audit.json'), audit)
  if (Object.values(audit).some((a) => !a.printedPageOffset || a.consistency < 0.8 || a.footerObservations < 2)) {
    throw new Error('页脚尚不足以确认印刷页规则；查看 review7-numbering-audit.json，Claude 核对页图后提供 --numbering')
  }
  if (command === 'import') await importBook(params)
  const directory = join(to, 'books', book), result = await verifyBook(directory), manifest = await readJson(join(directory, 'manifest.json'))
  verifyFullScope(manifest)
  if (!manifest.underlineVersion || !manifest.circleRecognition) throw new Error('缺少横线检测或圆底编号识别')
  for (const role of ['questions', 'answers']) if (JSON.stringify(manifest.documents[role].printedPageOffset) !== JSON.stringify(audit[role].printedPageOffset)) throw new Error('页码规则与导入清单不符')
  const exercises = await readJson(join(directory, 'exercises.json'))
  const summary = { ...result, totalItems: exercises.reduce((n, e) => n + e.itemAlignment.items.length, 0), footerAudit: audit,
    chapterTable: 'pending-claude', unitMapping: 'not-applied', blindCheck: 'not-run', report: join(directory, 'report.md') }
  await writeJson(join(to, 'books', 'review7-import.json'), summary)
  return summary
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { to: { type: 'string' }, from: { type: 'string' }, numbering: { type: 'string' } } })
    if (positionals.length !== 1) throw new Error('需要一个导入步骤')
    console.log(JSON.stringify(await runReview7(positionals[0], values), null, 2))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
