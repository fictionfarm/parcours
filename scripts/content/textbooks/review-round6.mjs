import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { reimportCachedBook, transcriptionPlan } from './review-round4.mjs'
import { jsonFile, safePath, noSymlinks, writeJson, digest } from './files.mjs'
import { validateOutput } from './manifest.mjs'
import { ASR_MODEL } from './scans.mjs'
import { TRANSCRIPTION_SEGMENTATION, CONTINUATION_RMS, decodeAudioToFloat32, transcribeAudioPath, closeTranscriptionEngine } from '../../../server/transcription.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), phase = join(repo, 'tmp/phase2')
const review = join(phase, 'round6'), nativeCache = join(phase, 'round6-native-cache'), output = join(phase, 'round6-content')
const books = ['latelier-b1', 'latelier-b2', 'latelier-a2', 'latelier-a1', 'latelier-a1-cahier']
const targets = { 'latelier-a2': [32], 'latelier-a1-cahier': [30, 77, 134] }
const sourceLibrary = (book) => join(phase, 'round5-content/textbooks', book)
const legacyCache = (book, item) => join(phase, 'round4-native-cache', book, item.cache.replace(/-chunked-v2\.json$/u, '-chunked-v1.json'))

export function tailMeasurement(result) {
  const end = result.segments?.filter((s) => s.text?.trim()).at(-1)?.t1Ms ?? 0
  assert(Number.isFinite(end) && Number.isFinite(result.audioSeconds), '缓存缺少有效时间戳或音频时长')
  return { lastMs: end, audioSeconds: result.audioSeconds, tailSeconds: +(result.audioSeconds - end / 1000).toFixed(3) }
}

async function planBook(book) {
  const plan = await transcriptionPlan(book, { library: sourceLibrary(book), segmentation: TRANSCRIPTION_SEGMENTATION })
  const manifest = await jsonFile(await safePath(plan.library, 'manifest.json'))
  // Full printed book is a conservative reference: retain matching phrases
  // anywhere in it, since A1 edition offsets are established after ASR.
  const pages = []
  for (const page of manifest.pages) pages.push((await jsonFile(await safePath(plan.library, `text/${page.key}.json`))).text)
  const referenceText = pages.join('\n'), referenceHash = digest(referenceText)
  return { ...plan, referenceText, referenceHash }
}
async function existingFile(path) {
  try { await readFile(path); return path } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}
