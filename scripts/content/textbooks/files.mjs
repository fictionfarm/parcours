import { mkdir, readdir, readFile, writeFile, copyFile, realpath } from 'node:fs/promises'
import { resolve, relative, sep, dirname, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { noSymlinks, relativePath, safePath } from '../../../server/textbooks/paths.mjs'

export { relativePath, noSymlinks, safePath } from '../../../server/textbooks/paths.mjs'

export const digest = (data) => createHash('sha256').update(data).digest('hex')
export async function jsonFile(path) { return JSON.parse(await readFile(path, 'utf8')) }
export async function writeJson(path, value) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(value, null, 2) + '\n') }

export async function assertSeparate(source, target) {
  const from = await realpath(source), to = resolve(target)
  await noSymlinks(to, { missing: true })
  if (from === to || to.startsWith(from + sep) || from.startsWith(to + sep)) throw new Error('输入与输出目录不能相互包含')
}

export async function listFiles(root, accept = () => true) {
  const result = []
  async function visit(directory) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.isSymbolicLink()) throw new Error(`输入中有符号链接：${entry.name}`)
      const path = resolve(directory, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile() && accept(path)) result.push(relative(root, path).split(sep).join('/'))
    }
  }
  await visit(root)
  return result
}

export async function copyLocal(root, href, destination) {
  const input = await safePath(root, href)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(input, destination)
}

export const MEDIA_TYPES = new Map([['.mp3', 'audio'], ['.m4a', 'audio'], ['.wav', 'audio'], ['.mp4', 'video'], ['.webm', 'video']])
export const mediaType = (path) => MEDIA_TYPES.get(extname(path).toLowerCase())
