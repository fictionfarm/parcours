import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { ensureDirectory, refuseLinks } from './safeFiles.mjs'
import { join } from 'node:path'
import { contentDirectory } from './contentStore.mjs'
import { contentItemRoot } from './contentLibrary.mjs'
import { textbookTitle } from '../src/learn/textbookTitle.mjs'
import { learnDirectory } from './learn.mjs'
import { safePath } from './textbooks/paths.mjs'
import { ListeningError } from './blindListening.mjs'
import { preferredInstalledModelId, transcribeAudioPath, TRANSCRIPTION_SEGMENTATION } from './transcription.mjs'
import { MIN_GIST_WORDS, LISTENING_COUNTS, WORDS_PER_GAP, listeningWords } from './listeningRules.mjs'

export const LISTENING_BOOKS = ['latelier-a1', 'latelier-a1-cahier', 'latelier-a2', 'latelier-b1', 'latelier-b1-cahier', 'latelier-b2', 'latelier-b2-cahier']
const RELIABLE = new Set(['original', 'joined', 'ocr-verified'])
const hash = (value) => createHash('sha256').update(value).digest('hex')
export const frequencyWord = (word) => word.normalize('NFC').toLocaleLowerCase('fr').replace(/['ʼ]/gu, '’')
// No redistributable frequency list is bundled. Count exact word forms in the
// imported A1/A2 textbook transcripts; never ship or mutate the private corpus.
export const HIGH_FREQUENCY_MIN = 3
export function frequentTextbookWords(transcripts) {
  const counts = new Map(), seen = new Set()
  for (const transcript of transcripts) {
    if (!reliableTranscript(transcript) || seen.has(transcript.text)) continue
    seen.add(transcript.text)
    for (const match of listeningWords(transcript.text)) {
      if (!gapAllowed(transcript, match.index, match.index + match[0].length)) continue
      const key = frequencyWord(match[0])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return new Set([...counts].filter(([, count]) => count >= HIGH_FREQUENCY_MIN).map(([word]) => word))
}
export function reliableTranscript(transcript) {
  return transcript?.gradingEligible === true && RELIABLE.has(transcript.accuracy)
    && (transcript.verifiedRatio == null || transcript.verifiedRatio >= 0.95)
    && transcript.pairingConfirmed !== false && !transcript.truncated && Boolean(transcript.text?.trim())
}
export function selectTrackTranscript(transcripts, medium) {
  // Pair by importer-approved media identity, never by a page shared by tracks.
  const matched = transcripts.filter((t) => (t.kind == null || t.kind === 'audio')
    && (t.mediaFile === medium.file || t.sourceRef?.media === medium.id))
  if (matched.length !== 1) return undefined
  return matched[0]
}
export function gapAllowed(transcript, from, to) {
  if (!reliableTranscript(transcript)) return false
  if (!transcript.tokens?.length) return true
  const tokens = transcript.tokens.filter((token) => token.start < to && token.end > from)
  return tokens.length > 0 && tokens.every((token) => RELIABLE.has(token.accuracy))
}
/** Share of all OCR word tokens that were checked; below this an OCR transcript is not used at all (ASR instead). */
export const PARTIAL_OCR_MIN_SHARE = 0.8
const checkedShare = (tokens) => tokens.length ? tokens.filter((token) => RELIABLE.has(token.accuracy)).length / tokens.length : 0
/**
 * Textbook OCR paired with its track whose tokens were only partly checked (verifiedRatio below 0.95, or `ocr` with
 * checked tokens). It is not a machine transcript: comprehension may quote the checked spans (see verifiedShare);
 * dictation, discrimination and retell points still need a reliable transcript.
 */
export function partialTranscript(transcript) {
  return !reliableTranscript(transcript) && transcript?.gradingEligible === true && ['ocr', 'ocr-verified'].includes(transcript.accuracy)
    && transcript.pairingConfirmed !== false && !transcript.truncated && Boolean(transcript.text?.trim())
    && Array.isArray(transcript.tokens) && checkedShare(transcript.tokens) >= PARTIAL_OCR_MIN_SHARE
}
/** Share (0–1) of the word tokens in [from, to) that were checked; 1 for a reliable transcript without tokens. */
export function verifiedShare(transcript, from, to) {
  const reliable = reliableTranscript(transcript)
  if (!reliable && !partialTranscript(transcript)) return 0
  if (!transcript.tokens?.length) return reliable ? 1 : 0
  return checkedShare(transcript.tokens.filter((token) => token.start < to && token.end > from))
}
async function optionalJson(root, child, fallback) {
  try { return JSON.parse(await readFile(await safePath(root, child), 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}
export async function readListeningBooks(content = contentDirectory()) {
  return (await Promise.all(LISTENING_BOOKS.map(async (id) => {
    // The app's content library when it has this book, else the local content folder.
    const root = contentItemRoot(content, 'textbooks', id)
    const manifest = await optionalJson(root, `${id}/manifest.json`)
    if (!manifest) return undefined
    const transcripts = await optionalJson(root, `${id}/transcripts.json`, [])
    return { manifest, transcripts }
  }))).filter(Boolean)
}
export function usableListeningWords(transcript, estimate) {
  const reliable = reliableTranscript(transcript)
  const text = reliable ? transcript.text : estimate ?? transcript?.text
  const words = listeningWords(text)
  return reliable ? words.filter((m) => gapAllowed(transcript, m.index, m.index + m[0].length)) : words
}
export function trackEligibility(transcript, frequentWords, level, estimate) {
  const reliable = reliableTranscript(transcript)
  const text = reliable ? transcript.text : estimate ?? transcript?.text
  const usable = usableListeningWords(transcript, estimate)
  const gaps = reliable ? usable.filter((m) => !['A1', 'A2'].includes(level) || frequentWords.has(frequencyWord(m[0]))) : []
  const gist = !text?.trim() || usable.length >= MIN_GIST_WORDS
  const { minGaps } = LISTENING_COUNTS[level]
  const dictation = gaps.length >= minGaps && usable.length >= Math.max(MIN_GIST_WORDS, WORDS_PER_GAP * minGaps)
  return { gist, dictation, listenOnly: !gist && !dictation }
}
export function trackMaterial(book, medium, transcript, frequentWords, level, estimate) {
  const page = medium.page ?? medium.locations?.find((l) => l.page != null)?.page ?? transcript?.sourceRef?.page ?? transcript?.page
  const unit = medium.unit ?? transcript?.sourceRef?.unit ?? book.units?.find((u) => page != null && page >= u.startPage && page <= u.endPage)?.unit
  const ref = { kind: 'textbook', id: book.id, label: textbookTitle(book),
    media: medium.id, ...(unit == null ? {} : { unit: String(unit) }), ...(page == null ? {} : { page }) }
  const eligibility = trackEligibility(transcript, frequentWords, level ?? /-([ab][12])/u.exec(book.id)?.[1].toUpperCase() ?? 'A1', estimate)
  // Known length only: tasks need it to skip tracks too short for three gist questions.
  const text = reliableTranscript(transcript) ? transcript.text : estimate ?? transcript?.text
  const usableWords = text?.trim() ? usableListeningWords(transcript, estimate).length : undefined
  return { source: { id: book.id, name: textbookTitle(book), minutes: 0 },
    episode: { id: `${book.id}:${medium.id}`, title: medium.title || `音轨 ${medium.piste ?? medium.id}`, pageUrl: '',
      audioUrl: `/api/textbooks/${book.id}/media/${encodeURIComponent(medium.file)}`, publishedAt: '', duration: '' },
    textbook: book.id, media: medium.id, sourceRef: ref, ...eligibility, ...(usableWords == null ? {} : { usableWords }), accuracy: transcript?.accuracy ?? 'asr', ...(level ? { level } : {}) }
}
export function groupListeningMaterials(books, records = [], level, estimates = new Map()) {
  const frequent = frequentTextbookWords(books.filter(({ manifest: b }) => ['latelier-a1', 'latelier-a2'].includes(b.id)).flatMap((b) => b.transcripts))
  return books.map(({ manifest: book, transcripts }) => {
    const groups = new Map()
    for (const medium of book.media.filter((m) => m.kind === 'audio')) {
      const material = trackMaterial(book, medium, selectTrackTranscript(transcripts, medium), frequent, level, estimates.get(`${book.id}:${medium.id}`))
      const unit = material.sourceRef.unit ?? null
      const previous = records.filter((r) => r.sourceRef?.id === book.id && r.sourceRef.media === medium.id).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
      if (!groups.has(unit)) groups.set(unit, { unit, title: book.units?.find((u) => String(u.unit) === unit)?.title ?? (unit == null ? '单元待核对' : `单元 ${unit}`), tracks: [] })
      groups.get(unit).tracks.push({ ...material, ...(previous ? { lastResult: { correct: previous.correct, total: previous.total, at: previous.at } } : {}) })
    }
    return { id: book.id, title: textbookTitle(book), units: [...groups.values()].sort((a, b) => a.unit == null ? 1 : b.unit == null ? -1 : a.unit.localeCompare(b.unit, 'fr', { numeric: true })) }
  }).filter((book) => book.units.length)
}
export async function listeningCatalogue(records = [], options = {}) {
  const books = await readListeningBooks(options.content), estimates = new Map()
  await Promise.all(books.map(async ({ manifest: book, transcripts }) => {
    await Promise.all(book.media.filter((m) => m.kind === 'audio').map(async (medium) => {
      estimates.set(`${book.id}:${medium.id}`, await trackEstimate(book, medium, selectTrackTranscript(transcripts, medium), options))
    }))
  }))
  return groupListeningMaterials(books, records, options.level, estimates)
}
export async function resolveTextbookTrack(input, options = {}) {
  if (!LISTENING_BOOKS.includes(input?.textbook) || typeof input.media !== 'string') throw new ListeningError('没有这段教材音频。', 404)
  const books = await readListeningBooks(options.content)
  const entry = books.find((b) => b.manifest.id === input.textbook)
  const medium = entry?.manifest.media.find((m) => m.kind === 'audio' && m.id === input.media)
  if (!medium) throw new ListeningError('没有这段教材音频。', 404)
  const transcript = selectTrackTranscript(entry.transcripts, medium)
  const frequentWords = frequentTextbookWords(books.filter((b) => ['latelier-a1', 'latelier-a2'].includes(b.manifest.id)).flatMap((b) => b.transcripts))
  const estimate = await trackEstimate(entry.manifest, medium, transcript, options)
  return { book: entry.manifest, medium, transcript, frequentWords, material: trackMaterial(entry.manifest, medium, transcript, frequentWords, options.level, estimate) }
}
async function importedDraft(root, medium) {
  const drafts = await optionalJson(root, 'asr-drafts.json', [])
  return drafts.find((d) => d.file === medium.file && d.text?.trim() && !d.truncated && d.segmentation === TRANSCRIPTION_SEGMENTATION)
}
async function localTranscriptCache(root, book, medium, options) {
  const audio = await safePath(root, `media/${medium.file}`)
  const audioHash = hash(await readFile(audio))
  const directory = join(options.directory ?? learnDirectory(), 'listening-transcripts')
  const path = join(directory, `${hash(`${book.id}:${medium.id}:${audioHash}:${TRANSCRIPTION_SEGMENTATION}`)}.json`)
  let asr
  try { asr = JSON.parse(await readFile(path, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error }
  return { audio, audioHash, directory, path, asr }
}
// Read-only catalogue lookup: never transcribe just to decide which link to show.
async function trackEstimate(book, medium, transcript, options) {
  if (reliableTranscript(transcript) || partialTranscript(transcript) || transcript?.text?.trim() && listeningWords(transcript.text).length < MIN_GIST_WORDS) return transcript.text
  const root = join(contentItemRoot(options.content ?? contentDirectory(), 'textbooks', book.id), book.id)
  const draft = await importedDraft(root, medium)
  if (draft) return draft.text
  // Missing/unsafe audio must not prevent browsing the remaining tracks.
  try {
    const { asr } = await localTranscriptCache(root, book, medium, options)
    return !asr?.truncated && asr?.text?.trim() ? asr.text : transcript?.text
  } catch { return transcript?.text }
}
export async function saveListeningCache(path, value) {
  const temp = `${path}.${randomUUID()}.tmp`
  await refuseLinks(path)
  try { await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, path) }
  finally { await rm(temp, { force: true }) }
}
/** Local ASR caches belong to learn/, never content/. No model download or cloud fallback. */
export async function textbookListeningText(input, options = {}) {
  const track = await resolveTextbookTrack(input, options)
  const { book, medium, transcript } = track
  if (reliableTranscript(transcript)) return { ...track, text: transcript.text, accuracy: transcript.accuracy,
    version: hash(JSON.stringify(transcript)), reliable: true }
  if (track.material.listenOnly) return { ...track, reliable: false }
  // Partly checked OCR is the textbook's own text: better than ASR, and its checked spans can carry details.
  if (partialTranscript(transcript)) return { ...track, text: transcript.text, accuracy: transcript.accuracy,
    version: hash(JSON.stringify(transcript)), reliable: false, partial: true }
  const root = join(contentItemRoot(options.content ?? contentDirectory(), 'textbooks', book.id), book.id)
  const draft = await importedDraft(root, medium)
  if (draft) return { ...track, text: draft.text, accuracy: 'asr', reliable: false, version: hash(JSON.stringify([transcript, draft])) }
  const { audio, audioHash, directory, path, asr: cached } = await localTranscriptCache(root, book, medium, options)
  let asr = cached
  if (!asr?.text?.trim() || asr.truncated) {
    const model = options.modelId ?? preferredInstalledModelId()
    if (!model && !options.transcribe) throw new ListeningError('这段音频没有可靠原文；请先在设置中安装本机转写模型。', 503)
    try { asr = await (options.transcribe ?? transcribeAudioPath)(audio, model) }
    catch { throw new ListeningError('本机转写失败，请检查 Whisper 模型和音频解码工具后重试。', 503) }
    options.signal?.throwIfAborted()
    if (!asr?.text?.trim() || asr.truncated) throw new ListeningError('本机转写不完整，这段音频暂时不能出题。', 422)
    asr = { ...asr, listenOnly: listeningWords(asr.text).length < MIN_GIST_WORDS }
    await ensureDirectory(directory)
    await saveListeningCache(path, asr)
  }
  return { ...track, text: asr.text, accuracy: 'asr', reliable: false, version: hash(`${audioHash}:${JSON.stringify([transcript, asr])}`) }
}
