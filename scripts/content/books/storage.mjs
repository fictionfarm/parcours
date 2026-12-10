import { createReadStream } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, rm, open, realpath } from 'node:fs/promises'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { noSymlinks, safePath } from '../../../server/textbooks/paths.mjs'

export { noSymlinks, safePath }
export const repository = fileURLToPath(new URL('../../../', import.meta.url))
export const digest = (data) => createHash('sha256').update(data).digest('hex')
export async function fileHash(path) {
  await noSymlinks(path)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
export async function readJson(path) { await noSymlinks(path); return JSON.parse(await readFile(path, 'utf8')) }
export async function optionalJson(path) {
  try { return await readJson(path) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}
export async function writeJson(path, data) {
  await noSymlinks(path, { missing: true }); await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  try { await writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' }); await rename(temporary, path) }
  finally { await rm(temporary, { force: true }) }
}
const contains = (parent, child) => child === parent || child.startsWith(parent + sep)
export async function outputRoot(to, inputs = []) {
  if (!to) throw new Error('必须显式指定 --to 内容库目录')
  const requested = resolve(to)
  await noSymlinks(requested, { missing: true })
  // Resolve the permitted macOS /tmp and /var aliases even before the destination
  // exists, otherwise an input's realpath and an output's lexical path can differ.
  let ancestor = requested, canonical
  while (!canonical) {
    try { canonical = await realpath(ancestor) }
    catch (error) { if (error.code !== 'ENOENT') throw error; ancestor = dirname(ancestor) }
  }
  const root = resolve(canonical, relative(ancestor, requested))
  if (root.split(sep).some((p) => p === 'private-data' || p.startsWith('Parcours-Trial')) || /\/Library\/Application Support\/Parcours(?:\/|$)/u.test(root)) throw new Error('private-data、试用档案和真实档案只读')
  const local = relative(resolve(repository), root)
  if (!local.startsWith('..' + sep) && local !== '..' && local.split(sep)[0] !== 'tmp') throw new Error('仓库内的私有产物只能写到 tmp/ 下')
  for (const input of inputs.filter(Boolean)) {
    await noSymlinks(input)
    const source = await realpath(input)
    if (contains(source, root) || contains(root, source)) throw new Error('输入与输出目录不能相互包含')
  }
  return root
}
export async function withBookLock(to, book, action) {
  const root = join(to, 'books')
  await noSymlinks(root, { missing: true }); await mkdir(root, { recursive: true })
  const path = join(root, `.${book}.lock`)
  const lock = await open(path, 'wx').catch((e) => { throw new Error(`不能取得导入锁（${e.code}）：${path}`) })
  try { await lock.writeFile(String(process.pid)); return await action() }
  finally { await lock.close(); await rm(path, { force: true }) }
}