async function savePlan(plan) {
  const { referenceText: _referenceText, ...publicPlan } = plan
  await writeJson(join(nativeCache, plan.book, 'plan.json'), publicPlan)
}
async function checkedCache(plan, item) {
  const result = await jsonFile(await safePath(join(nativeCache, plan.book), item.cache))
  assert.equal(result.segmentation, TRANSCRIPTION_SEGMENTATION, `${plan.book}/${item.piste}: 缓存版本错误`)
  assert.equal(result.referenceHash, plan.referenceHash, `${plan.book}/${item.piste}: 原文已变化，不能复用此缓存`)
  assert(result.text?.trim(), '转写为空')
  assert(Array.isArray(result.dropped) && Array.isArray(result.continuations), '缺少第六轮审计字段')
  for (const s of [...result.segments, ...result.dropped]) {
    assert(Number.isFinite(s.t0Ms) && Number.isFinite(s.t1Ms) && s.t0Ms >= 0 && s.t1Ms >= s.t0Ms && s.t1Ms <= result.audioSeconds * 1000 + 100, `${plan.book}/${item.piste}: 时间戳越界`)
  }
  for (const c of result.continuations) assert(c.pass >= 1 && c.pass <= 4)
  return result
}
async function baseline(plans) {
  const rows = []
  for (const plan of plans) for (const item of plan.items) {
    const path = legacyCache(plan.book, item); await noSymlinks(path)
    const result = await jsonFile(path)
    assert.equal(result.segmentation, 'chunked-v1')
    rows.push({ book: plan.book, piste: item.piste, audio: item.audio, ...tailMeasurement(result) })
  }
  const flagged = rows.filter((r) => r.tailSeconds > 4), counts = Object.fromEntries(plans.map((p) => [p.book, flagged.filter((r) => r.book === p.book).length]))
  return { total: rows.length, over4: flagged.length, counts, flagged }
}
async function calibrate(plans, decoder) {
  const before = await baseline(plans), rows = []
  for (const row of before.flagged) {
    const { pcm } = await decodeAudioToFloat32(row.audio, decoder ? { audioDecoder: { kind: decoder } } : {})
    const windows = []
    for (let s = Math.round(row.lastMs * 16); s + 8000 <= pcm.length; s += 1600) {
      let sum = 0
      for (let i = s; i < s + 8000; i++) sum += pcm[i] ** 2
      windows.push({ second: s / 16000, rms: Math.sqrt(sum / 8000) })
    }
    rows.push({ ...row, windows })
  }
  const result = { decoder: decoder ?? 'system', selectedThreshold: CONTINUATION_RMS, before, thresholds: [0.005, 0.01, 0.015, 0.02, 0.03].map((threshold) => ({ threshold, activeTails: rows.filter((r) => r.windows.some((w) => w.rms > threshold)).length })), rows }
  await writeJson(join(review, `calibration${plans.length === 1 ? `-${plans[0].book}` : ''}.json`), result)
  console.log(JSON.stringify({ selectedThreshold: result.selectedThreshold, baseline: before.counts, thresholds: result.thresholds }))
}
async function transcribeBook(plan, modelDirectory) {
  await savePlan(plan)
  const results = []
  try {
    for (const item of plan.items) {
      const path = join(nativeCache, plan.book, item.cache); await noSymlinks(path, { missing: true })
      try {
        await readFile(path)
        await checkedCache(plan, item)
        results.push({ piste: item.piste, status: 'reused' })
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        console.error(`Whisper ${plan.book} Piste ${item.piste} (${results.length + 1}/${plan.items.length})`)
        const result = await transcribeAudioPath(item.audio, ASR_MODEL, { ...(modelDirectory ? { directory: modelDirectory } : {}), referenceText: plan.referenceText })
        await writeJson(path, { ...result, referenceHash: plan.referenceHash })
        const saved = await checkedCache(plan, item)
        results.push({ piste: item.piste, status: 'transcribed', ...tailMeasurement(saved), continuations: saved.continuations.length, dropped: saved.dropped.length })
      }
      await writeJson(join(nativeCache, plan.book, 'results.json'), results)
    }
  } finally { await closeTranscriptionEngine() }
  console.log(JSON.stringify({ book: plan.book, total: results.length, transcribed: results.filter((r) => r.status === 'transcribed').length }))
}
async function verifyBook(plan) {
  const directory = join(output, 'textbooks', plan.book), manifest = await jsonFile(await safePath(directory, 'manifest.json'))
  await validateOutput(directory, manifest)
  assert.equal(manifest.importMode, 'full'); assert.equal(manifest.asrSegmentation, TRANSCRIPTION_SEGMENTATION)
  const published = await jsonFile(await safePath(directory, 'transcripts.json')), quarantined = await jsonFile(await safePath(directory, 'review/transcripts.json'))
  for (const t of [...published, ...quarantined]) {
    assert.notEqual(t.reason, 'audio-title-only'); assert.notEqual(t.review, 'audio-title-only')
    if (t.accuracy === 'ocr-verified') { assert(t.pairingConfirmed); assert(t.verifiedRatio >= 0.95) }
    if (t.accuracy === 'ocr' && published.includes(t)) assert.equal(t.gradingEligible, false)
    for (const token of t.tokens ?? []) assert.equal(t.text.slice(token.start, token.end), token.text)
  }
  for (const piste of targets[plan.book] ?? []) assert(published.some((t) => t.piste === piste), `${plan.book}/${piste}: 指定原文仍未发布`)
  const rows = [], excerpts = []
  for (const item of plan.items) {
    const asr = await checkedCache(plan, item)
    rows.push({ piste: item.piste, ...tailMeasurement(asr), truncated: asr.truncated, continuations: asr.continuations, dropped: asr.dropped })
    if (targets[plan.book]?.includes(item.piste)) excerpts.push({ piste: item.piste, text: asr.text, segments: asr.segments, dropped: asr.dropped, published: published.find((t) => t.piste === item.piste) })
  }
  const result = { book: plan.book, pages: manifest.pageCount, total: rows.length, over4: rows.filter((r) => r.tailSeconds > 4).length, published: published.length, quarantined: quarantined.length, unverifiedShort: published.filter((t) => t.review === 'asr-shorter-than-print').length, rows, excerpts }
  await writeJson(join(review, `${plan.book}-result.json`), result)
  return result
}
async function verify(plans) {
  const before = await baseline(plans), results = []
  for (const plan of plans) results.push(await verifyBook(plan))
  const complete = plans.length === books.length
  if (complete) { assert.equal(before.total, 752); assert.equal(before.over4, 94) }
  const after = { total: results.reduce((n, r) => n + r.total, 0), over4: results.reduce((n, r) => n + r.over4, 0), dropped: results.reduce((n, r) => n + r.rows.reduce((m, row) => m + row.dropped.length, 0), 0) }
  const suffix = complete ? '' : `-${plans[0].book}`
  await writeJson(join(review, `RESULTS${suffix}.json`), { complete, segmentation: TRANSCRIPTION_SEGMENTATION, before, after, results })
  const report = ['# 第六轮实际运行回读', '', `范围：${complete ? '五书全部' : plans[0].book}；${TRANSCRIPTION_SEGMENTATION}。`, '', `最后一句后剩余超过 4 秒：${before.over4} → ${after.over4}；音频 ${after.total} 段；丢弃幻觉段 ${after.dropped}。这项计数含静音/音乐，不等于遗漏语音段数。`, '', '| 书 | 改前 | 改后 | 发布 | 隔离 | 待核对短转写 |', '| --- | ---: | ---: | ---: | ---: | ---: |', ...results.map((r) => `| ${r.book} | ${before.counts[r.book]} | ${r.over4} | ${r.published} | ${r.quarantined} | ${r.unverifiedShort} |`), '', ...results.flatMap((r) => r.excerpts.flatMap((e) => [`## ${r.book} Piste ${e.piste}`, '', e.text, '', `原文：${e.published.accuracy}；review：${e.published.review ?? '无'}；丢弃 ${e.dropped.length} 段。`, '']))]
  await writeFile(join(review, `REPORT${suffix}.md`), report.join('\n'))
  console.log(JSON.stringify({ complete, before: before.over4, after, report: join(review, `REPORT${suffix}.md`) }))
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { book: { type: 'string' }, lexicon: { type: 'string' }, 'joined-review-dir': { type: 'string' }, 'model-dir': { type: 'string' }, decoder: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('node scripts/content/textbooks/review-round6.mjs plan|calibrate|transcribe|import|verify [--book id] [--model-dir dir] [--lexicon Lexique.tsv] [--decoder ffmpeg|afconvert]\nplan: 只读旧库并生成计划/94段基线；calibrate: 解码旧长尾测 RMS（不运行 Whisper）；transcribe: 沙盒外重转全部752段，可断点续跑；import: 只读新 ASR 与原有 PNG/Vision 缓存，缺少即失败；verify: 独立回读生成 RESULTS.json 和含四段新转写的 REPORT.md。只写本工作区 tmp/phase2/round6*；不修改试用库、前五轮输出或 Git。'); return }
  const step = positionals[0], selected = values.book ? [values.book] : books
  if (positionals.length !== 1 || !['plan', 'calibrate', 'transcribe', 'import', 'verify'].includes(step) || selected.some((b) => !books.includes(b)) || values.decoder && !['ffmpeg', 'afconvert'].includes(values.decoder)) throw new Error('参数无效，见 --help')
  for (const path of [review, nativeCache, output]) await noSymlinks(path, { missing: true })
  const plans = []
  for (const book of selected) plans.push(await planBook(book))
  if (step === 'plan') {
    for (const plan of plans) await savePlan(plan)
    const before = await baseline(plans)
    await writeJson(join(review, `baseline${values.book ? `-${values.book}` : ''}.json`), before)
    console.log(JSON.stringify({ planned: before.total, over4: before.over4, counts: before.counts, ranWhisper: false })); return
  }
  if (step === 'calibrate') { await calibrate(plans, values.decoder); return }
  if (step === 'transcribe') { for (const plan of plans) await transcribeBook(plan, values['model-dir']); return }
  if (step === 'import') {
    // Check all selected caches before starting any expensive book import.
    for (const plan of plans) for (const item of plan.items) await checkedCache(plan, item)
    const lexicon = values.lexicon ?? join(process.env.HOME, 'Documents/法语学习/private-data/lexique/Lexique4.1/Lexique4.1.tsv')
    for (const plan of plans) {
      console.error(`import ${plan.book}`)
      await reimportCachedBook(plan.book, { output, lexicon, nativeCache, segmentation: TRANSCRIPTION_SEGMENTATION, joinedReview: values['joined-review-dir'] ? await existingFile(join(values['joined-review-dir'], `${plan.book}-joined.json`)) : undefined })
    }
  }
  await verify(plans)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((error) => { console.error(error.stack); process.exitCode = 1 })
