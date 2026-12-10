// Writing the learner's files without following links, and without two writers trampling one file.
//
// A trial profile once had its learn and books folders as links into the real profile, so every
// write went through to the real records. Every write path here refuses a link anywhere on the way
// (noSymlinks, as the exam and task stores already did): the write fails, nothing is changed.
// macOS's own /var and /tmp aliases are allowed (see textbooks/paths.mjs).
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { appendFile, lstat, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { noSymlinks } from './textbooks/paths.mjs'

/** Throws (`code: 'ESYMLINK'`) when any part of `path` that exists is a link. A missing tail is fine. */
export async function refuseLinks(path) {
  try { await noSymlinks(path, { missing: true }) } catch (error) {
    if (error?.code) throw error
    throw Object.assign(new Error('学习数据的文件夹里有符号链接，为了不写到别的档案里，这次没有保存。'), { code: 'ESYMLINK', statusCode: 500 })
  }
}

/** refuseLinks for synchronous writers (googleDrive.mjs). Same rule: macOS's /var and /tmp aliases only. */
export function refuseLinksSync(path) {
  let current = sep
  for (const part of resolve(path).split(sep).filter(Boolean)) {
    current = resolve(current, part)
    let info
    try { info = lstatSync(current) } catch (error) { if (error.code === 'ENOENT') return; throw error }
    if (!info.isSymbolicLink()) continue
    const alias = { '/var': '/private/var', '/tmp': '/private/tmp' }[current]
    if (alias && realpathSync(current) === alias) continue
    throw Object.assign(new Error('学习数据的文件夹里有符号链接，为了不写到别的档案里，这次没有保存。'), { code: 'ESYMLINK', statusCode: 500 })
  }
}

/** mkdir -p after checking that nothing on the way is a link. */
export async function ensureDirectory(directory, options = {}) {
  await refuseLinks(directory)
  await mkdir(directory, { recursive: true, ...options })
  await refuseLinks(directory)
}

/** A temporary name beside `path` that no other writer (another request, another process) can share. */
export const temporaryBeside = (path) => join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)

/**
 * Write the whole file under a unique temporary name, then rename it into place: a reader sees the
 * old file or the new one, never half of one. The rename replaces a link at `path` rather than
 * following it, and a link on the way is refused before anything is written.
 */
export async function writeFileAtomic(path, data, { mode } = {}) {
  await ensureDirectory(dirname(path))
  await refuseLinks(path)
  const partial = temporaryBeside(path)
  try {
    // The bytes reach the disk before the new name points at them (a power cut cannot leave an empty file
    // under the old name); then the folder entry itself is flushed, best effort.
    const handle = await open(partial, 'wx', mode)
    try { await handle.writeFile(data); await syncFile(handle) } finally { await handle.close() }
    await rename(partial, path)
  } catch (error) { await rm(partial, { force: true }).catch(() => undefined); throw error }
  await syncDirectory(dirname(path))
}

// File systems that cannot fsync a file at all (some FUSE or network volumes) say so with these codes:
// the write goes on there. A real failure to reach the disk (EIO, ENOSPC, EDQUOT…) is thrown.
const NO_FSYNC = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'])
export async function syncFile(handle) {
  try { await handle.sync() } catch (error) { if (!NO_FSYNC.has(error?.code)) throw error }
}

/** fsync a folder so a rename in it survives a power cut; some file systems refuse it, which is ignored. */
export async function syncDirectory(directory) {
  let handle
  try { handle = await open(directory, 'r'); await handle.sync() } catch { /* best effort */ } finally { await handle?.close().catch(() => undefined) }
}

/**
 * appendFileSafe for JSONL: when the file does not end with a line break (a write cut short), one is put
 * first, so the new line is not glued to the broken one and skipped with it.
 */
