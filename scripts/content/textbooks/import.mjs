import { mkdir, readFile, writeFile, stat, open, rename, rm, mkdtemp } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { sourceRef } from '../../../src/learn/sourceRef.mjs'
import { importEpub } from './epub.mjs'
import { importScans, importAudio } from './scans.mjs'
import { BOOKS, matchTranscripts, validateOutput } from './manifest.mjs'
import { assertSeparate, noSymlinks, safePath, jsonFile, writeJson, listFiles, digest } from './files.mjs'
import { importReport } from './report.mjs'
import { loadGlyphMaps } from './glyph-maps.mjs'
import { addGlyphReport } from './glyph-report.mjs'
import { auditJoinedPages } from './join-audit.mjs'
import { loadLexicon } from './lexicon.mjs'
import { loadScanToc, loadScanReview } from './scan-structure.mjs'
import { TRANSCRIPTION_SEGMENTATION } from './asr-cache.mjs'

export function pageSelection(value) {
  if (!value) return () => true
  const ranges = value.split(',').map((part) => {
    const match = /^(\d+)(?:-(\d+))?$/u.exec(part)
    if (!match) throw new Error('--pages 格式应为 1-20 或 1-5,10')
    const start = +match[1], end = +(match[2] ?? match[1])
    if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start) throw new Error('--pages 页序范围无效')
    return [start, end]
  })
  return (page) => ranges.some(([start, end]) => page >= start && page <= end)
}

async function sources(from, book, options) {
  if (book.id === 'latelier-b1' || book.id === 'latelier-b2') return { from }
  const info = await stat(from)
  if (!book.pdfName) return { audio: options.audio ? resolve(options.audio) : from }
  const pdf = options.pdf ? resolve(options.pdf) : info.isFile() ? from : join(from, 'google-drive', '法语', '语法', book.pdfName)
  const audio = options.audio ? resolve(options.audio) : info.isDirectory() ? join(from, book.audioPath) : undefined
  const video = options.video ? resolve(options.video) : info.isDirectory() && book.videoPath ? join(from, book.videoPath) : undefined
  if (!audio) throw new Error('直接指定 PDF 时还需 --audio 音频目录；也可 --from 指向 private-data 根目录')
  for (const path of [pdf, audio, video].filter(Boolean)) await noSymlinks(path)
  return { pdf, audio, video }
}

