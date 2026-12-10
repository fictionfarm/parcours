import { constants } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, open, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { noSymlinks, safePath } from '../../../server/textbooks/paths.mjs'
import { parsePage, plainText, deduplicate } from './parse.mjs'
import { pageMetadata, inferLevel, inferTopic, buildCandidates } from './metadata.mjs'
import { renderReport } from './report.mjs'
import { readCorpus, rebindMap, corpusFingerprint, privateOutput } from './check-data.mjs'
import { applyDecisions, preserveChecks, reviewDocument } from './review.mjs'

const defaultGrammar = new URL('../../../content/mainline/units-grammar.json', import.meta.url)
const hash = (data) => createHash('sha256').update(data).digest('hex')
const json = (data) => JSON.stringify(data, null, 2) + '\n'
const owned = new Set(['exercises.json', 'manifest.json', 'report.md', 'unit-candidates.json', 'unit-map.json', 'review.json', 'decisions.json'])

async function read(path) {
  await noSymlinks(path)
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try { return await file.readFile('utf8') } finally { await file.close() }
}

async function destination(from, to) {
  if (!from || !to) throw new Error('必须显式指定 --from 原始资料目录和 --to 内容库目录')
  await noSymlinks(from)
  return { input: await realpath(from), output: await privateOutput(to, [from]) }
}

async function loadPages(input) {
  const data = await safePath(input, 'data'), files = (await readdir(data)).filter((name) => name.endsWith('.json')).sort()
  if (!files.length) throw new Error('原始资料目录没有 JSON')
  const pages = [], inputs = []
  for (const name of files) {
    const path = `data/${name}`, raw = await read(await safePath(input, path)), page = JSON.parse(raw)
    if (typeof page.url !== 'string' || typeof page.title !== 'string' || !Array.isArray(page.h5p)) throw new Error(`${name}: 不是有效的 ac-fle 页面`)
    inputs.push({ path, sha256: hash(raw) })
    const htmlPath = `html/${name.replace(/\.json$/u, '.html')}`
    let html = ''
    try { html = await read(await safePath(input, htmlPath)); inputs.push({ path: htmlPath, sha256: hash(html) }) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    pages.push({ page, metadata: pageMetadata(page, html) })
  }
  return { pages, inputs }
}

function tally(items, field) {
  const counts = {}
  for (const item of items) { const key = item[field] ?? 'null'; counts[key] = (counts[key] ?? 0) + 1 }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, 'en')))
}

function choiceSamples(pages, items) {
  const choicePages = pages.filter(({ page }) => page.h5p.some((h) => h.library.startsWith('H5P.SingleChoiceSet ')))
  const selected = Array.from({ length: Math.min(10, choicePages.length) }, (_, i) => choicePages[Math.floor(i * choicePages.length / Math.min(10, choicePages.length))])
  return selected.map(({ page }) => {
    const h5pIndex = page.h5p.findIndex((h) => h.library.startsWith('H5P.SingleChoiceSet ')), h5p = page.h5p[h5pIndex]
    const content = typeof h5p.content === 'string' ? JSON.parse(h5p.content) : h5p.content
    const raw = content.choices[0], originalFirst = plainText(raw.answers[0])
    const item = items.find((item) => item.sources.some((s) => s.url === page.url && s.h5pIndex === h5pIndex && s.questionIndex === 0))
    return { id: item?.id ?? null, url: page.url, h5pId: h5p.id, h5pIndex, questionIndex: 0,
      prompt: plainText(raw.question), originalFirst, importedAnswer: item?.answers[0][0] ?? null,
      dataCheck: item?.answers[0][0] === originalFirst ? 'passed' : 'conflict', linguisticReview: 'pending' }
  })
}

