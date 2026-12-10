import { readFile, copyFile, access } from 'node:fs/promises'
import { resolve, join, dirname, basename, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { importTextbook } from './import.mjs'
import { learnShapes } from './glyph-shapes.mjs'
import { ASR_MODEL } from './scans.mjs'
import { jsonFile, safePath, writeJson, noSymlinks } from './files.mjs'
import { joinAudit } from './join-audit.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), phase = join(repo, 'tmp/phase2')
const review = join(phase, 'round4'), privateDir = join(process.env.HOME, 'Documents/法语学习/private-data')
const trial = join(process.env.HOME, 'Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content/textbooks')
const isbns = { 'latelier-b1': '9782278096121', 'latelier-b2': '9782278096398' }
const books = [...Object.keys(isbns), 'latelier-a2', 'latelier-a1', 'latelier-a1-cahier']
const TRANSCRIPTION_SEGMENTATION = 'chunked-v1' // Historical runner; round 6 passes its version explicitly.
const source = (book) => join(privateDir, 'educadhoc-backup', isbns[book], isbns[book])
const legacyRoots = (book) => [join(phase, 'round3-native-cache', book), ...['round3-after-whisper', 'round3-content', 'round2-content', 'reimport-content'].map((p) => join(phase, p, 'textbooks/.cache', book)), join(trial, '.cache', book)]
const audioHash = async (path, epub) => createHash('sha256').update(epub ? '' : '1').update(await readFile(path)).digest('hex')
async function firstCache(roots, relative) {
  for (const root of roots) { try { return await safePath(root, relative) } catch (error) { if (error.code !== 'ENOENT') throw error } }
  throw new Error(`缺少缓存（不会启动 Chromium/Vision/Whisper）：${relative}`)
}
async function guardedOutput(path) {
  const output = resolve(path)
  if (!output.startsWith(join(repo, 'tmp') + sep)) throw new Error('第四轮输出只能在当前工作区 tmp 内')
  await noSymlinks(output, { missing: true }); return output
}
async function glyphMaps() {
  const maps = [join(review, 'shape-glyphs.json'), join(phase, 'round3/learned-glyphs.json'), join(phase, 'reviewed-glyphs.json'), join(phase, 'round3/reviewed-glyphs.json')]
  const extra = join(phase, 'reviewed-glyphs-round1.json')
  try { await access(extra); maps.push(extra) } catch (error) { if (error.code !== 'ENOENT') throw error }
  maps.push(join(review, 'reviewed-glyphs.json')); return maps
}
export async function reimportCachedBook(book, { output, lexicon, legacy = false, segmentation = TRANSCRIPTION_SEGMENTATION, nativeCache = join(phase, 'round4-native-cache'), joinedReview }) {
  output = await guardedOutput(output)
  const roots = legacyRoots(book), options = { book, to: output, lexicon, joinedReview, asrSegmentation: legacy ? 'legacy-v1' : segmentation }
  options.transcribe = async (audio, model) => {
    const key = await audioHash(audio, Boolean(isbns[book])), kind = isbns[book] ? 'epub-asr' : 'asr'
    const name = legacy ? `${key}-${model}${isbns[book] ? '-v1' : ''}.json` : `${key}-${model}-${segmentation}.json`
    return jsonFile(await firstCache(legacy ? roots : [join(nativeCache, book)], `${kind}/${name}`))
  }
  if (isbns[book]) Object.assign(options, { from: source(book), renderDirectory: join(phase, 'render', book), ocrDirectory: join(phase, 'ocr', book), glyphMap: await glyphMaps() })
  else {
    const prior = await jsonFile(await safePath(join(trial, book), 'manifest.json'))
    Object.assign(options, { from: privateDir, toc: join(privateDir, 'textbook-toc', `${book}.json`), scanReview: join(phase, 'round3/scan-review', `${book}.json`), ocr: {
      pdfInfo: async () => ({ pageCount: prior.physicalPages }),
      renderPage: async (_pdf, _page, output) => {
        await copyFile(await firstCache(roots, `render/${basename(output)}`), output)
        return jsonFile(await firstCache(roots, `render/${basename(output).replace(/\.png$/u, '.json')}`))
      },
      recognize: async (image) => jsonFile(await firstCache(roots, `ocr/${basename(image).replace(/\.png$/u, '.json')}`)),
    } })
  }
  return importTextbook(options)
}
export async function transcriptionPlan(book, { library = join(phase, 'round3-after-whisper/textbooks', book), segmentation = TRANSCRIPTION_SEGMENTATION } = {}) {
  const manifest = await jsonFile(await safePath(library, 'manifest.json')), items = []
  for (const medium of manifest.media.filter((m) => m.kind === 'audio')) {
    const audio = await safePath(library, `media/${medium.file}`), hash = await audioHash(audio, Boolean(isbns[book]))
    items.push({ piste: medium.piste, file: medium.file, audio, cache: `${isbns[book] ? 'epub-asr' : 'asr'}/${hash}-${ASR_MODEL}-${segmentation}.json` })
  }
  return { book, model: ASR_MODEL, segmentation, library, items }
}
async function transcribeBook(book, { planOnly, modelDirectory }) {
  if (!planOnly && (await import('../../../server/transcription.mjs')).TRANSCRIPTION_SEGMENTATION !== TRANSCRIPTION_SEGMENTATION) throw new Error('第四轮转写入口已归档；请用 review-round6.mjs transcribe 生成 chunked-v2，保留旧缓存只读')
  const plan = await transcriptionPlan(book), output = await guardedOutput(join(phase, 'round4-native-cache', book))
  await writeJson(join(output, 'plan.json'), plan)
  if (planOnly) return { book, planned: plan.items.length, ranWhisper: false }
  const engine = await import('../../../server/transcription.mjs'), results = []
  try {
    for (const item of plan.items) {
      const path = join(output, item.cache); await noSymlinks(path, { missing: true })
      let cached
      try { cached = await jsonFile(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (cached?.segmentation === TRANSCRIPTION_SEGMENTATION && typeof cached.text === 'string') { results.push({ piste: item.piste, status: 'reused', truncated: Boolean(cached.truncated) }); continue }
      console.error(`Whisper ${book} Piste ${item.piste} (${results.length + 1}/${plan.items.length})`)
      try {
        const result = await engine.transcribeAudioPath(item.audio, ASR_MODEL, modelDirectory ? { directory: modelDirectory } : {})
        await writeJson(path, result)
        const saved = await jsonFile(path)
        if (saved.segmentation !== TRANSCRIPTION_SEGMENTATION || !saved.text) throw new Error('转写回读校验失败')
        results.push({ piste: item.piste, status: 'transcribed', truncated: Boolean(saved.truncated), audioSeconds: saved.audioSeconds, characters: saved.text.length })
      } catch (error) { results.push({ piste: item.piste, status: 'failed', error: error.message }); process.exitCode = 1 }
      await writeJson(join(output, 'results.json'), results)
    }
  } finally { await engine.closeTranscriptionEngine() }
  await writeJson(join(output, 'results.json'), results)
  return { book, planned: plan.items.length, failures: results.filter((r) => r.status === 'failed').length, truncated: results.filter((r) => r.truncated).length }
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, output: { type: 'string' }, lexicon: { type: 'string' }, 'plan-only': { type: 'boolean' }, 'model-dir': { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('node scripts/content/textbooks/review-round4.mjs shapes|cached|scans-cached|transcribe|import|baseline [--book id] [--lexicon Lexique.tsv] [--output 当前工作区tmp下目录] [--plan-only] [--model-dir dir]\ncached: 仅 B1/B2，复用旧 ASR，写 round4-content。scans-cached: 三本扫描书旧 ASR 诊断，写 round4-scans-legacy。transcribe: 沙盒外重转五本书全部音频，只写 round4-native-cache。import: 使用 chunked-v1 新缓存重导五本书，写 round4-after-whisper。全部页面/OCR 只读已有缓存。'); return }
  const step = positionals[0]
  if (!['shapes', 'cached', 'scans-cached', 'transcribe', 'import', 'baseline'].includes(step)) throw new Error('步骤无效，见 --help')
  const selected = values.book ? [values.book] : step === 'cached' || step === 'baseline' ? Object.keys(isbns) : step === 'scans-cached' ? books.filter((b) => !isbns[b]) : books
  if (selected.some((b) => !books.includes(b))) throw new Error('教材编号无效')
  const lexicon = values.lexicon ?? join(privateDir, 'lexique/Lexique4.1/Lexique4.1.tsv')
  const output = await guardedOutput(values.output ?? join(phase, step === 'import' ? 'round4-after-whisper' : step === 'scans-cached' ? 'round4-scans-legacy' : 'round4-content'))
  if (step === 'shapes') {
    const maps = (await glyphMaps()).filter((p) => p !== join(review, 'shape-glyphs.json'))
    console.log(await learnShapes({ sources: Object.keys(isbns).map(source), maps, pendingFile: join(phase, 'round3/glyph-review/pending.json'), output: join(review, 'shape-glyphs.json') })); return
  }
  const results = []
  for (const book of selected) {
    if (step === 'transcribe') results.push(await transcribeBook(book, { planOnly: values['plan-only'], modelDirectory: values['model-dir'] }))
    else if (step === 'baseline') {
      if (!isbns[book]) throw new Error('baseline 仅用于 B1/B2')
      const audit = await joinAudit({ library: join(phase, 'round3-content/textbooks', book), ocrDirectory: join(phase, 'ocr', book), lexicon, output: join(review, `baseline-${book}.json`) })
      results.push({ book, ...audit.summary })
    } else {
      if (step === 'import') {
        const plan = await transcriptionPlan(book)
        for (const item of plan.items) {
          const cached = await jsonFile(await safePath(join(phase, 'round4-native-cache', book), item.cache))
          if (cached.segmentation !== TRANSCRIPTION_SEGMENTATION) throw new Error(`缓存未重转：${book}/${item.file}`)
        }
      }
      const result = await reimportCachedBook(book, { output, lexicon, legacy: step !== 'import' }), m = result.manifest
      results.push({ book, directory: result.directory, statistics: m.statistics, joinAudit: m.joinAudit, verifiedTranscripts: m.transcripts.filter((t) => t.accuracy === 'ocr-verified').length, asrSegmentation: m.asrSegmentation })
    }
    console.log(JSON.stringify(results.at(-1)))
  }
  await writeJson(join(review, `${step}${values.book ? `-${values.book}` : ''}${values['plan-only'] ? '-plan' : ''}.json`), results)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
