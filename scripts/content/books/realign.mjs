import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { readRecoverySource, recoveredExercises, readAlignedBook } from './aligned-input.mjs'
import { RECOVERY_VERSION } from './recovery.mjs'
import { alignmentDiagnostics } from './alignment-diagnostics.mjs'
import { outputRoot, fileHash, writeJson, optionalJson, digest } from './storage.mjs'
import { BOOK_IDS, validateToc } from '../../../server/books/schema.mjs'

export async function runRealign({ fromContent, toc, to, baseline, books, geometry }) {
  if (!fromContent || !toc) throw new Error('需要 --from-content、--toc 和新的 --to')
  const sources = (Array.isArray(fromContent) ? fromContent : [fromContent]).map((p) => resolve(p))
  const selected = books ?? BOOK_IDS
  if (!selected.length || selected.some((b) => !BOOK_IDS.includes(b)) || new Set(selected).size !== selected.length) throw new Error('离线对齐书号无效或重复')
  const root = await outputRoot(to, [...sources, toc, baseline, geometry].filter(Boolean))
  // Fresh output only, so an interrupted run cannot overwrite reviewed results.
  await mkdir(root, { recursive: true })
  await mkdir(join(root, 'books'))
  const reports = {}, proof = []
  for (const book of selected) {
    const found = []
    for (const source of sources) if (await optionalJson(join(source, 'books', book, 'manifest.json'))) found.push(source)
    if (!found.length && !books && book === 'vp-b2c1') continue
    if (found.length !== 1) throw new Error(`${book} 需要且只能有一个原整书来源`)
    const directory = join(found[0], 'books', book), out = join(root, 'books', book)
    const source = await readRecoverySource(directory)
    const tablePath = join(resolve(toc), `${book}.json`), rawTable = await optionalJson(tablePath)
    if (!rawTable && book !== 'vp-b2c1') throw new Error(`${book} 缺少 Claude 章节表`)
    const table = rawTable ? validateToc(rawTable, book) : { book, chapters: [] }
    const paths = [join(directory, 'manifest.json'), join(directory, 'exercises.json'), join(directory, 'answers.json'), ...(rawTable ? [tablePath] : [])]
    let before = source.exercises
    if (baseline && await optionalJson(join(resolve(baseline), 'books', book, 'manifest.json'))) {
      const baseDirectory = join(resolve(baseline), 'books', book), base = await readAlignedBook(baseDirectory)
      if (resolve(base.directory) !== resolve(directory)) throw new Error('对比基线必须来自同一原整书')
      before = base.exercises
      paths.push(...['manifest.json', 'exercises.json', 'answers.json'].map((name) => join(baseDirectory, name)))
    }
    const geometryPath = geometry && join(resolve(geometry), 'books', book, 'geometry.json')
    const measured = geometryPath ? await optionalJson(geometryPath) : null
    if (measured) paths.push(geometryPath)
    const hashes = await Promise.all(paths.map(fileHash)), exercises = recoveredExercises(source, { geometry: measured })
    await writeJson(join(out, 'exercises.json'), exercises)
    await writeFile(join(out, 'answers.json'), await readFile(join(directory, 'answers.json')), { flag: 'wx' })
    if (measured) await writeJson(join(out, 'geometry.json'), measured)
    const files = Object.fromEntries(await Promise.all(['exercises.json', 'answers.json', ...(measured ? ['geometry.json'] : [])].map(async (name) => [name, await fileHash(join(out, name))])))
    const provenance = { version: RECOVERY_VERSION, sourceDirectory: directory, sourceManifestSha256: hashes[0] }
    await writeJson(join(out, 'manifest.json'), { schemaVersion: 1, id: book, title: source.manifest.title, importMode: 'full',
      itemAlignmentVersion: source.manifest.itemAlignmentVersion, underlineVersion: source.manifest.underlineVersion,
      realignment: provenance, files, fingerprint: digest(JSON.stringify({ provenance, files })) })
    await readAlignedBook(out)
    // Every previously aligned snapshot must survive unchanged, including third.
    for (const old of before.filter((e) => e.itemAlignment.status === 'items-aligned')) {
      if (JSON.stringify(exercises.find((e) => e.id === old.id)) !== JSON.stringify(old)) throw new Error(`旧已对齐题发生变化：${old.id}`)
    }
    reports[book] = { ...alignmentDiagnostics(before, exercises, source.answers, table), chapterReview: rawTable ? 'approved' : 'pending-claude',
      totalExercises: exercises.length, totalItems: exercises.reduce((n, e) => n + e.itemAlignment.items.length, 0) }
    for (const [i, path] of paths.entries()) {
      const after = await fileHash(path)
      if (after !== hashes[i]) throw new Error('只读输入发生变化')
      proof.push({ path, before: hashes[i], after })
    }
  }
  await writeJson(join(root, 'alignment-report.json'), reports)
  await writeFile(join(root, 'alignment-report.md'), alignmentMarkdown(reports), { flag: 'wx' })
  await writeJson(join(root, 'readback-proof.json'), { newRequests: 0, sourceFiles: proof })
  return { root, books: Object.fromEntries(Object.entries(reports).map(([book, report]) => [book, { before: report.before, after: report.after }])) }
}
export function alignmentMarkdown(reports) {
  const lines = ['# 第 7 轮离线对齐统计', '', '口径：closed、非图片、整道练习小题完整对齐；不是新增入库数。', '']
  for (const [book, r] of Object.entries(reports)) {
    lines.push(`## ${book}`, '', `练习 ${r.before.closedExercises} → ${r.after.closedExercises}；小题 ${r.before.closedItems} → ${r.after.closedItems}。章节表：${r.chapterReview}。`, '',
      '| 原因 | 未对齐 closed 小题，前 → 后 | 本轮恢复练习 / 小题 |', '| --- | ---: | ---: |',
      ...r.categories.map((c) => `| ${c.label} | ${c.closedItems} → ${c.remainingClosedItems} | ${c.recoveredExercises} / ${c.recoveredItems} |`), '',
      '| 章 | 已对齐练习，前 → 后 | 已对齐小题，前 → 后 |', '| --- | ---: | ---: |',
      ...r.chapters.map((c) => `| ${c.chapter} | ${c.before.closedExercises} → ${c.after.closedExercises} | ${c.before.closedItems} → ${c.after.closedItems} |`), '')
  }
  return lines.join('\n') + '\n'
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { 'from-content': { type: 'string', multiple: true }, toc: { type: 'string' }, to: { type: 'string' }, baseline: { type: 'string' }, book: { type: 'string', multiple: true }, geometry: { type: 'string' } } })
    console.log(JSON.stringify(await runRealign({ fromContent: values['from-content'], toc: values.toc, to: values.to, baseline: values.baseline, books: values.book, geometry: values.geometry }), null, 2))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