async function outputDigest(directory) {
  const hash = createHash('sha256')
  for (const file of await listFiles(directory)) {
    hash.update(file); hash.update('\0')
    for await (const chunk of createReadStream(join(directory, file))) hash.update(chunk)
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** Claude's recorded acceptance of the joined text (architecture §2.4). */
async function loadJoinedReview(path, bookId) {
  if (!path) return null
  const review = await jsonFile(resolve(path))
  if (review.book !== bookId || review.review !== 'claude-reviewed' || !review.reviewer || !/^\d{4}-\d{2}-\d{2}$/u.test(review.date ?? '') || !review.evidence) throw new Error('--joined-review 文件无效：需要 book、review: claude-reviewed、reviewer、date、evidence')
  return { reviewer: review.reviewer, date: review.date, evidence: review.evidence }
}

export async function importTextbook(options) {
  if (!options.from || !options.to || !BOOKS[options.book]) throw new Error('必须指定有效的 --book、--from、--to')
  const from = resolve(options.from), to = resolve(options.to), book = { id: options.book, ...BOOKS[options.book] }
  await assertSeparate(from, to)
  const glyphMaps = await loadGlyphMaps(options.glyphMap ?? [])
  const reviewedGlyphs = glyphMaps.glyphs, glyphMapFingerprint = glyphMaps.fingerprint
  const lexicon = await loadLexicon(options.lexicon)
  const input = await sources(from, book, options)
  if (options.toc && !input.pdf) throw new Error('--toc 仅用于扫描教材')
  const toc = await loadScanToc(options.toc, book.id)
  const scanReview = await loadScanReview(options.scanReview, book.id)
  if (scanReview && !input.pdf) throw new Error('--scan-review 仅用于扫描教材')
  const joinedReview = await loadJoinedReview(options.joinedReview, book.id)
  if (joinedReview && input.pdf) throw new Error('--joined-review 仅用于 EPUB 拼接教材')
  for (const path of [input.pdf, input.audio, input.video].filter(Boolean)) await assertSeparate(path, to)
  const root = join(to, 'textbooks'), destination = join(root, book.id), cache = join(root, '.cache', book.id)
  await noSymlinks(root, { missing: true }); await mkdir(root, { recursive: true })
  await noSymlinks(destination, { missing: true }); await noSymlinks(cache, { missing: true })
  const lockPath = join(root, `.${book.id}.lock`), lock = await open(lockPath, 'wx').catch((error) => { throw new Error(`同一本书可能正在导入，不能取得锁 ${lockPath}：${error.code}`) })
  let stage
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
    stage = await mkdtemp(join(root, `.${book.id}-import-`))
    const ref = ({ page, unit }) => sourceRef({ kind: 'textbook', id: book.id, label: book.title, ...(page === null || page === undefined ? {} : { page }), ...(unit === undefined || unit === null ? {} : { unit: String(unit) }) })
    const select = pageSelection(options.pages)
    const common = { ...input, target: stage, cache, book, select, ref, reviewedGlyphs, glyphDetails: glyphMaps.details, renderDirectory: options.renderDirectory, lexicon: lexicon.words, asrSegmentation: options.asrSegmentation, toc, scanReview, noAsr: options.noAsr ?? false, dpi: options.dpi ?? 180, modelDirectory: options.modelDirectory, progress: options.progress, ...(options.ocr ? { ocr: options.ocr } : {}), ...(options.transcribe ? { transcribe: options.transcribe } : {}) }
    let data, format
    if (input.from) { data = await importEpub(common); format = 'epub' }
    else if (input.pdf) { data = await importScans(common); format = 'scan' }
    else {
      format = 'audio'
      const result = await importAudio({ ...common, source: input.audio })
      data = { title: book.title, pageCount: 0, totalPages: 0, pages: [], units: [], sections: [], media: result.media, candidates: [], issues: result.issues, samples: [], inventory: { audio: result.media.length, video: 0 }, signature: digest(JSON.stringify(result.drafts)) }
      await writeJson(join(stage, 'asr-drafts.json'), result.drafts.map((d) => ({ ...d, sourceRef: ref({}) })))
      data.issues.push({ type: 'audio-only-no-official-transcripts', text: '练习册仅有音频；asr-drafts.json 是本机机器转写，不作为官方原文。页码和单元待核对。' })
    }
    if (data.totalPages && !data.pageCount) throw new Error('--pages 没有选中任何页面')
    for (const unit of data.units) {
      unit.sourceRef = ref({ unit: unit.unit, page: unit.startPage })
      for (const section of unit.sections) section.sourceRef = ref({ unit: unit.unit, page: section.startPage })
    }
    for (const section of data.sections) section.sourceRef = ref({ page: section.startPage })
    for (const candidate of data.candidates) candidate.sourceRef ??= ref({ page: candidate.page })
    for (const [key, actual] of Object.entries({ pages: data.totalPages, physicalPages: data.physicalPages, units: data.units.length, audio: data.inventory.audio, video: data.inventory.video })) {
      if (book.expected[key] !== undefined && actual !== book.expected[key]) data.issues.push({ type: 'count-mismatch', field: key, expected: book.expected[key], actual: actual ?? null })
    }
    if (format === 'epub') await addGlyphReport(data, { glyphMaps, book: book.id, renderDirectory: options.renderDirectory })
    if (format === 'epub') {
      data.joinAudit = await auditJoinedPages(data.samples, { ocrDirectory: options.ocrDirectory, lexicon: lexicon.words })
      await writeJson(join(stage, 'review', 'join-audit.json'), data.joinAudit)
    }
    // Acceptance is tied to the measured layout: a later import whose join
    // audit regresses cannot inherit an earlier approval.
    if (joinedReview && (!data.joinAudit || data.joinAudit.summary.wideLines !== 0 || data.joinAudit.summary.repeatedLines !== 0)) throw new Error('拼接检查未达标（宽间隔行或整行重复不为 0），不能记为已验收')
    const matched = matchTranscripts(data.candidates, data.media, ref, { joinedAccepted: Boolean(joinedReview) })
    await writeJson(join(stage, 'transcripts.json'), matched.published)
    await writeJson(join(stage, 'review', 'transcripts.json'), matched.quarantined)
    await writeJson(join(stage, 'review', 'issues.json'), data.issues)
    const fingerprint = await outputDigest(stage)
    let previous
    try { previous = await jsonFile(await safePath(destination, 'manifest.json')) } catch (error) { if (error.code !== 'ENOENT') throw error }
    const importMode = data.pageCount === data.totalPages ? 'full' : 'partial'
    if (previous?.importMode === 'full' && importMode === 'partial') throw new Error('快速模式不能覆盖完整教材，请 --to 指向另一个临时内容库')
    const manifest = {
      schemaVersion: 1, id: book.id, title: data.title || book.title, edition: book.edition, format,
      sourceRef: ref({}), pageCount: data.pageCount, totalPages: data.totalPages, physicalPages: data.physicalPages ?? null,
      pages: data.pages, units: data.units, sections: data.sections, tocCandidates: data.tocCandidates ?? [], media: data.media,
      transcripts: matched.published.map(({ text, tokens, differences, ...metadata }) => ({ ...metadata, wordCount: tokens?.length ?? null })),
      statistics: { audio: data.media.filter((m) => m.kind === 'audio').length, video: data.media.filter((m) => m.kind === 'video').length, transcripts: matched.published.length, quarantinedTranscripts: matched.quarantined.length, issues: data.issues.length, answers: data.answers?.length ?? 0 },
      expected: book.expected, inventory: data.inventory, importMode, noAsr: common.noAsr, spaceRatio: data.spaceRatio ?? null,
      review: { joined: joinedReview ? 'claude-reviewed' : 'pending-human-review', ...(joinedReview ? { joinedReview } : {}), toc: toc?.review ?? (format === 'scan' ? 'pending-human-review' : 'publisher-navigation'), unresolvedIssues: data.issues.length, quarantinedTranscripts: matched.quarantined.length },
      ...(format === 'scan' ? { tocFingerprint: toc?.fingerprint ?? null, scanReviewFingerprint: scanReview?.fingerprint ?? null, scanAudit: data.scanAudit, scanReview: scanReview ? { reviewer: scanReview.reviewer, correctedLines: scanReview.pages.reduce((n, p) => n + p.lines.length + (p.insertions?.length ?? 0), 0) } : null, pageRule: data.pageRule, pageRuleCheck: data.pageRuleCheck } : {}),
      joinAudit: data.joinAudit?.summary ?? null,
      lexiconFingerprint: lexicon.fingerprint, asrSegmentation: options.noAsr ? null : options.asrSegmentation ?? TRANSCRIPTION_SEGMENTATION,
      glyphs: data.glyphInventory ?? null, glyphLearning: data.glyphLearning ?? [], pairing: data.pairing ?? null, assets: data.assets ?? [], fingerprint, glyphMapFingerprint,
      importedAt: previous?.fingerprint === fingerprint ? previous.importedAt : new Date().toISOString(),
    }
    await writeJson(join(stage, 'manifest.json'), manifest)
    await writeFile(join(stage, 'report.md'), importReport(manifest, data, matched.quarantined, { directory: destination }))
    await validateOutput(stage, manifest)
    // Commit the complete book directory only after validation. Never touch overrides/.
    const backup = join(root, `.${book.id}-previous-${process.pid}`)
    let moved = false
    try { await rename(destination, backup); moved = true } catch (error) { if (error.code !== 'ENOENT') throw error }
    try { await rename(stage, destination); stage = undefined }
    catch (error) { if (moved) await rename(backup, destination); throw error }
    if (moved) await rm(backup, { recursive: true })
    return { directory: destination, manifest }
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true })
    await lock.close(); await rm(lockPath, { force: true })
    if (!options.noAsr && !options.transcribe && (input.audio || input.from)) {
      const { closeTranscriptionEngine } = await import('../../../server/transcription.mjs')
      await closeTranscriptionEngine()
    }
  }
}

