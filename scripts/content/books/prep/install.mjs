import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, resolve, relative, sep, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeJson, noSymlinks, repository } from '../storage.mjs'
import { verifyManifest } from './bank.mjs'

const contains = (parent, child) => child === parent || child.startsWith(parent + sep)
async function canonical(path) {
  try { return await fs.realpath(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    return join(await canonical(dirname(path)), relative(dirname(path), path))
  }
}
function destination(path, source) {
  if (contains(resolve(repository), path) || path.split(sep).some((p) => ['private-data', 'learn'].includes(p))
    || contains(source, path) || contains(path, source)) throw new Error('请指定独立的内容库或备份目录，不能写仓库、原材料或学习记录')
}

/** Stage the whole batch, then move old prep directories intact before replacement. */
export async function installBank({ from, to, 'replace-prep': replace = false, backup }) {
  if (!from || !to) throw new Error('必须显式指定 --from 临时内容库和 --to 目标内容库根')
  if (replace && !backup) throw new Error('--replace-prep 必须指定新的 --backup 目录')
  if (backup && !replace) throw new Error('--backup 需与 --replace-prep 一起使用')
  for (const path of [from, to, backup].filter(Boolean)) await noSymlinks(resolve(path), { missing: true })
  const source = await canonical(resolve(from)), target = await canonical(resolve(to))
  const backupRoot = backup ? await canonical(resolve(backup)) : null
  destination(target, source)
  if (backupRoot) {
    destination(backupRoot, source)
    if (contains(target, backupRoot) || contains(backupRoot, target)) throw new Error('备份与目标内容库必须互不包含')
  }
  const ids = (await fs.readdir(join(source, 'exams'))).filter((id) => /^(?:abc|entrainez)-delf-b2-/u.test(id)).sort()
  if (!ids.length) throw new Error('临时内容库没有备考书目录')
  const verified = []
  for (const id of ids) {
    const manifest = await verifyManifest(join(source, 'exams', id))
    if (manifest.id !== id) throw new Error('备考书目录与清单编号不符')
    verified.push(manifest)
  }
  const exams = join(target, 'exams'), lock = join(exams, '.prep-install.lock')
  await noSymlinks(exams, { missing: true }); await fs.mkdir(exams, { recursive: true })
  await fs.mkdir(lock).catch((error) => { throw new Error(`无法取得备考书安装锁（${error.code}），检查是否有安装正在运行`) })
  const staging = join(exams, `.prep-${randomUUID()}`), moved = [], installed = []
  let journal
  try {
    const existing = new Set(await fs.readdir(exams)), replacing = ids.filter((id) => existing.has(id))
    if (replacing.length && !replace) throw new Error('目标已有同编号内容；请显式使用 --replace-prep 和 --backup')
    for (const id of replacing) {
      const old = await verifyManifest(join(exams, id))
      if (old.id !== id) throw new Error('已有目录与备考书编号不符')
    }
    // Every new asset is checked before any installed directory is moved.
    await fs.mkdir(staging)
    for (const manifest of verified) {
      const directory = join(staging, manifest.id)
      await fs.mkdir(directory)
      for (const file of manifest.files) {
        await fs.mkdir(dirname(join(directory, file.name)), { recursive: true })
        await fs.copyFile(join(source, 'exams', manifest.id, file.name), join(directory, file.name), constants.COPYFILE_FICLONE)
      }
      await writeJson(join(directory, 'manifest.json'), manifest)
      await verifyManifest(directory)
    }
    if (backupRoot) {
      await fs.mkdir(dirname(backupRoot), { recursive: true })
      await fs.mkdir(backupRoot) // A retry must use a new backup, never overwrite one.
      journal = { status: 'installing', source, target, planned: ids, replacing, moved, installed }
      await writeJson(join(backupRoot, 'install.json'), journal)
    }
    for (const id of replacing) {
      await fs.rename(join(exams, id), join(backupRoot, id)); moved.push(id)
      await writeJson(join(backupRoot, 'install.json'), journal)
    }
    for (const id of ids) {
      await fs.rename(join(staging, id), join(exams, id)); installed.push(id)
      await verifyManifest(join(exams, id))
      if (journal) await writeJson(join(backupRoot, 'install.json'), journal)
    }
    if (journal) { journal.status = 'installed'; await writeJson(join(backupRoot, 'install.json'), journal) }
    return { installed, replaced: moved, backup: backupRoot, content: target, status: 'installed' }
  } catch (error) {
    const restored = [], recoveryErrors = []
    for (const id of [...installed].reverse()) {
      try { await fs.rename(join(exams, id), join(staging, id)) }
      catch (failure) { recoveryErrors.push({ id, operation: 'remove-new', code: failure.code }) }
    }
    for (const id of [...moved].reverse()) {
      try { await fs.rename(join(backupRoot, id), join(exams, id)); restored.push(id) }
      catch (failure) { recoveryErrors.push({ id, operation: 'restore-backup', code: failure.code }) }
    }
    const status = recoveryErrors.length ? 'recovery-needed' : 'rolled-back'
    if (journal) {
      Object.assign(journal, { status, restored, recoveryErrors })
      await writeJson(join(backupRoot, 'install.json'), journal).catch(() => { /* The error below also carries recovery locations. */ })
    }
    throw new Error(`${error.message}；安装状态 ${status}；已恢复 ${restored.join('、') || '0'}；备份 ${backupRoot ?? '无'}；恢复错误 ${JSON.stringify(recoveryErrors)}`, { cause: error })
  } finally {
    // Cleanup failures must not mask the backup/recovery status above.
    await fs.rm(staging, { recursive: true, force: true }).catch((error) => console.error(`安装暂存清理失败（${error.code}）：${staging}`))
    await fs.rmdir(lock).catch((error) => console.error(`安装锁清理失败（${error.code}）：${lock}`))
  }
}
