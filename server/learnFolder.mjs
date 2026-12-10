// 设置 · 学习记录: show the learning-record folder in Finder, and zip a copy of it (with 书库's books) into Downloads.
// Paths come only from what the server already knows (the learn store's folder, the last
// backup it wrote); nothing a page sends is ever opened or written to.
import { execFile } from 'node:child_process'
import { existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { BOOKS_IN_BACKUP, copyLibrary, copyTree, countBooks, hasEntries, LIBRARY_IN_BACKUP, OVERRIDES_IN_BACKUP } from './libraryBackup.mjs'

export class LearnFolderError extends Error {
  constructor(message, statusCode = 409) {
    super(message)
    this.statusCode = statusCode
  }
}

const execFileAsync = promisify(execFile)
const defaultRun = (command, args) => execFileAsync(command, args, { timeout: 5 * 60_000 })
const pad = (value) => String(value).padStart(2, '0')

/** « Parcours 学习记录 2026-11-25 1430.zip », in local time. */
export function backupName(date) {
  return `Parcours 学习记录 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}.zip`
}

export function createLearnFolder({
  directory,
  env = process.env,
  platform = process.platform,
  exportDirectory = env.PARCOURS_BACKUP_EXPORT_DIR || join(homedir(), 'Downloads'),
  run = defaultRun,
  now = () => new Date(),
  /** 书库's books folder: its books go into the backup too (libraryBackup.mjs). */
  libraryDirectory,
  /** content/overrides (OCR 校对, examples.mjs): copied into the backup too; never moved. */
  overridesDirectory,
  temporaryRoot = tmpdir(),
} = {}) {
  // « …/Downloads/ » and « …/learn/ » (a trailing slash, e.g. from PARCOURS_BACKUP_EXPORT_DIR) name the same folders.
  exportDirectory = resolve(exportDirectory)
  if (directory) directory = resolve(directory)
  let lastBackup
  let exporting

  const requireMac = (message) => { if (platform !== 'darwin') throw new LearnFolderError(message, 501) }

  async function reveal(target = 'records') {
    if (target !== 'records' && target !== 'backup') throw new LearnFolderError('要显示的位置无效。', 422)
    requireMac('只有在 macOS 上才能在访达中显示。')
    if (env.PARCOURS_MAC_APP !== '1') throw new LearnFolderError('只有在 Parcours App 里才能在访达中显示。', 409)
    const path = target === 'backup' ? lastBackup : directory
    if (!path || !existsSync(path)) throw new LearnFolderError(target === 'backup' ? '没有找到刚导出的备份。' : '学习记录文件夹还不存在。', 404)
    try { await run('/usr/bin/open', ['-R', path]) } catch { throw new LearnFolderError('访达没有打开。', 500) }
    return { path }
  }

  async function writeBackup() {
    requireMac('导出备份需要 macOS。')
    if (!directory || !existsSync(directory) || !statSync(directory).isDirectory()) throw new LearnFolderError('学习记录文件夹还不存在，没有可导出的内容。', 404)
    if (!existsSync(exportDirectory)) throw new LearnFolderError('没有找到「下载」文件夹。', 404)
    const name = backupName(now())
    let target = join(exportDirectory, name)
    for (let copy = 2; existsSync(target); copy++) target = join(exportDirectory, name.replace(/\.zip$/u, ` ${copy}.zip`))
    // ditto writes beside the final name; only a finished archive gets it. --norsrc keeps macOS
    // metadata (the ._ files of extended attributes) out of the zip: it holds the records only.
    const partial = join(exportDirectory, `.${name}.${process.pid}.partial`)
    // With imported books, a copy of the learn folder is zipped instead, with 书库 inside it at
    // .parcours-library/books (the zip keeps its one top folder, so older backups and this one read alike).
    let stage
    try {
      let source = directory
      const books = await countBooks(libraryDirectory) > 0, overrides = await hasEntries(overridesDirectory)
      if (books || overrides) {
        stage = await mkdtemp(join(temporaryRoot, 'parcours-backup-'))
        source = join(stage, basename(directory))
        await cp(directory, source, { recursive: true, verbatimSymlinks: true })
        await rm(join(source, LIBRARY_IN_BACKUP), { recursive: true, force: true })
        await rm(join(source, OVERRIDES_IN_BACKUP), { recursive: true, force: true })
        if (books) await copyLibrary(libraryDirectory, join(source, LIBRARY_IN_BACKUP, BOOKS_IN_BACKUP))
        if (overrides) await copyTree(overridesDirectory, join(source, OVERRIDES_IN_BACKUP))
      }
      await run('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', source, partial])
      if (!existsSync(partial) || statSync(partial).size === 0) throw new Error('empty archive')
      renameSync(partial, target)
    } catch {
      rmSync(partial, { force: true })
      throw new LearnFolderError('备份没有导出成功，「下载」里没有留下文件。', 500)
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true })
    }
    lastBackup = target
    return { path: target, name: basename(target), bytes: statSync(target).size }
  }

  return {
    reveal,
    /** One export at a time; a second click waits for the same file. */
    exportBackup() {
      exporting ??= writeBackup().finally(() => { exporting = undefined })
      return exporting
    },
  }
}
