import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { pipeToResponse } from './streamResponse.mjs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existingBundledPath } from './contentLibrary.mjs'

const moduleUrl = new URL(import.meta.url)
const projectRoot = moduleUrl.protocol === 'file:' ? fileURLToPath(new URL('..', moduleUrl)) : process.cwd()
export const APP_SUPPORT_EDITO_ROOT = join(
  homedir(), 'Library', 'Application Support', 'Parcours', 'library', 'Edito B2',
)
export const DEFAULT_EDITO_ROOT = APP_SUPPORT_EDITO_ROOT
export const DEFAULT_TRANSCRIPT_INDEX = join(projectRoot, 'private-data', 'edito-b2-student-transcripts.json')
export const APP_SUPPORT_TRANSCRIPT_INDEX = join(
  homedir(), 'Library', 'Application Support', 'Parcours', 'private-data', 'edito-b2-student-transcripts.json',
)

const COLLECTIONS = {
  student: {
    id: 'edito-student',
    title: 'Édito B2 · 学生用书',
    folderLabel: '学生用书音频',
    documentLabel: '学生用书.pdf',
  },
  workbook: {
    id: 'edito-workbook',
    title: 'Édito B2 · 练习册',
    folderLabel: '练习册音频',
    documentLabel: '练习册.pdf',
  },
}

/**
 * The one place that says where Édito B2 is read from: the folder of PDFs and audio, and the
 * student-book transcript index. Everything else in this module goes through it, so moving the
 * content (for example into the app bundle) changes only this function.
 *
 * Root: `root` or PARCOURS_LIBRARY_ROOT, else the bundled content library's `edito/` (self-use
 * build), else ~/Library/Application Support/Parcours/library/Edito B2.
 * Index: `transcriptPath` or PARCOURS_EDITO_TRANSCRIPTS, else the library's
 * `edito/student-transcripts.json`, else Application Support's private-data copy when present,
 * else the project's Git-ignored private-data/.
 * Materials: other files that used to sit beside Édito (for example 练习题.pdf) — the library's
 * `personal/资料` in a self-use build, else the Édito root itself.
 * The library wins over the local archive; all of it is read-only here.
 */
export function editoContentLocation({ root, transcriptPath, environment = process.env } = {}) {
  const configuredRoot = root ?? environment.PARCOURS_LIBRARY_ROOT
  const configuredIndex = transcriptPath ?? environment.PARCOURS_EDITO_TRANSCRIPTS
  const resolvedRoot = resolve(configuredRoot || existingBundledPath('edito', environment) || APP_SUPPORT_EDITO_ROOT)
  return {
    root: resolvedRoot,
    transcriptIndex: resolve(configuredIndex
      || existingBundledPath('editoTranscripts', environment)
      || (existsSync(APP_SUPPORT_TRANSCRIPT_INDEX) ? APP_SUPPORT_TRANSCRIPT_INDEX : DEFAULT_TRANSCRIPT_INDEX)),
    materialsRoot: resolve((!configuredRoot && existingBundledPath('personalMaterials', environment)) || resolvedRoot),
  }
}

export function resolveEditoLibraryRoot(root, options = {}) {
  return editoContentLocation({ root, environment: options.environment }).root
}

function libraryRoot(root) {
  return editoContentLocation({ root }).root
}

function transcriptIndexPath(path) {
  return editoContentLocation({ transcriptPath: path }).transcriptIndex
}

function children(path) {
  if (!existsSync(path) || !statSync(path).isDirectory()) return []
  return readdirSync(path, { withFileTypes: true })
}

function findDirectDirectory(root, label) {
  const entry = children(root).find((item) => item.isDirectory() && item.name.includes(label))
  return entry ? join(root, entry.name) : undefined
}

function findDirectFile(root, label) {
  const entry = children(root).find((item) => item.isFile() && item.name.includes(label))
  return entry ? join(root, entry.name) : undefined
}

