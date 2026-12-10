import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { renderBook, recognizeBook, cacheRoot } from './prepare.mjs'
import { detectBookCircles, recognizeBookCircles } from './circle-cache.mjs'
import { importBook, verifyBook } from './import.mjs'
import { outputRoot, withBookLock, readJson, optionalJson, writeJson, fileHash, safePath, noSymlinks, digest } from './storage.mjs'

const BOOK_IDS = ['gp-intermediaire', 'vp-a2b1']
export const FULL_COUNTS = { 'gp-intermediaire': { questions: 270, answers: 65 }, 'vp-a2b1': { questions: 212, answers: 30 } }

/** Read-only sources, page-level reuse including already recognized circle crops.
 * Do not copy source manifests over the destination's full-book manifests. */
export async function seedCaches(options) {
  const sources = options.fromContent ?? []
  if (!sources.length) throw new Error('seed 需要 --from-content；可重复提供旧小样和审核内容库')
  const to = await outputRoot(options.to, sources), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const plans = [], pages = new Map(), evidence = []
    let circleTemplate = null
    for (const root of sources) {
      const source = cacheRoot(resolve(root), options.book), r = await readJson(join(source, 'render.json')), o = await readJson(join(source, 'recognized.json'))
      if (r.book !== options.book || o.book !== options.book || o.renderFingerprint !== r.fingerprint) throw new Error('源渲染与识别清单不符')
      const copy = async (path, expected) => {
        const input = await safePath(source, path), hash = await fileHash(input)
        if (expected && expected !== hash) throw new Error('源缓存指纹不符')
        const output = join(cache, path)
        await noSymlinks(output, { missing: true })
        const existing = await fileHash(output).catch((e) => { if (e.code === 'ENOENT') return null; throw e })
        if (existing && existing !== hash) throw new Error('目标缓存内容冲突；使用新的 --to')
        const prior = plans.find((p) => p.output === output)
        if (prior && prior.hash !== hash) throw new Error('两个源缓存内容冲突')
        if (!prior && !existing) plans.push({ input, output, hash })
      }
      for (const [role, doc] of Object.entries(o.documents)) for (const e of doc.pages) {
        const meta = await readJson(await safePath(source, e.metadata)), text = await readJson(await safePath(source, e.text))
        if (meta.pngHash !== e.pngHash || meta.sourceHash !== doc.sourceHash || text.pngHash !== e.pngHash || text.pdfPage !== e.pdfPage || text.role !== role) throw new Error('源页元数据不符')
        await copy(e.image, e.pngHash); await copy(e.metadata); await copy(e.text, e.textHash)
      }
      const circles = await optionalJson(join(source, 'circles/detected.json'))
      if (circles) {
        circleTemplate = circles
        if (circles.recognizedFingerprint !== o.fingerprint || circles.fingerprint !== digest(JSON.stringify({ ...circles, fingerprint: undefined }))) throw new Error('源圆底缓存指纹不符')
        for (const page of circles.pages) {
          for (const c of page.markers) {
            await copy(c.crop, c.cropHash)
            const prior = await optionalJson(join(source, `${c.crop}.vision.json`))
            if (prior?.cropHash === c.cropHash) await copy(`${c.crop}.vision.json`)
          }
          pages.set(`${page.role}:${page.pdfPage}`, page)
        }
      }
      evidence.push({ root: resolve(root), renderFingerprint: r.fingerprint, recognizedFingerprint: o.fingerprint })
    }
    // All sources have been validated before the first write.
    for (const p of plans) { await mkdir(dirname(p.output), { recursive: true }); await copyFile(p.input, p.output); if (await fileHash(p.output) !== p.hash) throw new Error('复制期间源缓存变化') }
    const previous = await optionalJson(join(cache, 'circles/detected.json'))
    if (!previous && pages.size) {
      const merged = { ...circleTemplate, pages: [...pages.values()] }
      merged.fingerprint = digest(JSON.stringify({ ...merged, fingerprint: undefined }))
      await writeJson(join(cache, 'circles/detected.json'), merged)
    }
    await writeJson(join(cache, 'review2-seed.json'), { version: 1, book: options.book, sources: evidence, filesCopied: plans.length })
    return { book: options.book, filesCopied: plans.length, sourceCount: sources.length }
  })
}

function fullScope(manifest, book) {
  for (const [role, count] of Object.entries(FULL_COUNTS[book])) {
    const doc = manifest.documents[role]
    if (doc.totalPages !== count || doc.pages.length !== count || doc.selection.length !== count || doc.selection.some((n, i) => n !== i + 1) || doc.exercisePages) throw new Error(`${book} ${role} 不是预期的整书 ${count} 页`)
  }
}

export async function runReview2(command, options) {
  if (!['seed', 'render', 'recognize', 'detect', 'digits', 'import', 'verify'].includes(command)) throw new Error('命令：run-review2.mjs seed|render|recognize|detect|digits|import|verify --to 新内容库')
  const books = options.book ? [options.book] : BOOK_IDS
  if (books.some((b) => !BOOK_IDS.includes(b))) throw new Error('本轮仅支持 GP 中级和 VP A2-B1')
  const to = await outputRoot(options.to), results = []
  for (const book of books) {
    const params = { ...options, book, to, from: options.from ?? join(homedir(), 'Documents/法语学习/private-data/books/语法'), fullBook: true, requireCircles: true, alignItems: true, progress: options.progress ?? console.error }
    if (command === 'seed') { results.push(await seedCaches(params)); continue }
    const marker = await readJson(join(cacheRoot(to, book), 'review2-seed.json'))
    if (marker.book !== book || marker.version !== 1) throw new Error('请先用 seed 建立新的第 2 轮内容库')
    if (command === 'render') { const r = await renderBook(params); fullScope(r, book); results.push({ book, phase: command }); continue }
    fullScope(await readJson(join(cacheRoot(to, book), 'render.json')), book)
    const action = { recognize: recognizeBook, detect: detectBookCircles, digits: recognizeBookCircles }[command]
    if (action) { await action(params); results.push({ book, phase: command }); continue }
    fullScope(await readJson(join(cacheRoot(to, book), 'recognized.json')), book)
    if (command === 'import') await importBook(params)
    const directory = join(to, 'books', book), result = await verifyBook(directory), manifest = await readJson(join(directory, 'manifest.json'))
    fullScope(manifest, book)
    if (!manifest.underlineVersion || !manifest.circleRecognition) throw new Error('此产物缺少第 2 轮图像检测或数字识别')
    results.push({ ...result, report: join(directory, 'report.md') })
  }
  if (['import', 'verify'].includes(command)) await writeJson(join(to, 'books', `review2-full${options.book ? '-' + options.book : ''}.json`), { books: results, blindCheck: 'not-run' })
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, 'from-content': { type: 'string', multiple: true }, textbooks: { type: 'string' }, points: { type: 'string' }, review: { type: 'string' }, numbering: { type: 'string' } } })
  await runReview2(positionals[0], { ...values, fromContent: values['from-content'], pointsFile: values.points }).then((r) => console.log(JSON.stringify(r, null, 2))).catch((e) => { console.error(e.message); process.exitCode = 1 })
}