/** All writes are restricted to <to>/acfle and short-lived import siblings. */
export async function importAcfle({ from, to, grammarPath = defaultGrammar, preserveFrom } = {}) {
  const { input, output } = await destination(from, to)
  if (preserveFrom) await privateOutput(output, [preserveFrom])
  const { pages, inputs } = await loadPages(input)
  const grammarRaw = await read(fileURLOrPath(grammarPath)), grammar = JSON.parse(grammarRaw)
  const directories = pages.map(({ page, metadata }) => ({ ...metadata, url: page.url })).filter((d) => d.directoryLevel)
  const rawItems = [], pageRows = [], skipped = [], rejected = [], slugs = new Set()
  let attempted = 0
  for (const { page, metadata } of pages.filter(({ page }) => page.h5p.length)) {
    const level = inferLevel(page, metadata, directories), topic = inferTopic(page)
    const parsed = parsePage(page, { ...level, topic })
    if (slugs.has(parsed.slug)) throw new Error(`重复页面 slug：${parsed.slug}`)
    slugs.add(parsed.slug)
    rawItems.push(...parsed.items); skipped.push(...parsed.skipped); rejected.push(...parsed.rejected); attempted += parsed.attempted
    if (parsed.attempted) pageRows.push({ slug: parsed.slug, title: parsed.title, url: page.url, ...level, topic, rawCount: parsed.attempted, parsedCount: parsed.items.length })
  }
  const deduped = deduplicate(rawItems)
  let items = deduped.items, candidates = buildCandidates(pageRows, items, grammar)
  let exerciseText = json(items), exercisesHash = hash(exerciseText)
  const manifest = {
    schemaVersion: 1, importer: 'parcours-acfle-v1', accuracy: 'original', blindCheck: { status: 'pending', reason: '本轮不调用模型，等待另行盲做核对' },
    exercisesSha256: exercisesHash, grammarSha256: hash(grammarRaw), inputs,
    statistics: { jsonFiles: pages.length, h5pPages: pages.filter(({ page }) => page.h5p.length).length, importedPages: pageRows.length,
      rawExercises: attempted, parsedExercises: rawItems.length, rejectedExercises: rejected.length, exercises: items.length, duplicates: deduped.removed, answerConflicts: deduped.conflicts.length,
      blankSlots: items.reduce((sum, item) => sum + item.blanks, 0), byKind: tally(items, 'kind'), byLevel: tally(items, 'level'), unitCandidates: candidates.counts, unitCandidatesFromA1Pages: candidates.a1Counts },
    pages: pageRows, skipped, rejected, conflicts: deduped.conflicts, choiceSamples: choiceSamples(pages, items),
    choiceConvention: { source: 'https://github.com/h5p/h5p-single-choice-set/blob/master/semantics.json', field: 'choices[].answers', correctIndex: 0 },
  }
  candidates.exercisesSha256 = exercisesHash
  await mkdir(output, { recursive: true })
  const lockPath = join(output, '.acfle-import.lock'), lock = await open(lockPath, 'wx')
  const target = join(output, 'acfle'), stage = join(output, `.acfle-stage-${randomUUID()}`), backup = join(output, `.acfle-backup-${randomUUID()}`)
  let movedOld = false, installed = false
  try {
    await lock.writeFile(String(process.pid))
    await noSymlinks(target, { missing: true })
    let oldFiles = []
    try { oldFiles = await readdir(target) } catch (error) { if (error.code !== 'ENOENT') throw error }
    if (oldFiles.some((name) => !owned.has(name))) throw new Error('目标 acfle 目录含非导入器文件，拒绝覆盖')
    if (oldFiles.length) {
      if (preserveFrom) throw new Error('--preserve 只用于新的输出目录；已有输出会自动保留自身核对结果')
      const old = JSON.parse(await read(await safePath(target, 'manifest.json')))
      if (old.importer !== 'parcours-acfle-v1') throw new Error('目标 acfle 不是本导入器生成，拒绝覆盖')
      for (const name of oldFiles) await safePath(target, name)
    }
    let map, audit
    const prior = preserveFrom || oldFiles.length ? await readCorpus(preserveFrom ?? target) : null
    if (prior) {
      const preserved = preserveChecks(items, applyDecisions(prior.items, prior.decisions))
      items = preserved.items
      exerciseText = json(items); exercisesHash = hash(exerciseText)
      manifest.exercisesSha256 = exercisesHash
      // Preserve reviewed unit order and candidate fields when source content is identical.
      if (corpusFingerprint(items) === prior.fingerprint && prior.candidates) candidates = prior.candidates
      candidates = { ...candidates, exercisesSha256: exercisesHash }
      map = rebindMap(prior.map, prior, items, exerciseText)
      if (preserved.statistics.blind || preserved.statistics.reviews) {
        audit = reviewDocument({ fingerprint: corpusFingerprint(items) }, items)
        manifest.blindCheck = { status: 'retained', counts: audit.counts }
        manifest.preservedChecks = preserved.statistics
      }
    }
    await mkdir(stage)
    const files = { 'exercises.json': exerciseText, 'manifest.json': json(manifest), 'unit-candidates.json': json(candidates), 'report.md': renderReport(manifest, candidates) }
    if (map) files['unit-map.json'] = json(map)
    if (audit) {
      files['review.json'] = json(audit)
      files['decisions.json'] = json({ schemaVersion: 1, sourceFingerprint: corpusFingerprint(items), decisions: items.filter((i) => i.review).map((i) => i.review) })
    }
    for (const [name, value] of Object.entries(files)) {
      await writeFile(join(stage, name), value, { flag: 'wx' })
    }
    const saved = JSON.parse(await readFile(join(stage, 'exercises.json'), 'utf8'))
    if (saved.length !== items.length || hash(await readFile(join(stage, 'exercises.json'))) !== exercisesHash) throw new Error('导入产物回读失败')
    try { await rename(target, backup); movedOld = true } catch (error) { if (error.code !== 'ENOENT') throw error }
    await rename(stage, target); installed = true
    if (movedOld) await rm(backup, { recursive: true })
  } catch (error) {
    if (movedOld && !installed) await rename(backup, target)
    throw error
  } finally {
    await rm(stage, { recursive: true, force: true }); await lock.close(); await rm(lockPath, { force: true })
  }
  return { directory: target, manifest, candidates }
}

function fileURLOrPath(value) { return value instanceof URL ? fileURLToPath(value) : resolve(value) }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' }, grammar: { type: 'string' }, preserve: { type: 'string' }, help: { type: 'boolean' } } })
    if (values.help) console.log('node scripts/content/acfle/import.mjs --from <private-data/acfle> --to <私有临时内容库> [--preserve <旧 acfle 目录>] [--grammar <units-grammar.json>]')
    else {
      const result = await importAcfle({ from: values.from, to: values.to, preserveFrom: values.preserve, grammarPath: values.grammar ?? defaultGrammar })
      console.log(JSON.stringify({ directory: result.directory, statistics: result.manifest.statistics }, null, 2))
    }
  } catch (error) { console.error(`ac-fle 导入失败：${error.message}`); process.exitCode = 1 }
}
