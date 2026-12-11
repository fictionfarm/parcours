// 设置 · 学习记录 › 从备份恢复: put back a zip that « 导出一份备份 » wrote (learnFolder.mjs).
// The backup holds exactly one folder, the learn store's folder, so restoring replaces exactly
// that folder and nothing else. Three steps, each undoable until the last rename:
//   1. prepare: the uploaded bytes go to a temporary file; the zip's own directory is checked
//      before anything is unpacked (one top folder, no links, no absolute or `..` paths, sizes), each
//      entry's local header is matched against it and its data inflated in memory to count the real size,
//      then ditto unpacks it into a staging folder beside the learn folder and it is checked again.
//   2. confirm: the current records are first zipped to 下载 (no copy, no restore), then the
//      current folder is renamed beside itself (learn.before-restore-<time>, never deleted) and
//      the staged folder takes its name. A failed rename puts the original folder back.
//   3. cancel: the staging folder is removed; the learn folder was never touched.
// Paths come only from the server (the learn folder it already uses); the page sends bytes and an id.
//
// 书库: a backup that carries books (<learn>/.parcours-library/books, libraryBackup.mjs) puts them back
// the same way: the books are staged beside the staged learn folder, and on confirm the current books
// folder is renamed beside itself (books.before-restore-<time>) before the staged one takes its name.
// Any failed step renames everything back, so neither folder is left half restored. A backup without
// books (older ones) leaves 书库 as it is; so does a books folder reached through a link.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { cp, lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { promisify } from 'node:util'
import { createInflateRaw } from 'node:zlib'
import { createLearnStore } from './learn.mjs'
import { LearnFolderError } from './learnFolder.mjs'
import { refuseLinks } from './safeFiles.mjs'
import { BOOKS_IN_BACKUP, countBooks, LIBRARY_IN_BACKUP, libraryLinked, OVERRIDES_IN_BACKUP } from './libraryBackup.mjs'

export const MAX_RESTORE_BYTES = 1024 * 1024 * 1024
export const MAX_RESTORE_UNPACKED_BYTES = 4 * 1024 * 1024 * 1024
export const MAX_RESTORE_ENTRIES = 200_000
/** The central directory is read into memory: a backup within MAX_RESTORE_ENTRIES needs far less than this. */
export const MAX_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024
/** Every request under /api/learn/ appends this event first (mainline.ensureQuizPolicy), the backup request included. */
const MARKER_FILE = 'mainline.jsonl'
const NOT_A_BACKUP = '这不是 Parcours 导出的学习记录备份（.zip）。'

