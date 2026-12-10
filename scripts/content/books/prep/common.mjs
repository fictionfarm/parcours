import { readdir } from 'node:fs/promises'
import { join, resolve, relative, sep } from 'node:path'
import { BOOKS } from '../catalog.mjs'
import { outputRoot, repository, fileHash, noSymlinks } from '../storage.mjs'
import { openPdf } from '../pdf.mjs'

export const PREP_BOOKS = {
  'abc-delf-b2': { ...BOOKS['abc-delf-b2'], directory: 'ABC DELF B2', questions: 'ABC DELF B2.pdf', answers: 'ABC DELF B2 答案.pdf' },
  'entrainez-delf-b2': { ...BOOKS['entrainez-delf-b2'], edition: '2006', directory: 'Le Nouvel Entraînez-vous DELF B2 (2006)', questions: 'Le Nouvel Entraînez-vous DELF B2.pdf', answers: 'Le Nouvel Entraînez-vous DELF B2 答案.pdf' },
}
export function bookInfo(book) { const info = PREP_BOOKS[book]; if (!info) throw new Error('需要有效的备考书 --book'); return info }
export async function privateOutput(to, inputs = []) {
  const root = await outputRoot(to, inputs), local = relative(resolve(repository), root)
  if (local === '' || (!local.startsWith(`..${sep}`) && local !== '..')) throw new Error('备考书私有产物必须放在仓库外的临时目录')
  return root
}
export async function walk(root, prefix = '') {
  await noSymlinks(root)
  const result = []
  for (const e of (await readdir(join(root, prefix), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isSymbolicLink()) throw new Error('材料目录不允许符号链接')
    const path = join(prefix, e.name)
    if (e.isDirectory()) result.push(...await walk(root, path))
    else if (e.isFile()) result.push(path)
  }
  return result
}
export function trackIdentity(book, file) {
  if (book === 'abc-delf-b2') {
    const match = /_P(\d+)_activite(\d+)\.mp3$/iu.exec(file)
    if (!match) return null
    const track = Number(match[1])
    return { track, part: /EP_TYPE/iu.test(file) ? 'sample' : track <= 25 ? 'part-1' : 'part-2', activities: [String(Number(match[2]))] }
  }
  const match = /Piste\s*(\d+)\.mp3$/iu.exec(file)
  return match ? { track: Number(match[1]), part: null, activities: [] } : null
}
export async function inventory(from, book) {
  const info = bookInfo(book), root = resolve(from, info.directory), documents = {}
  for (const role of ['questions', 'answers']) {
    const path = join(root, info[role]), pdf = await openPdf(path)
    try { documents[role] = { path, name: info[role], pages: pdf.count, sha256: await fileHash(path) } }
    finally { await pdf.close() }
  }
  const audio = [], skipped = []
  for (const file of await walk(root)) {
    if (/\.mp3$/iu.test(file)) audio.push({ file, path: join(root, file), sha256: await fileHash(join(root, file)), ...trackIdentity(book, file) })
    else if (/\.(?:wma|m4a)$/iu.test(file)) skipped.push(file)
  }
  return { schemaVersion: 1, book, root, documents, audio: audio.sort((a, b) => (a.track ?? Infinity) - (b.track ?? Infinity)), skipped }
}
export const activityKey = (section, part, activity) => `${section}:${part}:${activity}`
export const itemKey = (activity, number) => `${activity.key}:${number}`
export const unique = (values) => [...new Set(values)]