export async function appendLineSafe(path, data, options) {
  await ensureDirectory(dirname(path))
  await refuseLinks(path)
  let prefix = ''
  try {
    const handle = await open(path, 'r')
    try {
      const { size } = await handle.stat()
      if (size > 0) {
        const last = Buffer.alloc(1)
        await handle.read(last, 0, 1, size - 1)
        if (last[0] !== 0x0a) prefix = '\n'
      }
    } finally { await handle.close() }
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  await appendFile(path, prefix + data, options)
}

/** appendFile, refusing a link on the way (the file itself included). */
export async function appendFileSafe(path, data, options) {
  await ensureDirectory(dirname(path))
  await refuseLinks(path)
  await appendFile(path, data, options)
}

const queues = new Map()
/** Run `task` after every earlier task with the same key (one file: one writer at a time, in order). */
export function serialized(key, task) {
  const next = (queues.get(key) ?? Promise.resolve()).then(task)
  const settled = next.catch(() => undefined)
  queues.set(key, settled)
  void settled.then(() => { if (queues.get(key) === settled) queues.delete(key) })
  return next
}

export const MAX_DAMAGED_COPIES = 5
const DAMAGED = /\.damaged-[0-9a-f]{12}$/u

/**
 * The copies kept of damaged files in the learning-record folder (and the folders directly in it), read
 * from disk: still listed after a restart, and never those of a restore preview's temporary folder.
 */
export async function damagedFiles(directory) {
  const found = []
  const look = async (folder, prefix, depth) => {
    let entries
    try { entries = await readdir(folder, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.isFile() && DAMAGED.test(entry.name)) {
        const info = await lstat(join(folder, entry.name)).catch(() => undefined)
        found.push({ name: `${prefix}${entry.name}`, at: info ? info.mtime.toISOString() : null })
      } else if (entry.isDirectory() && depth > 0 && !entry.name.startsWith('.')) await look(join(folder, entry.name), `${prefix}${entry.name}/`, depth - 1)
    }
  }
  if (directory) await look(directory, '', 1)
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

const damagedError = (path, reason) => Object.assign(new Error(`学习数据文件 ${basename(path)} 读不懂，也没能另存副本（${reason}）。为了不覆盖它，这次没有保存；可以在访达里把它移走或修好后再试。`), { code: 'EDAMAGED', statusCode: 500 })

/**
 * Keep the bytes of a file that could not be read as what it should be, beside it as
 * `<name>.damaged-<hash of its bytes>`: written from the bytes read, under a temporary name, fsynced and
 * renamed into place. A copy already there is trusted only when its bytes match; a short one is replaced.
 * At most MAX_DAMAGED_COPIES per file. Throws (EDAMAGED) when no copy is kept: the caller must not write
 * over the file then.
 */
export async function keepDamagedCopy(path, raw) {
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12)
  const copy = join(dirname(path), `${basename(path)}.damaged-${hash}`)
  try { await refuseLinks(path); await refuseLinks(copy) } catch { throw damagedError(path, '路径里有符号链接') }
  try {
    const existing = await readFile(copy)
    if (existing.equals(raw)) return copy
  } catch (error) { if (error.code !== 'ENOENT') throw damagedError(path, '旧副本读不出') }
  let names
  try { names = await readdir(dirname(path)) } catch { throw damagedError(path, '文件夹读不出') }
  const others = names.filter((name) => name.startsWith(`${basename(path)}.damaged-`) && DAMAGED.test(name) && name !== basename(copy))
  if (others.length >= MAX_DAMAGED_COPIES) throw damagedError(path, `已经留着 ${others.length} 份副本`)
  const partial = temporaryBeside(copy)
  try {
    const handle = await open(partial, 'wx', 0o600)
    try { await handle.writeFile(raw); await syncFile(handle) } finally { await handle.close() }
    await rename(partial, copy)
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    throw damagedError(path, error?.code === 'ENOSPC' ? '磁盘已满' : '写不进去')
  }
  await syncDirectory(dirname(path))
  console.warn(`[parcours] 文件读不懂，原内容已另存为 ${copy}`)
  return copy
}

/** A read that found a damaged file while the learn folder is being zipped or swapped (503: try again after). */
export class FolderBusyError extends Error {
  constructor(message) { super(message); this.statusCode = 503 }
}
// index.mjs: true while an export or a restore holds the learn folder. Nothing may be written then, not
// even the copy of a damaged file a read came across: the read fails instead, and copies it next time.
let copiesHeld = () => false
export function holdDamagedCopies(predicate) { copiesHeld = predicate }

/**
 * Read a JSON file that should hold an object (and pass `valid`, when given). Missing: `fallback`.
 * Unreadable or not the expected shape: the damaged file is copied beside itself (keepDamagedCopy) and
 * `fallback` is returned, so one bad file cannot stop the service (during an export or a restore nothing is
 * copied: FolderBusyError instead). If no copy could be kept the read still
 * answers `fallback`, unless `forWrite` is set: a caller about to write the file over gets the error instead.
 * Other read errors (not ENOENT) are thrown. `onDamaged` hears about it (tests; nothing of the content is logged).
 */
export async function readJsonTolerant(path, fallback, { onDamaged, valid, forWrite = false } = {}) {
  let raw
  try { raw = await readFile(path) } catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
  try {
    const value = JSON.parse(raw.toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value) && (!valid || valid(value))) return value
  } catch { /* handled below */ }
  if (copiesHeld()) throw new FolderBusyError(`${basename(path)} 读不出来；正在导出备份或恢复学习记录，结束后再试。`)
  let copy
  try { copy = await keepDamagedCopy(path, raw) } catch (error) { if (forWrite) throw error }
  onDamaged?.({ path, copy })
  return fallback
}