const execFileAsync = promisify(execFile)
const defaultRun = (command, args) => execFileAsync(command, args, { timeout: 10 * 60_000 })
const pad = (value) => String(value).padStart(2, '0')
const stamp = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`

/** The zip's central directory: names, sizes and the Unix file type, read without unpacking. */
export async function readZipDirectory(path) {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    if (size < 22) throw new LearnFolderError(NOT_A_BACKUP, 422)
    const tailLength = Math.min(size, 22 + 0xffff)
    const tail = Buffer.alloc(tailLength)
    await handle.read(tail, 0, tailLength, size - tailLength)
    let end = -1
    for (let index = tailLength - 22; index >= 0; index--) if (tail.readUInt32LE(index) === 0x06054b50) { end = index; break }
    if (end < 0) throw new LearnFolderError(NOT_A_BACKUP, 422)
    const count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), offset = tail.readUInt32LE(end + 16)
    if (count === 0xffff || length === 0xffffffff || offset === 0xffffffff) throw new LearnFolderError('这份备份太大（ZIP64），暂时无法恢复。', 422)
    if (count > MAX_RESTORE_ENTRIES) throw new LearnFolderError('这份备份里的文件太多，暂时无法恢复。', 422)
    if (offset + length > size) throw new LearnFolderError(NOT_A_BACKUP, 422)
    if (length > MAX_CENTRAL_DIRECTORY_BYTES) throw new LearnFolderError('这份备份里的文件太多，暂时无法恢复。', 422)
    const central = Buffer.alloc(length)
    await handle.read(central, 0, length, offset)
    const entries = []
    let at = 0
    for (let index = 0; index < count; index++) {
      if (at + 46 > central.length || central.readUInt32LE(at) !== 0x02014b50) throw new LearnFolderError(NOT_A_BACKUP, 422)
      const madeBy = central.readUInt16LE(at + 4) >> 8, flags = central.readUInt16LE(at + 8), method = central.readUInt16LE(at + 10)
      const compressed = central.readUInt32LE(at + 20), unpacked = central.readUInt32LE(at + 24)
      const nameLength = central.readUInt16LE(at + 28), extraLength = central.readUInt16LE(at + 30), commentLength = central.readUInt16LE(at + 32)
      const external = central.readUInt32LE(at + 38), local = central.readUInt32LE(at + 42)
      if (at + 46 + nameLength > central.length) throw new LearnFolderError(NOT_A_BACKUP, 422)
      const name = central.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLength)
      // Made on Unix (3) or macOS (19): the high 16 bits are st_mode.
      const mode = madeBy === 3 || madeBy === 19 ? external >>> 16 : 0
      entries.push({ name, flags, method, compressed, unpacked, local, type: mode & 0o170000 })
      at += 46 + nameLength + extraLength + commentLength
    }
    // Where the file data must end: every entry's local header and data lie before the central directory.
    Object.defineProperty(entries, 'dataEnd', { value: offset })
    return entries
  } finally { await handle.close() }
}

/** One top folder, plain files and folders only, nothing that could land outside it. Returns the top folder's name. */
export function checkZipEntries(entries) {
  if (!entries.length) throw new LearnFolderError(NOT_A_BACKUP, 422)
  let top, total = 0
  for (const entry of entries) {
    const { name } = entry
    if (!name || name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[A-Za-z]:/u.test(name)) throw new LearnFolderError('备份里有不安全的路径，已拒绝。', 422)
    const parts = name.replace(/\/$/u, '').split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..')) throw new LearnFolderError('备份里有不安全的路径，已拒绝。', 422)
    if (entry.type === 0o120000) throw new LearnFolderError('备份里有符号链接，已拒绝。', 422)
    if (entry.type !== 0 && entry.type !== 0o100000 && entry.type !== 0o040000) throw new LearnFolderError('备份里有不是普通文件的内容，已拒绝。', 422)
    if (entry.flags & 0x1) throw new LearnFolderError('备份是加密的，无法恢复。', 422)
    if (top === undefined) top = parts[0]
    else if (parts[0] !== top) throw new LearnFolderError('备份里应只有一个学习记录文件夹。', 422)
    if (parts.length === 1 && !name.endsWith('/') && entry.type !== 0o040000) throw new LearnFolderError('备份里应只有一个学习记录文件夹。', 422)
    if ((total += entry.unpacked) > MAX_RESTORE_UNPACKED_BYTES) throw new LearnFolderError('这份备份解压后太大，暂时无法恢复。', 422)
  }
  if (!entries.some((entry) => entry.name === `${top}/${MARKER_FILE}`)) throw new LearnFolderError(NOT_A_BACKUP, 422)
  return top
}

const DAMAGED = '备份内容和目录对不上，可能已损坏或被改过，已拒绝。'

/**
 * Before anything is unpacked: each entry's local header must agree with the central directory (name,
 * method, encryption, and sizes unless they follow in a data descriptor), and its data is inflated in
 * memory, chunk by chunk, without writing anything, so the real unpacked size is counted: an entry that
 * expands past what the directory declares, or a total past MAX_RESTORE_UNPACKED_BYTES, stops at once.
 */
export async function verifyZipData(path, entries, { maxTotal = MAX_RESTORE_UNPACKED_BYTES } = {}) {
  const handle = await open(path, 'r')
  let total = 0
  try {
    const end = entries.dataEnd ?? (await handle.stat()).size
    for (const entry of entries) {
      if (![0, 8].includes(entry.method)) throw new LearnFolderError(DAMAGED, 422)
      const header = Buffer.alloc(30)
      if (entry.local + 30 > end || (await handle.read(header, 0, 30, entry.local)).bytesRead !== 30 || header.readUInt32LE(0) !== 0x04034b50) throw new LearnFolderError(DAMAGED, 422)
      const flags = header.readUInt16LE(6), method = header.readUInt16LE(8)
      const compressed = header.readUInt32LE(18), unpacked = header.readUInt32LE(22)
      const nameLength = header.readUInt16LE(26), extraLength = header.readUInt16LE(28)
      const nameBytes = Buffer.alloc(nameLength)
      await handle.read(nameBytes, 0, nameLength, entry.local + 30)
      const name = nameBytes.toString(flags & 0x800 ? 'utf8' : 'latin1')
      if (name !== entry.name || method !== entry.method || (flags & 0x1) !== (entry.flags & 0x1)) throw new LearnFolderError(DAMAGED, 422)
      if (!(flags & 0x8) && (compressed !== entry.compressed || unpacked !== entry.unpacked)) throw new LearnFolderError(DAMAGED, 422)
      const start = entry.local + 30 + nameLength + extraLength
      if (start + entry.compressed > end) throw new LearnFolderError(DAMAGED, 422)
      if (entry.method === 0 && entry.compressed !== entry.unpacked) throw new LearnFolderError(DAMAGED, 422)
      let produced = 0
      const count = new Transform({
        transform(chunk, _encoding, done) {
          produced += chunk.length
          total += chunk.length
          if (total > maxTotal) done(new LearnFolderError('这份备份解压后太大，暂时无法恢复。', 422))
          else if (produced > entry.unpacked) done(new LearnFolderError(DAMAGED, 422))
          else done()
        },
      })
      if (entry.compressed > 0) {
        const source = handle.createReadStream({ start, end: start + entry.compressed - 1, autoClose: false })
        try {
          await (entry.method === 8 ? pipeline(source, createInflateRaw(), count) : pipeline(source, count))
        } catch (error) {
          if (error instanceof LearnFolderError) throw error
          throw new LearnFolderError(DAMAGED, 422)
        }
      }
      if (produced !== entry.unpacked) throw new LearnFolderError(DAMAGED, 422)
    }
  } finally { await handle.close() }
}

/** After unpacking: walk without following anything; only folders and plain files may be there. */
async function checkUnpacked(folder) {
  let newest = 0
  const walk = async (path) => {
    for (const name of await readdir(path)) {
      const child = join(path, name), info = await lstat(child)
      if (info.isSymbolicLink()) throw new LearnFolderError('备份里有符号链接，已拒绝。', 422)
      if (info.isDirectory()) await walk(child)
      else if (info.isFile()) newest = Math.max(newest, info.mtimeMs)
      else throw new LearnFolderError('备份里有不是普通文件的内容，已拒绝。', 422)
    }
  }
  await walk(folder)
  return newest
}

async function hasPolicyMarker(folder) {
  let raw
  try { raw = await readFile(join(folder, MARKER_FILE), 'utf8') } catch { return false }
  return raw.split('\n').some((line) => { try { return JSON.parse(line)?.type === 'quiz-policy-started' } catch { return false } })
}

/**
 * How many exam practices exams.jsonl holds. One practice writes many lines (section-started, draft-saved,
 * paused, recording-saved, section-submitted, ai-estimated, self-graded…), so lines are not practices:
 * each started section counts once (by its activityId), and the four sections of one mock exam count as
 * one (by its mockId). Damaged lines are skipped, as exams/store.mjs reads them.
 */
export async function examCount(path) {
  let raw
  try { raw = await readFile(path, 'utf8') } catch { return 0 }
  const sections = new Set(), mocks = new Set()
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (!event || typeof event !== 'object') continue
    if (event.type === 'mock-started' && typeof event.mockId === 'string') mocks.add(event.mockId)
    if (event.type !== 'section-started' || typeof event.activityId !== 'string') continue
    if (typeof event.mockId === 'string') mocks.add(event.mockId)
    else sections.add(event.activityId)
  }
  return sections.size + mocks.size
}

/** The counts the preview shows, read with the same validation the app uses. */
export async function recordCounts(folder) {
  if (!existsSync(folder)) return null
  const store = createLearnStore(folder)
  const records = await store.records()
  const words = await store.words().catch(() => [])
  return {
    attempts: records.attempts.length + records.materialAttempts.length,
    listening: records.listening.length,
    reading: records.reading.length,
    writing: records.writing.length,
    speaking: records.speaking.length,
    fluency: records.fluency.length,
    words: Array.isArray(words) ? words.length : 0,
    exams: await examCount(join(folder, 'exams.jsonl')),
  }
}

/** « Parcours 学习记录 2026-11-25 1430.zip » (and its « 2 » copies) gives the backup's local time. */
export function backupTimeFromName(fileName) {
  const match = /Parcours 学习记录 (\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2})/u.exec(fileName ?? '')
  if (!match) return undefined
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day, hour, minute)
  return Number.isNaN(date.getTime()) || date.getMonth() !== month - 1 ? undefined : date
}

/** 从零开始: this sentence, typed three times. Case, outer spaces and the kind of apostrophe do not matter. */
export const RESET_PHRASE = "Je suis d'accord"
export const RESET_PHRASE_TIMES = 3
const foldPhrase = (value) => String(value ?? '').normalize('NFC').trim().replace(/[’ʼ`´]/gu, "'").replace(/\s+/gu, ' ').toLowerCase()
export const isResetPhrase = (value) => typeof value === 'string' && foldPhrase(value) === foldPhrase(RESET_PHRASE)