async function main() {
  const { values } = parseArgs({ options: { book: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, pages: { type: 'string' }, 'no-asr': { type: 'boolean', default: false }, pdf: { type: 'string' }, audio: { type: 'string' }, video: { type: 'string' }, dpi: { type: 'string' }, 'model-dir': { type: 'string' }, 'glyph-map': { type: 'string', multiple: true }, 'render-dir': { type: 'string' }, 'ocr-dir': { type: 'string' }, toc: { type: 'string' }, 'scan-review': { type: 'string' }, 'joined-review': { type: 'string' }, lexicon: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('node scripts/content/textbooks/import.mjs --book <id> --from <EPUB root | private-data root | PDF> --to <contentDir> [--pages 1-20 --no-asr] [--pdf file --audio dir --video dir --dpi 180 --model-dir dir] [--toc 已核对目录.json --scan-review 图片核对修正.json] [--joined-review 拼接验收.json] [--lexicon Lexique.tsv] [--glyph-map file (可重复) --render-dir 渲染目录 --ocr-dir Vision目录]\n教材编号：' + Object.keys(BOOKS).join(', ')); return }
  const result = await importTextbook({ book: values.book, from: values.from, to: values.to, pages: values.pages, noAsr: values['no-asr'], pdf: values.pdf, audio: values.audio, video: values.video, dpi: values.dpi ? Number(values.dpi) : undefined, modelDirectory: values['model-dir'], glyphMap: values['glyph-map'], renderDirectory: values['render-dir'], ocrDirectory: values['ocr-dir'], toc: values.toc, scanReview: values['scan-review'], joinedReview: values['joined-review'], lexicon: values.lexicon, progress: (message) => console.error(message) })
  console.log(JSON.stringify({ directory: result.directory, pages: result.manifest.pageCount, units: result.manifest.units.length, statistics: result.manifest.statistics, review: result.manifest.review }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
