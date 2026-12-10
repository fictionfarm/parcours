import { mkdir, readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, basename } from 'node:path'
import { pdfInfo, renderPage, recognize } from '../ocr/index.mjs'
import { readingOrder, paragraphsFromLines } from './layout.mjs'
import { parseScanContents, splitAnswers } from './parsers.mjs'
import { alignWords, pairScans, audioComparison } from './alignment.mjs'
import { scanPageRule, scanPageNumber, scanTranscriptPages, splitScanTranscripts, answerSectionPages, scanReadingOrder, applyScanReview } from './scan-structure.mjs'
import { cachedTranscription } from './asr-cache.mjs'
import { diagnoseUnpaired, scanAudit } from './scan-audit.mjs'
import { listFiles, safePath, copyLocal, writeJson, jsonFile, digest, mediaType, noSymlinks } from './files.mjs'

export const ASR_MODEL = 'whisper-large-v3-turbo-q5'
const CACHE_VERSION = 1

async function cached(path, action) {
  await noSymlinks(path, { missing: true })
  try { return await jsonFile(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const result = await action()
  await writeJson(path, result)
  return result
}

async function inputSignature(path) {
  const hash = createHash('sha256').update(String(CACHE_VERSION))
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export async function importAudio({ source, target, cache, noAsr, ref, progress = () => {}, transcribe, modelDirectory, asrSegmentation, referenceText }) {
  if (!source) return { media: [], drafts: [], issues: [] }
  const files = await listFiles(source), media = [], drafts = [], issues = []
  for (const href of files.filter((p) => mediaType(p))) {
    const file = basename(href), path = await safePath(source, href), piste = Number(file.match(/(?:piste|track|[_-]v)[_-]?(\d+)/iu)?.[1]) || null
    if (media.some((m) => m.file === file)) throw new Error(`媒体文件名重复：${file}`)
    await copyLocal(source, href, join(target, 'media', file))
    const item = { id: `${mediaType(href)}-${file}`, kind: mediaType(href), file, piste, page: null, unit: null, locations: [], sourceRef: ref({}) }
    media.push(item)
    if (!piste) issues.push({ type: 'media-number-unresolved', file })
    if (item.kind !== 'audio' || noAsr) continue
    const key = await inputSignature(path)
    progress(`Whisper ${piste ?? file}`)
    // Lazy import avoids loading the transcription runtime in EPUB/no-asr mode.
    const asr = await cachedTranscription({ cache, kind: 'asr', key, model: ASR_MODEL, segmentation: asrSegmentation, transcribe: async () => {
      const recognizeAudio = transcribe ?? (await import('../../../server/transcription.mjs')).transcribeAudioPath
      return recognizeAudio(path, ASR_MODEL, { ...(modelDirectory ? { directory: modelDirectory } : {}), referenceText })
    } })
    if (asr.truncated) issues.push({ type: 'asr-truncated', file })
    drafts.push({ piste, file, text: asr.text, accuracy: 'asr', segmentation: asr.segmentation ?? 'legacy-v1', dropped: asr.dropped ?? [], truncated: Boolean(asr.truncated), modelId: ASR_MODEL, sourceRef: ref({}) })
  }
  return { media, drafts, issues }
}

export async function importScans({ pdf, audio, video, target, cache, book, select, noAsr, ref, toc, scanReview, dpi = 180, progress = () => {}, modelDirectory, lexicon, asrSegmentation, ocr = { pdfInfo, renderPage, recognize }, transcribe }) {
  const options = { cacheDirectory: join(cache, 'swift'), dpi }
  const info = await ocr.pdfInfo(pdf, options), split = book.id === 'latelier-a1-cahier', totalPages = info.pageCount * (split ? 2 : 1)
  const pdfKey = await inputSignature(pdf), pages = [], all = [], issues = [], pageRule = scanPageRule(book.id, toc)
  for (let order = 1; order <= totalPages; order++) {
    if (!select(order)) continue
    const pdfPage = split ? Math.ceil(order / 2) : order, half = split ? order % 2 ? 'left' : 'right' : 'full'
    const key = `${pdfKey}-${pdfPage}-${half}-${dpi}`, image = join(cache, 'render', `${key}.png`)
    await noSymlinks(image, { missing: true })
    await mkdir(join(cache, 'render'), { recursive: true })
    await cached(join(cache, 'render', `${key}.json`), async () => ocr.renderPage(pdf, pdfPage, image, { ...options, half }))
    const result = await cached(join(cache, 'ocr', `${key}.json`), () => ocr.recognize(image, options))
    const rawLines = result.lines.map((l, i) => ({ ...l, id: `line-${i + 1}` }))
    const reviewKey = pageRule && order >= pageRule.validFrom ? String((pageRule.basis === 'order' ? order : pdfPage) + pageRule.offset) : `front-${order}`
    const corrected = applyScanReview(rawLines, scanReview, reviewKey, scanReview?.pages.some((p) => p.key === reviewKey) ? digest(await readFile(image)) : null)
    const lines = readingOrder(corrected, result.width)
    const numbering = scanPageNumber({ order, pdfPage, lines, height: result.height }, pageRule, { split })
    const page = numbering.page, pageKey = page === null ? `front-${order}` : String(page)
    if (numbering.conflict) issues.push({ type: 'printed-page-rule-conflict', order, pdfPage, page, observed: numbering.observed })
    // OCR duplicates are quarantined under the physical order, never overwrite another page.
    const duplicate = pages.some((p) => p.key === pageKey), keyForFile = duplicate ? `order-${order}` : pageKey
    if (duplicate) issues.push({ type: 'duplicate-ocr-page', order, page })
    const descriptor = { key: keyForFile, order, pdfPage, half, page: duplicate ? null : page, pageEvidence: numbering.evidence, observedPageNumbers: numbering.observed, width: result.width, height: result.height, sourceRef: ref({ page: duplicate ? null : page }) }
    if (page === null && numbering.evidence !== 'unnumbered-before-rule') issues.push({ type: 'printed-page-unresolved', order, pdfPage, half })
    const paragraphs = paragraphsFromLines(lines)
    const text = { ...descriptor, lines, paragraphs, text: paragraphs.map((p) => p.text).join('\n\n'), accuracy: 'ocr', confidence: result.confidence, coordinateSystem: 'top-left-pixels' }
    await copyLocal(join(cache, 'render'), `${key}.png`, join(target, 'pages', `${keyForFile}.png`))
    await writeJson(join(target, 'text', `${keyForFile}.json`), text)
    all.push(text); pages.push(descriptor)
    progress(`OCR ${order}/${totalPages}`)
  }
  const contents = toc ? { units: structuredClone(toc.units), candidates: [], issues: [] } : parseScanContents(all, all)
  const sections = []
  issues.push(...contents.issues)
  for (const page of pages) {
    const unit = contents.units.find((u) => page.page !== null && page.page >= u.startPage && page.page <= u.endPage)?.unit
    page.sourceRef = ref({ page: page.page, unit })
    const text = all.find((p) => p.order === page.order); text.sourceRef = page.sourceRef
    await writeJson(join(target, 'text', `${page.key}.json`), text)
  }
  // Use all printed pages conservatively before the edition offset is known.
  const audioResult = await importAudio({ source: audio, target, cache, noAsr, ref, progress, transcribe, modelDirectory, asrSegmentation, referenceText: all.map((p) => p.text).join('\n') })
  const { media, drafts } = audioResult
  for (const draft of drafts) { const comparison = audioComparison(draft.text); draft.comparisonText = comparison.text; draft.announcement = comparison.removed }
  issues.push(...audioResult.issues)
  let candidates = [], pairing = null, answers = []
  if (split) {
    const answerPages = answerSectionPages(all, toc)
    const result = splitAnswers(answerPages.map((p) => ({ ...p, lines: scanReadingOrder(p.lines, p.width, p.height, { split }) })), { sectionSelected: true })
    answers = result.answers; issues.push(...result.issues)
    if (answerPages.length) sections.push({ title: 'Corrigés', startPage: answerPages[0].page, endPage: answerPages.at(-1).page })
    await writeJson(join(target, 'answers.json'), answers.map((a) => ({ ...a, sourceRef: ref({ page: a.page, unit: a.unit }) })))
  }
  const transcriptPages = scanTranscriptPages(all, toc ?? (!split ? { transcripts: { startPdfPage: 162 } } : null))
  const result = splitScanTranscripts(transcriptPages, { unitTitles: contents.units.map((u) => u.title), maxPiste: book.expected.audio, endOrder: toc?.transcripts?.endPrintedPage ? pages.find((p) => p.page === toc.transcripts.endPrintedPage)?.order : undefined })
  candidates = result.transcripts; issues.push(...result.issues)
  if (transcriptPages.length) sections.push({ title: 'Transcriptions des enregistrements', startPage: transcriptPages[0].page, endPage: transcriptPages.at(-1).page })
  const differentEdition = ['latelier-a1', 'latelier-a1-cahier'].includes(book.id)
  if (differentEdition && noAsr) issues.push({ type: 'a1-pairing-not-run', text: '--no-asr：新版音频未与旧版原文配对，不挂页，不发布原文。' })
  else if (!noAsr) {
    pairing = pairScans(candidates.filter((t) => !t.incomplete), drafts, { differentEdition })
    issues.push(...pairing.issues)
  }
  for (const transcript of candidates) {
    if (!transcript.page || transcript.page > (pageRule?.offset ?? 0) + totalPages) {
      transcript.incomplete = true
      // Missing page references were already reported by splitScanTranscripts.
      if (transcript.page) issues.push({ type: 'transcript-page-out-of-range', piste: transcript.piste, page: transcript.page })
      continue
    }
    const match = pairing ? pairing.matches.find((m) => m.oldPiste === transcript.piste) : differentEdition ? null : { newPiste: transcript.piste, confirmed: true }
    if (!match) {
      transcript.incomplete = true
      if (!noAsr) transcript.pairingDiagnostic = diagnoseUnpaired(transcript, drafts, pairing)
      transcript.reviewReason ??= noAsr ? 'pairing-not-run' : pairing?.issues.find((i) => i.oldPiste === transcript.piste)?.type ?? 'pair-audio-missing'
      continue
    }
    transcript.pairingConfirmed = match.confirmed
    transcript.pairingEvidence = match.evidence
    transcript.oldPiste = transcript.piste
    transcript.mediaPiste = match.newPiste
    const medium = media.find((m) => m.kind === 'audio' && m.piste === match.newPiste), asr = drafts.find((d) => d.piste === match.newPiste && !d.truncated)
    if (!medium) { transcript.incomplete = true; continue }
    transcript.mediaFile = medium.file
    if (asr) {
      const alignment = alignWords(transcript.text, asr.comparisonText ?? asr.text, { lexicon })
      Object.assign(transcript, alignment)
      if (alignment.differences.length) issues.push({ type: 'ocr-asr-differences', piste: transcript.piste, mediaPiste: match.newPiste, agreement: alignment.agreement, differences: alignment.differences })
    } else { transcript.accuracy = 'ocr'; transcript.agreement = null }
    if (!asr || !match.confirmed || transcript.accuracy === 'ocr') {
      transcript.accuracy = 'ocr'
      transcript.review = diagnoseUnpaired(transcript, drafts, pairing).reason
    }
    if (transcript.incomplete) continue
    const unit = contents.units.find((u) => transcript.page >= u.startPage && transcript.page <= u.endPage)?.unit
    medium.page = transcript.page
    medium.unit = unit ?? null
    medium.sourceRef = ref({ page: transcript.page, unit })
    if (asr) asr.sourceRef = medium.sourceRef
    medium.locations = [{ page: transcript.page, sourceRef: medium.sourceRef, evidence: 'official-transcript' }]
    transcript.sourceRef = medium.sourceRef
  }
  if (differentEdition && pairing) for (const piste of pairing.unmatchedNew) {
    const medium = media.find((m) => m.kind === 'audio' && m.piste === piste)
    const before = pairing.matches.filter((m) => m.newPiste < piste).at(-1), after = pairing.matches.find((m) => m.newPiste > piste)
    const a = media.find((m) => m.kind === 'audio' && m.piste === before?.newPiste)?.unit, b = media.find((m) => m.kind === 'audio' && m.piste === after?.newPiste)?.unit
    if (medium && a !== null && a !== undefined && a === b) { medium.unit = a; medium.sourceRef = ref({ unit: a }); medium.unitEvidence = 'neighbor-matches-same-unit' }
    issues.push({ type: 'new-a1-audio', piste, unit: medium?.unit ?? null, text: '未配对段（可能新增，也可能受 OCR 或相似度影响）；仅两侧同单元时归类，不猜页码。' })
  }
  if (video) {
    const videoFiles = await listFiles(video)
    for (const href of videoFiles.filter((p) => mediaType(p) === 'video')) {
      const file = basename(href), unit = file.match(/[_-]v(\d+)/iu)?.[1], knownUnit = contents.units.some((u) => u.unit === unit)
      const medium = { id: `video-${file}`, kind: 'video', file, piste: null, page: null, unit: knownUnit ? unit : null, sourceRef: ref({ unit: knownUnit ? unit : undefined }), locations: [], unitEvidence: 'new-edition-filename-needs-review' }
      await copyLocal(video, href, join(target, 'media', file))
      const subtitle = href.replace(/\.mp4$/iu, '.vtt')
      if (videoFiles.includes(subtitle)) { medium.subtitle = basename(subtitle); await copyLocal(video, subtitle, join(target, 'media', medium.subtitle)) }
      media.push(medium)
      issues.push({ type: 'new-edition-video-unit-review', file, proposedUnit: unit, text: '新版视频的单元主题需与旧版课本核对，不挂页。' })
    }
  }
  const audit = scanAudit({ candidates, media, drafts, pairing, review: scanReview, partial: pages.length !== totalPages })
  await writeJson(join(target, 'review', 'scan-audit.json'), audit)
  await writeJson(join(target, 'asr-drafts.json'), drafts)
  return { title: book.title, totalPages, physicalPages: info.pageCount, pageCount: pages.length, pages, units: contents.units, tocCandidates: contents.candidates, sections, pageRule, pageRuleCheck: { observed: pages.filter((p) => p.observedPageNumbers.length).length, matched: pages.filter((p) => p.observedPageNumbers.length === 1 && p.observedPageNumbers[0] === p.page).length, conflicts: issues.filter((i) => i.type === 'printed-page-rule-conflict').length }, media, inventory: { audio: media.filter((m) => m.kind === 'audio').length, video: media.filter((m) => m.kind === 'video').length }, candidates, drafts, answers, issues, samples: all, pairing, scanAudit: audit, signature: digest(`${pdfKey}-${dpi}-${pages.map((p) => p.order).join(',')}-${noAsr}`) }
}