export function createLearnRestore({
  directory,
  exportBackup,
  platform = process.platform,
  run = defaultRun,
  now = () => new Date(),
  temporaryRoot = tmpdir(),
  maxBytes = MAX_RESTORE_BYTES,
  fs = { rename },
  /** 书库's books folder (uploadedBooksDirectory); without it a restore never touches 书库. */
  libraryDirectory,
  /** content/overrides (OCR 校对): replaced when the backup carries it; without it a restore never touches it. */
  overridesDirectory,
  /**
   * Called before anything is moved: stops or waits for background writes (OCR, AI 整理, imports, requests
   * still writing to the learn folder) and returns `resume()`, called once the restore is over (or
   * undone). It may throw to cancel the restore before anything changed. See index.mjs.
   */
  quiesce,
} = {}) {
  let pending // { id, staging, folder, preview }
  let phase = 'idle' // 'idle' | 'preparing' | 'confirming'

  // A path given with a trailing slash names the same folder.
  directory = resolve(directory)
  if (libraryDirectory) libraryDirectory = resolve(libraryDirectory)
  if (overridesDirectory) overridesDirectory = resolve(overridesDirectory)
  const parent = dirname(directory), name = basename(directory)
  const clear = async () => {
    const staged = pending
    pending = undefined
    if (staged) await rm(staged.staging, { recursive: true, force: true })
  }
  const begin = (next) => {
    if (phase !== 'idle') throw new LearnFolderError(phase === 'confirming' ? '正在恢复学习记录，请稍候。' : '正在检查另一份备份，请稍候。', 409)
    phase = next
  }

  async function receive(body, declaredBytes, target) {
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) throw new LearnFolderError('备份超过 1 GB，暂时无法恢复。', 413)
    let size = 0
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length
        if (size > maxBytes) done(new LearnFolderError('备份超过 1 GB，暂时无法恢复。', 413))
        else done(null, chunk)
      },
    })
    try { await pipeline(body, limit, createWriteStream(target, { flags: 'wx' })) } catch (error) {
      if (error instanceof LearnFolderError) throw error
      throw new LearnFolderError('备份没有上传完整，请重试。', 400)
    }
    if (size === 0) throw new LearnFolderError('选中的文件是空的。', 422)
  }

  async function prepare(body, { fileName = '', declaredBytes } = {}) {
    if (platform !== 'darwin') throw new LearnFolderError('从备份恢复需要 macOS。', 501)
    begin('preparing')
    let upload, staging
    try {
      await clear() // A newer choice replaces a preview that was never confirmed.
      upload = await mkdtemp(join(temporaryRoot, 'parcours-restore-upload-'))
      const zip = join(upload, 'backup.zip')
      await receive(body, declaredBytes, zip)
      let entries
      try { entries = await readZipDirectory(zip) } catch (error) { throw error instanceof LearnFolderError ? error : new LearnFolderError(NOT_A_BACKUP, 422) }
      const top = checkZipEntries(entries)
      await verifyZipData(zip, entries)
      await mkdir(parent, { recursive: true })
      staging = join(parent, `.${name}.restore-${stamp(now())}-${randomUUID().slice(0, 8)}`)
      await mkdir(staging)
      try { await run('/usr/bin/ditto', ['-x', '-k', zip, staging]) } catch { throw new LearnFolderError('备份没有解压成功，可能已损坏。', 422) }
      const unpacked = await readdir(staging)
      if (unpacked.length !== 1 || unpacked[0] !== top) throw new LearnFolderError('备份里应只有一个学习记录文件夹。', 422)
      const folder = join(staging, top)
      if (!(await lstat(folder)).isDirectory()) throw new LearnFolderError(NOT_A_BACKUP, 422)
      const newest = await checkUnpacked(folder)
      if (!(await hasPolicyMarker(folder))) throw new LearnFolderError(NOT_A_BACKUP, 422)
      // 书库 rides inside the learn folder of the zip; it is lifted out so the learn folder goes back as it was.
      let books
      const carried = join(folder, LIBRARY_IN_BACKUP)
      const carriedInfo = await lstat(carried).catch(() => undefined)
      if (carriedInfo) {
        if (!carriedInfo.isDirectory()) throw new LearnFolderError(NOT_A_BACKUP, 422)
        const inside = join(carried, BOOKS_IN_BACKUP)
        if ((await lstat(inside).catch(() => undefined))?.isDirectory() && libraryDirectory && !(await libraryLinked(libraryDirectory))) {
          books = join(staging, `${name}.library-books`)
          await rename(inside, books)
        }
        await rm(carried, { recursive: true, force: true })
      }
      // OCR 校对 rides the same way; lifted out too (an older backup has none and leaves the corrections alone).
      let overrides
      const carriedOverrides = join(folder, OVERRIDES_IN_BACKUP)
      const overridesInfo = await lstat(carriedOverrides).catch(() => undefined)
      if (overridesInfo) {
        if (!overridesInfo.isDirectory()) throw new LearnFolderError(NOT_A_BACKUP, 422)
        // Reached through a link anywhere on the way (an older trial profile linking the real one): left alone.
        if (overridesDirectory && !(await refuseLinks(overridesDirectory).then(() => false, () => true))) {
          overrides = join(staging, `${name}.content-overrides`)
          await rename(carriedOverrides, overrides)
        } else await rm(carriedOverrides, { recursive: true, force: true })
      }
      const named = backupTimeFromName(fileName)
      const preview = {
        id: randomUUID(),
        fileName: fileName.slice(0, 200),
        backupAt: (named ?? new Date(newest || Date.now())).toISOString(),
        backupAtFrom: named ? 'name' : 'files',
        counts: await recordCounts(folder),
        current: await recordCounts(directory).catch(() => null),
      }
      if (books) {
        // Only when the backup carries books: then 书库 is replaced too, and the preview says how many.
        if (preview.counts) preview.counts.books = await countBooks(books)
        if (preview.current) preview.current.books = await countBooks(libraryDirectory)
        else preview.current = null
      }
      pending = { id: preview.id, staging, folder, books, overrides, preview }
      return preview
    } catch (error) {
      if (staging) await rm(staging, { recursive: true, force: true })
      if (error instanceof LearnFolderError) throw error
      throw new LearnFolderError('没有读出这份备份，请重试。', 500)
    } finally {
      if (upload) await rm(upload, { recursive: true, force: true })
      phase = 'idle'
    }
  }

  async function confirm(id) {
    begin('confirming')
    try {
      if (!pending || pending.id !== id) throw new LearnFolderError('这份备份已失效，请重新选择。', 409)
      const staged = pending
      // Background writes stop (or finish) before the folders move; if they will not, nothing is touched.
      let resume
      try { resume = await quiesce?.() } catch (error) {
        if (error instanceof LearnFolderError) throw error
        throw new LearnFolderError('后台还有任务在写入学习记录，恢复已取消，学习记录没有改动。请稍后再试。', 409)
      }
      try { return await swap(staged) } finally { resume?.() }
    } finally { phase = 'idle' }
  }

  /**
   * rename, or on another disk (EXDEV: 书库 elsewhere than the learn folder) copy and then remove the
   * source. A copy that fails is removed again and the move fails like a rename would. A source that
   * cannot be removed after the copy fails the move too (the copy is taken back), so nothing is left
   * in two places for the undo steps to trip over.
   */
  async function move(from, to) {
    try { await fs.rename(from, to) } catch (error) {
      if (error?.code !== 'EXDEV') throw error
      if (await lstat(to).catch(() => undefined)) throw error
      try { await (fs.cp ?? cp)(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true }) } catch (copyError) {
        await rm(to, { recursive: true, force: true }).catch(() => undefined)
        throw copyError
      }
      try { await (fs.rm ?? rm)(from, { recursive: true, force: true }) } catch (removeError) {
        await rm(to, { recursive: true, force: true }).catch(() => undefined)
        throw removeError
      }
    }
  }
  const aside = (target, word = 'restore') => {
    let previous = `${target}.before-${word}-${stamp(now())}`
    for (let copy = 2; existsSync(previous); copy++) previous = `${target}.before-${word}-${stamp(now())}-${copy}`
    return previous
  }

  /** Export the safety backup, then move the folders (each step undone if a later one fails). */
  async function swap(staged) {
    const hadRecords = existsSync(directory)
    let safety = null
    if (hadRecords) {
      try { safety = await exportBackup() } catch {
        await clear()
        throw new LearnFolderError('当前学习记录没有先导出到「下载」，恢复已取消，学习记录没有改动。', 500)
      }
    }
    // Folders placed so far ({ label, target, previous }) and originals that could not be put back.
    const placed = [], stranded = []
    const strandedMessage = () => `恢复失败，${stranded.map(({ label, previous }) => `${label}还在 ${basename(previous)}`).join('；')}，请在访达中把它们改回原名（去掉 .before-restore-… 部分）。`
    /** Move what is at `target` aside, put `from` there; on failure the original goes back (or is listed). */
    async function place(label, from, target) {
      let previous = null
      if (await lstat(target).catch(() => undefined)) {
        previous = aside(target)
        await move(target, previous)
      } else await mkdir(dirname(target), { recursive: true })
      try { await move(from, target) } catch (error) {
        if (previous) { try { await move(previous, target) } catch { stranded.push({ label, previous }) } }
        throw error
      }
      placed.push({ label, target, previous })
      return previous
    }
    /** Every folder placed goes back, newest first; one that fails does not stop the others. */
    async function undo() {
      for (const step of placed.splice(0).reverse()) {
        try {
          await rm(step.target, { recursive: true, force: true })
          if (step.previous) await move(step.previous, step.target)
        } catch { if (step.previous) stranded.push(step) }
      }
    }
    async function failed(message) {
      await undo()
      if (stranded.length) { pending = undefined; throw new LearnFolderError(strandedMessage(), 500) }
      await clear()
      throw new LearnFolderError(message, 500)
    }

    let previous = null
    if (hadRecords) {
      try { previous = aside(directory); await move(directory, previous) } catch {
        await clear()
        throw new LearnFolderError('没有挪开当前学习记录，恢复已取消，学习记录没有改动。', 500)
      }
    }
    try { await move(staged.folder, directory) } catch {
      if (previous) {
        try { await move(previous, directory) } catch {
          pending = undefined
          throw new LearnFolderError(`恢复失败，原学习记录还在 ${basename(previous)}，请在访达中把它改回 ${name}。`, 500)
        }
      }
      await clear()
      throw new LearnFolderError('备份没有放进去，已换回原来的学习记录。', 500)
    }
    placed.push({ label: '原学习记录', target: directory, previous })

    // OCR 校对: the current folder moves beside (overrides.before-restore-<time>), the backup's takes its place.
    let overridesPrevious
    if (staged.overrides) {
      try { overridesPrevious = await place('原 OCR 校对', staged.overrides, overridesDirectory) } catch { await failed('OCR 校对没有放进去，已换回原来的学习记录。') }
    }
    let library = null
    if (staged.books) {
      let previousBooks
      try { previousBooks = await place('原书库', staged.books, libraryDirectory) } catch { await failed('书库没有放进去，已换回原来的学习记录和书库。') }
      library = { restored: true, books: staged.preview.counts?.books ?? 0, previous: previousBooks && basename(previousBooks) }
    }
    await clear()
    const overrides = staged.overrides ? { restored: true, previous: overridesPrevious && basename(overridesPrevious) } : null
    return { restored: true, safetyBackup: safety ? { name: safety.name, path: safety.path } : null, previous: previous && basename(previous), counts: staged.preview.counts, library, overrides }
  }

  /**
   * 设置 › 从零开始: the learning records are exported to 下载, the folder is renamed beside itself
   * (learn.before-reset-<time>, never deleted) and an empty one takes its place. 书库 and OCR 校对 stay.
   * `phrases`: the sentence typed three times in 设置; checked here as well, so no other caller can reset by accident.
   * Without the export nothing is touched.
   */
  async function reset(phrases) {
    if (!Array.isArray(phrases) || phrases.length !== RESET_PHRASE_TIMES || !phrases.every(isResetPhrase)) {
      throw new LearnFolderError(`要抹掉学习记录，请输入三次「${RESET_PHRASE}」。学习记录没有改动。`, 400)
    }
    begin('confirming')
    try {
      let resume
      try { resume = await quiesce?.() } catch (error) {
        if (error instanceof LearnFolderError) throw error
        throw new LearnFolderError('后台还有任务在写入学习记录，没有抹掉，学习记录没有改动。请稍后再试。', 409)
      }
      try {
        if (!existsSync(directory)) { await mkdir(directory, { recursive: true }); return { reset: true, safetyBackup: null, previous: null } }
        let safety
        try { safety = await exportBackup() } catch {
          throw new LearnFolderError('当前学习记录没有先导出到「下载」，没有抹掉，学习记录没有改动。', 500)
        }
        const previous = aside(directory, 'reset')
        try { await move(directory, previous) } catch {
          throw new LearnFolderError('没有挪开当前学习记录，没有抹掉，学习记录没有改动。', 500)
        }
        try { await mkdir(directory, { recursive: true }) } catch {
          try { await move(previous, directory) } catch {
            throw new LearnFolderError(`没有建好新的学习记录，原学习记录还在 ${basename(previous)}，请在访达中把它改回 ${name}。`, 500)
          }
          throw new LearnFolderError('没有建好新的学习记录，已换回原来的学习记录。', 500)
        }
        return { reset: true, safetyBackup: { name: safety.name, path: safety.path }, previous: basename(previous) }
      } finally { resume?.() }
    } finally { phase = 'idle' }
  }

  async function cancel(id) {
    if (phase === 'confirming') throw new LearnFolderError('正在恢复学习记录，请稍候。', 409)
    if (pending && (id === undefined || pending.id === id)) await clear()
    return { cancelled: true }
  }

  return {
    prepare, confirm, cancel, reset,
    /** Preparing or replacing: no other restore and no export meanwhile. */
    busy: () => phase !== 'idle',
    /** Replacing the folder: nothing else may write to the learn folder meanwhile. */
    replacing: () => phase === 'confirming',
    /** Staging folders left by a server that stopped mid-way; called once at start-up. */
    async sweep() {
      let names
      try { names = await readdir(parent) } catch { return }
      await Promise.all(names.filter((entry) => entry.startsWith(`.${name}.restore-`)).map((entry) => rm(join(parent, entry), { recursive: true, force: true })))
    },
  }
}
