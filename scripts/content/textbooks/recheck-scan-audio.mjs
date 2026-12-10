import { readFile } from 'node:fs/promises'
import { resolve, join, dirname, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { TRANSCRIPTION_SEGMENTATION } from './asr-cache.mjs'
import { ASR_MODEL } from './scans.mjs'
import { jsonFile, safePath, writeJson, assertSeparate, noSymlinks } from './files.mjs'

export function audioRecheckPlan(manifest, quarantined, pistes) {
  const reasons = new Set(['asr-body-missing', 'asr-shorter-than-print', 'low-content-similarity'])
  const needed = pistes ?? [...new Set(quarantined.filter((t) => reasons.has(t.reason)).map((t) => t.pairingDiagnostic?.comparison.assumedPiste ?? t.piste))]
  return needed.map((piste) => {
    const audio = manifest.media.filter((m) => m.kind === 'audio' && m.piste === piste)
    if (audio.length !== 1) throw new Error(`待复查音轨不唯一：${piste}`)
    return { piste, file: audio[0].file, model: ASR_MODEL, reason: quarantined.filter((t) => (t.pairingDiagnostic?.comparison.assumedPiste ?? t.piste) === piste).map((t) => t.reason), pairing: 'candidate-only-not-confirmed' }
  })
}

async function main() {
  const { values } = parseArgs({ options: { library: { type: 'string' }, output: { type: 'string' }, pistes: { type: 'string' }, 'plan-only': { type: 'boolean' }, 'model-dir': { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('沙盒外：node scripts/content/textbooks/recheck-scan-audio.mjs --library <第三轮教材目录> --output <本工作目录tmp内的新缓存目录> [--plan-only] [--pistes 2,3] [--model-dir dir]\n固定使用既有 Whisper 模型；只写新缓存，保留旧缓存和试用内容库。'); return }
  if (!values.library || !values.output) throw new Error('需要 --library 和 --output')
  const library = resolve(values.library), output = resolve(values.output), repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  if (!output.startsWith(join(repo, 'tmp') + sep)) throw new Error('复查缓存必须位于本工作目录 tmp 内')
  await assertSeparate(library, output); await noSymlinks(output, { missing: true })
  const manifest = await jsonFile(await safePath(library, 'manifest.json')), quarantined = await jsonFile(await safePath(library, 'review/transcripts.json'))
  const pistes = values.pistes?.split(',').map(Number)
  if (pistes?.some((p) => !Number.isSafeInteger(p) || p < 1)) throw new Error('--pistes 编号无效')
  const plan = audioRecheckPlan(manifest, quarantined, pistes)
  for (const item of plan) {
    const audio = await safePath(library, `media/${item.file}`)
    item.inputHash = createHash('sha256').update('1').update(await readFile(audio)).digest('hex')
    item.cache = `asr/${item.inputHash}-${ASR_MODEL}-${TRANSCRIPTION_SEGMENTATION}.json`
  }
  await writeJson(join(output, 'plan.json'), { book: manifest.id, model: ASR_MODEL, segmentation: TRANSCRIPTION_SEGMENTATION, sourceManifestFingerprint: manifest.fingerprint, items: plan })
  if (values['plan-only']) { console.log(JSON.stringify({ book: manifest.id, planned: plan.length, ranWhisper: false })); return }
  const engine = await import('../../../server/transcription.mjs'), results = []
  try {
    for (const item of plan) {
      const target = join(output, item.cache)
      await noSymlinks(target, { missing: true })
      let cached
      try { cached = await jsonFile(target) } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (cached && (typeof cached.text !== 'string' || cached.segmentation !== TRANSCRIPTION_SEGMENTATION)) throw new Error(`无效的复查缓存：${item.cache}`)
      if (cached) { results.push({ piste: item.piste, status: 'reused-new-cache', truncated: Boolean(cached.truncated) }); continue }
      console.error(`Whisper 复查 ${manifest.id} Piste ${item.piste}`)
      try {
        const result = await engine.transcribeAudioPath(await safePath(library, `media/${item.file}`), ASR_MODEL, values['model-dir'] ? { directory: values['model-dir'] } : {})
        await writeJson(target, result)
        const saved = await jsonFile(target)
        if (typeof saved.text !== 'string') throw new Error('转写没有 text 字段')
        results.push({ piste: item.piste, status: 'transcribed', truncated: Boolean(saved.truncated), characters: saved.text.length })
      } catch (error) { results.push({ piste: item.piste, status: 'failed', error: error.message }); process.exitCode = 1 }
    }
  } finally { await engine.closeTranscriptionEngine() }
  await writeJson(join(output, 'results.json'), results)
  console.log(JSON.stringify({ book: manifest.id, results }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