function findNestedFile(root, fileName, remainingDepth = 3) {
  if (remainingDepth < 0) return undefined
  for (const entry of children(root)) {
    const path = join(root, entry.name)
    if (entry.isFile() && entry.name === fileName) return path
    if (entry.isDirectory()) {
      const nested = findNestedFile(path, fileName, remainingDepth - 1)
      if (nested) return nested
    }
  }
  return undefined
}

export function parseStudentTrackNumber(fileName) {
  const match = fileName.match(/piste(\d{3})\.mp3$/i)
  return match ? Number(match[1]) : undefined
}

export function parseWorkbookTrackNumber(fileName) {
  const match = fileName.match(/^(\d{2})_Edito_B2_Cahier\.mp3$/i)
  return match ? Number(match[1]) : undefined
}

function audioFiles(directory, collection) {
  if (!directory) return []
  const parser = collection === 'student' ? parseStudentTrackNumber : parseWorkbookTrackNumber
  return children(directory).flatMap((entry) => {
    if (!entry.isFile()) return []
    const trackNumber = parser(entry.name)
    if (!trackNumber) return []
    const path = join(directory, entry.name)
    return [{ trackNumber, path, fileName: entry.name, size: statSync(path).size }]
  }).sort((left, right) => left.trackNumber - right.trackNumber)
}

function readTranscriptIndex(path) {
  if (!existsSync(path)) return new Map()
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.tracks)) return new Map()
    return new Map(parsed.tracks.flatMap((track) => {
      if (!Number.isInteger(track?.trackNumber) || typeof track?.transcript !== 'string') return []
      return [[track.trackNumber, track]]
    }))
  } catch {
    return new Map()
  }
}

export function discoverEditoLibrary(options = {}) {
  const { materialsRoot } = editoContentLocation({ root: options.root })
  const root = libraryRoot(options.root)
  const studentDirectory = findDirectDirectory(root, COLLECTIONS.student.folderLabel)
  const workbookDirectory = findDirectDirectory(root, COLLECTIONS.workbook.folderLabel)
  const transcripts = readTranscriptIndex(transcriptIndexPath(options.transcriptPath))
  const documents = {
    student: findDirectFile(root, COLLECTIONS.student.documentLabel),
    workbook: findDirectFile(root, COLLECTIONS.workbook.documentLabel),
    practice: findNestedFile(root, '练习题.pdf') ?? (materialsRoot !== root ? findNestedFile(materialsRoot, '练习题.pdf') : undefined),
  }
  return {
    rootAvailable: existsSync(root),
    root,
    transcriptPath: transcriptIndexPath(options.transcriptPath),
    transcripts,
    documents,
    collections: {
      student: audioFiles(studentDirectory, 'student'),
      workbook: audioFiles(workbookDirectory, 'workbook'),
    },
  }
}

function megabytes(bytes) {
  return `${(bytes / 1_048_576).toFixed(1)} MB`
}

function collectionEpisodes(collection, library) {
  const definition = COLLECTIONS[collection]
  const documentKind = collection === 'student' ? 'student' : 'workbook'
  return library.collections[collection].map((file) => {
    const transcript = collection === 'student' ? library.transcripts.get(file.trackNumber) : undefined
    const padded = String(file.trackNumber).padStart(collection === 'student' ? 3 : 2, '0')
    const pageLabel = transcript?.page ? `教材第 ${transcript.page} 页` : '配套教材'
    return {
      id: `${definition.id}-${padded}`,
      title: transcript?.title || `${definition.title} · 音轨 ${padded}`,
      description: `${pageLabel} · ${megabytes(file.size)} · 私人本地资料`,
      publishedAt: '',
      duration: '本地 MP3',
      pageUrl: `/api/library/edito/document?kind=${documentKind}`,
      audioUrl: `/api/listening/edito/audio?collection=${collection}&track=${file.trackNumber}`,
      source: definition.title,
      sourceKind: definition.id,
      transcriptAvailable: Boolean(transcript?.transcript),
      trackNumber: file.trackNumber,
      pageLabel,
    }
  })
}

