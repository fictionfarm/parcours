import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { importTextbook } from '../content/textbooks/import.mjs'
import { transcriptionPlan } from '../content/textbooks/review-round4.mjs'
import { validateOutput } from '../content/textbooks/manifest.mjs'
import { digest, jsonFile, noSymlinks, safePath, writeJson } from '../content/textbooks/files.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const isbns = { 'latelier-b1': '9782278096121', 'latelier-b2': '9782278096398' }
const segmentation = 'chunked-v2'
export async function prepareImport({ book, cacheRoot, to, privateRoot }) {
  if (!isbns[book] || !cacheRoot || !to || !privateRoot) throw new Error('必须指定 B1/B2、--cache-root、--to、--private-root')
  const output = resolve(to), cache = resolve(cacheRoot), materials = resolve(privateRoot)
  if (!output.startsWith(join(repo, 'tmp') + sep)) throw new Error('--to 只能是当前工作目录 tmp/ 下的目录')
  if (cache === output || cache.startsWith(output + sep) || output.startsWith(cache + sep)) throw new Error('输出与阶段 2 缓存不能相互包含')
  for (const path of [cache, materials]) await noSymlinks(path)
  await noSymlinks(output, { missing: true })
  const maps = ['round4/shape-glyphs.json', 'round3/learned-glyphs.json', 'reviewed-glyphs.json', 'round3/reviewed-glyphs.json']
  try { await access(join(cache, 'reviewed-glyphs-round1.json')); maps.push('reviewed-glyphs-round1.json') } catch (error) { if (error.code !== 'ENOENT') throw error }
  maps.push('round4/reviewed-glyphs.json')
  const glyphMap = []
  for (const map of maps) glyphMap.push(await safePath(cache, map))
  const joinedReview = await safePath(materials, `textbook-review/${book}-joined.json`)
  const library = await safePath(cache, `round5-content/textbooks/${book}`)
  const plan = await transcriptionPlan(book, { library, segmentation })
  const manifest = await jsonFile(await safePath(library, 'manifest.json'))
  const texts = []
  for (const page of manifest.pages) texts.push((await jsonFile(await safePath(library, `text/${page.key}.json`))).text)
  const referenceHash = digest(texts.join('\n'))
  const native = await safePath(cache, `round6-native-cache/${book}`)
  // Same cache and reference checks as review-round6 import. Missing entries fail;
  // this runner has no Chromium, Vision or Whisper fallback and never writes cacheRoot.
  for (const item of plan.items) {
    const entry = await jsonFile(await safePath(native, item.cache))
    assert.equal(entry.segmentation, segmentation)
    assert.equal(entry.referenceHash, referenceHash)
    assert(entry.text?.trim() && Array.isArray(entry.dropped) && Array.isArray(entry.continuations))
    for (const s of [...entry.segments, ...entry.dropped]) assert(Number.isFinite(s.t0Ms) && Number.isFinite(s.t1Ms) && s.t0Ms >= 0 && s.t1Ms >= s.t0Ms && s.t1Ms <= entry.audioSeconds * 1000 + 100)
  }
  const options = {
    book, from: await safePath(materials, `educadhoc-backup/${isbns[book]}/${isbns[book]}`), to: output,
    lexicon: await safePath(materials, 'lexique/Lexique4.1/Lexique4.1.tsv'), joinedReview, glyphMap,
    renderDirectory: await safePath(cache, `render/${book}`), ocrDirectory: await safePath(cache, `ocr/${book}`), asrSegmentation: segmentation,
    transcribe: async (audio, model) => jsonFile(await safePath(native, `epub-asr/${digest(await readFile(audio))}-${model}-${segmentation}.json`)),
  }
  return { options, audioCount: plan.items.length }
}
async function verifyImages(directory, manifest) {
  await validateOutput(directory, manifest)
  assert.equal(manifest.review.joined, 'claude-reviewed')
  assert.equal(manifest.asrSegmentation, segmentation)
  let images = 0
  for (const page of manifest.pages) {
    const data = await jsonFile(await safePath(directory, `text/${page.key}.json`))
    assert(Array.isArray(data.images), `${page.key}: 缺少 images`)
    for (const image of data.images) {
      assert(image.src.startsWith(`/api/textbooks/${manifest.id}/assets/`))
      assert(Object.values(image.bbox).every(Number.isFinite))
      assert(image.bbox.width >= 40 || image.bbox.height >= 40)
      assert(image.bbox.width * image.bbox.height <= page.width * page.height / 2, `${page.key}: 整页底图不应导出为图片热点`)
      const relative = decodeURIComponent(image.src.split('/assets/')[1])
      await safePath(directory, `assets/${relative}`)
      images++
    }
  }
  // A book may bake every photo into large page backgrounds: zero hotspots is valid.
  return { book: manifest.id, pages: manifest.pageCount, images, joined: manifest.review.joined, asrSegmentation: manifest.asrSegmentation }
}
async function main() {
  const { values } = parseArgs({ options: { book: { type: 'string' }, 'cache-root': { type: 'string' }, to: { type: 'string' }, 'private-root': { type: 'string' }, check: { type: 'boolean' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('node scripts/phase3/reimport.mjs --book latelier-b1|latelier-b2 --cache-root ../codex-phase2b/tmp/phase2 --private-root /path/to/private-data --to tmp/phase3/content [--check]\n--check 只读预检；否则用第六轮缓存重导并回读 images。不启动 Chromium/Vision/Whisper，缓存和试用档案只读。'); return }
  const { options, audioCount } = await prepareImport({ book: values.book, cacheRoot: values['cache-root'], privateRoot: values['private-root'], to: values.to })
  if (values.check) { console.log(JSON.stringify({ book: options.book, cacheChecked: audioCount, to: options.to, imported: false })); return }
  const result = await importTextbook({ ...options, progress: (message) => console.error(message) })
  const report = await verifyImages(result.directory, result.manifest)
  await writeJson(join(options.to, `${options.book}-phase3-report.json`), report)
  console.log(JSON.stringify(report))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
