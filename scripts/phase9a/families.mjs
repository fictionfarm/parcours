// Exports private review material only to an explicitly selected directory outside Git.
import { readFile, mkdir, writeFile, lstat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import points from '../../content/grammar/points.json' with { type: 'json' }
import { GRAMMAR_BANK, SYLLABI, unitSyllabus } from '../../src/learn/unitExercises.mjs'
import { adaptAcfle } from '../../src/learn/acfle.mjs'
import { verifiedAcfle } from '../../server/acfle/verification.mjs'
import { BOOK_IDS, validateBank, validateToc, chapterForPage } from '../../server/books/schema.mjs'
import { noSymlinks, safePath } from '../../server/textbooks/paths.mjs'

export const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const sha256 = (raw) => createHash('sha256').update(raw).digest('hex')
const read = async (root, name) => readFile(await safePath(root, name), 'utf8')
const optional = async (root, name) => { try { return await read(root, name) } catch (e) { if (e.code === 'ENOENT') return undefined; throw e } }

export async function outsideRepository(destination) {
  const path = resolve(destination)
  await noSymlinks(path, { missing: true })
  for (let cursor = path; ; cursor = dirname(cursor)) {
    if (cursor === repository || await lstat(join(cursor, '.git')).then(() => true, (e) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false; throw e })) throw new Error('输出必须在仓库外')
    if (dirname(cursor) === cursor) break
  }
  return path
}

function family(familyId, source, title, levels, units, items) {
  return { familyId, source, title, levels: [...new Set(levels)].filter(Boolean).sort(), units: [...new Set(units)].sort(),
    counts: Object.fromEntries(['choice', 'cloze', 'form'].map((type) => [type, items.filter((q) => q.type === type).length])),
    samples: items.slice(0, 2).map((q) => q.prompt) }
}
/** Same reviewed source gates as runtime. No model, no private-content writes. */
export async function collectFamilies(content) {
  const families = points.points.map((point) => family(point.key, 'grammar', point.label, [point.level],
    SYLLABI.flatMap((syllabus) => Object.keys(syllabus.units).filter((unit) => unitSyllabus(syllabus.book, unit).points.includes(point.key)).map((unit) => `${syllabus.book}:${unit}`)),
    GRAMMAR_BANK.filter((q) => q.point === point.key)))
  const sources = [{ source: 'grammar', familyIds: points.points.map((p) => p.key), hashes: {} }]
  const acfleRoot = join(content, 'acfle'), unitRaw = await optional(acfleRoot, 'unit-map.json')
  if (unitRaw) {
    const raw = await read(acfleRoot, 'exercises.json'), map = JSON.parse(unitRaw), items = JSON.parse(raw)
    if (map.schemaVersion !== 1 || map.status !== 'approved' || map.reviewedBy !== 'Claude' || !Number.isFinite(Date.parse(map.reviewedAt))
      || map.exercisesSha256 !== sha256(raw) || !map.units || !Array.isArray(items)) throw new Error('ac-fle 单元映射或来源哈希无效')
    const ids = new Set(Object.values(map.units).flat())
    if ([...ids].some((id) => !items.some((q) => q.id === id))) throw new Error('ac-fle 单元映射含未知题号')
    const selected = items.filter((q) => ids.has(q.id) && verifiedAcfle(q)), pages = [...new Set(selected.map((q) => q.sourceRef.id))].sort()
    const catalogueRaw = await optional(acfleRoot, 'manifest.json'), catalogue = catalogueRaw ? JSON.parse(catalogueRaw).pages ?? [] : []
    for (const page of pages) {
      const rows = selected.filter((q) => q.sourceRef.id === page), rowIds = new Set(rows.map((q) => q.id))
      families.push(family(`acfle:${page}`, 'acfle', catalogue.find((p) => p.slug === page)?.title ?? rows[0].sourceRef.label,
        rows.map((q) => q.level), Object.entries(map.units).filter(([, values]) => values.some((id) => rowIds.has(id))).map(([unit]) => unit),
        adaptAcfle(rows, { level: 'A1' }, () => {})))
    }
    sources.push({ source: 'acfle', familyIds: pages.map((page) => `acfle:${page}`), hashes: { exercisesSha256: sha256(raw) } })
  }
  const booksRoot = join(content, 'books'), manifestRaw = await optional(booksRoot, 'manifest.json')
  if (manifestRaw) {
    const manifest = JSON.parse(manifestRaw)
    if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.books) || manifest.books.some((b) => !BOOK_IDS.includes(b.id))
      || new Set(manifest.books.map((b) => b.id)).size !== manifest.books.length) throw new Error('练习书清单无效')
    for (const entry of manifest.books) {
      const raw = await read(booksRoot, `${entry.id}/bank.json`), tocRaw = await read(booksRoot, `${entry.id}/toc.json`)
      const hashes = { bankSha256: sha256(raw), tocSha256: sha256(tocRaw) }
      if (hashes.bankSha256 !== entry.bankSha256 || hashes.tocSha256 !== entry.tocSha256) throw new Error('练习书来源哈希不符')
      const toc = validateToc(JSON.parse(tocRaw), entry.id), items = validateBank(JSON.parse(raw), entry.id, toc)
      const chapters = toc.chapters.filter((c) => c.units.length)
      for (const chapter of chapters) {
        const rows = items.filter((q) => chapterForPage(toc, q.page) === chapter)
        families.push(family(`${entry.id}:${chapter.number}`, 'books', chapter.title, rows.map((q) => q.bookLevel), chapter.units,
          rows.map((q) => ({ ...q, type: q.type === 'sentence' ? 'form' : q.type }))))
      }
      sources.push({ source: 'books', bookId: entry.id, familyIds: chapters.map((c) => `${entry.id}:${c.number}`), hashes })
    }
  }
  return { schemaVersion: 1, families, sources }
}

export async function exportFamilies(content, output) {
  const destination = await outsideRepository(output), result = await collectFamilies(content)
  await mkdir(destination, { recursive: true })
  await writeFile(join(destination, 'families.json'), `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  const template = { schemaVersion: 1, topics: { schemaVersion: 1, reviewedBy: 'Claude', reviewedAt: '', topics: [] },
    maps: result.sources.map(({ source, bookId, familyIds, hashes }) => ({ schemaVersion: 1, reviewedBy: 'Claude', reviewedAt: '', source, ...(bookId ? { bookId } : {}), ...hashes,
      mappings: familyIds.map((familyId) => ({ familyId, topic: null, reason: '' })) })) }
  await writeFile(join(destination, 'mapping-template.json'), `${JSON.stringify(template, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  return { families: result.families.length, sources: result.sources.length }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { content: { type: 'string' }, output: { type: 'string' } } })
    if (!values.content || !values.output) throw new Error('需要 --content 和 --output')
    console.log(JSON.stringify(await exportFamilies(values.content, values.output)))
  } catch (e) { console.error(`导出失败：${e instanceof SyntaxError ? 'JSON 格式无效' : e.message}`); process.exitCode = 1 }
}