export function buildEditoFeed(options = {}) {
  const library = discoverEditoLibrary(options)
  const studentEpisodes = collectionEpisodes('student', library)
  const workbookEpisodes = collectionEpisodes('workbook', library)
  return {
    available: library.rootAvailable && (studentEpisodes.length > 0 || workbookEpisodes.length > 0),
    documents: {
      student: Boolean(library.documents.student),
      workbook: Boolean(library.documents.workbook),
      practice: Boolean(library.documents.practice),
    },
    collections: [
      {
        id: COLLECTIONS.student.id,
        title: COLLECTIONS.student.title,
        description: '本机学生用书音频；教材官方转录保存在 Git 忽略的私人索引中。',
        transcriptMode: studentEpisodes.some((episode) => episode.transcriptAvailable) ? 'official-local' : 'unavailable',
        episodes: studentEpisodes,
      },
      {
        id: COLLECTIONS.workbook.id,
        title: COLLECTIONS.workbook.title,
        description: '本机练习册音频；当前 PDF 没有可稳定提取的转录，只记录真实播放时间。',
        transcriptMode: 'unavailable',
        episodes: workbookEpisodes,
      },
    ],
  }
}

export function getEditoTranscript(trackNumber, options = {}) {
  if (!Number.isInteger(trackNumber) || trackNumber < 1 || trackNumber > 999) {
    throw new Error('音轨编号无效。')
  }
  const library = discoverEditoLibrary(options)
  const track = library.transcripts.get(trackNumber)
  if (!track?.transcript) throw new Error('这条音轨没有可用的教材官方转录。')
  return {
    transcript: track.transcript,
    source: '本机《Édito B2》学生用书官方转录页',
    title: track.title,
    page: track.page,
  }
}

function resolveAudioFile(collection, trackNumber, options = {}) {
  if (!Object.hasOwn(COLLECTIONS, collection)) return undefined
  const library = discoverEditoLibrary(options)
  return library.collections[collection].find((file) => file.trackNumber === trackNumber)?.path
}

export function getEditoAudioPath(collection, trackNumber, options = {}) {
  if (!['student', 'workbook'].includes(collection)) throw new Error('Édito B2 音频来源无效。')
  if (!Number.isInteger(trackNumber) || trackNumber < 1 || trackNumber > 999) throw new Error('音轨编号无效。')
  const path = resolveAudioFile(collection, trackNumber, options)
  if (!path) throw new Error('本机没有找到这条 Édito B2 音频。')
  return path
}

function resolveDocument(kind, options = {}) {
  if (!['student', 'workbook', 'practice'].includes(kind)) return undefined
  return discoverEditoLibrary(options).documents[kind]
}

export function parseByteRange(header, size) {
  if (!header) return undefined
  const match = header.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (!match[1] && !match[2])) return null
  let start
  let end
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isInteger(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : size - 1
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size || end < start) return null
  return { start, end: Math.min(end, size - 1) }
}

export function streamFile(request, response, path, contentType) {
  const size = statSync(path).size
  const range = parseByteRange(request.headers.range, size)
  const commonHeaders = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(basename(path))}`,
    'X-Content-Type-Options': 'nosniff',
  }
  if (range === null) {
    response.writeHead(416, { ...commonHeaders, 'Content-Range': `bytes */${size}` })
    response.end()
    return
  }
  if (range) {
    response.writeHead(206, {
      ...commonHeaders,
      'Content-Length': range.end - range.start + 1,
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
    })
    if (request.method === 'HEAD') response.end()
    else return pipeToResponse(createReadStream(path, { start: range.start, end: range.end }), response)
    return
  }
  response.writeHead(200, { ...commonHeaders, 'Content-Length': size })
  if (request.method === 'HEAD') response.end()
  else return pipeToResponse(createReadStream(path), response)
}

export function streamEditoAudio(request, response, collection, trackNumber, options = {}) {
  const path = getEditoAudioPath(collection, trackNumber, options)
  streamFile(request, response, path, 'audio/mpeg')
}

export function streamEditoDocument(request, response, kind, options = {}) {
  const path = resolveDocument(kind, options)
  if (!path) throw new Error('本机没有找到这份 Édito B2 文档。')
  streamFile(request, response, path, 'application/pdf')
}
