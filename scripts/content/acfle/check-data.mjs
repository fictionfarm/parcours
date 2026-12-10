import { lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { digest, readJson, optionalJson, noSymlinks, writeJson } from '../books/storage.mjs'
import { gradeAcfle } from '../../../server/acfle/grade.mjs'

export { digest, readJson, optionalJson, writeJson }
export const json = (data) => JSON.stringify(data, null, 2) + '\n'
const contains = (parent, child) => child === parent || child.startsWith(parent + sep)

/** All content-bearing outputs stay outside checkouts and protected profiles. */
export async function privateOutput(to, inputs = []) {
  if (!to) throw new Error('必须显式指定 --to 临时目录')
  const requested = resolve(to)
  await noSymlinks(requested, { missing: true })
  let ancestor = requested, canonical
  while (!canonical) {
    try { canonical = await realpath(ancestor) }
    catch (error) { if (error.code !== 'ENOENT') throw error; ancestor = dirname(ancestor) }
  }
  const output = resolve(canonical, relative(ancestor, requested))
  if (output.split(sep).some((p) => p.toLowerCase() === 'private-data' || p.toLowerCase().startsWith('parcours-trial'))
    || /\/Library\/Application Support\/Parcours(?:\/|$)/iu.test(output)) throw new Error('private-data、试用档案和真实档案只读')
  for (let dir = ancestor; ; dir = dirname(dir)) {
    try { await lstat(join(dir, '.git')); throw new Error('ac-fle 私有产物不能写进 Git 仓库') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    if (dirname(dir) === dir) break
  }
  for (const input of inputs.filter(Boolean)) {
    await noSymlinks(input)
    const source = await realpath(input)
    if (contains(source, output) || contains(output, source)) throw new Error('输入与输出目录不能相互包含')
  }
  return output
}

/** Source answers remain available after a reviewed correction. Metadata changes
 * and runtime option shuffles do not invalidate an otherwise identical question. */
export function itemFingerprint(item) {
  return digest(JSON.stringify([item.id, item.kind, item.prompt, item.instruction ?? '', item.blanks,
    [...(item.choices ?? [])].sort(), item.sourceAnswers ?? item.answers]))
}
export const corpusFingerprint = (items) => digest(JSON.stringify(items.map((item) => [item.id, itemFingerprint(item)]).sort(([a], [b]) => a.localeCompare(b, 'en'))))

export function validateItems(items) {
  const ids = new Set()
  if (!Array.isArray(items)) throw new Error('ac-fle 题库必须是数组')
  for (const item of items) {
    if (!/^acfle:[a-z0-9][a-z0-9_-]*:[1-9]\d*$/u.test(item?.id) || ids.has(item.id)
      || typeof item.prompt !== 'string' || !item.prompt.trim() || !item.sourceRef?.id) throw new Error('ac-fle 题目或重复 ID 无效')
    gradeAcfle(item, item.kind === 'choice' ? '' : [])
    if (item.kind === 'choice' && (item.answers[0].length !== 1 || !item.choices.includes(item.answers[0][0]))) throw new Error('单选答案必须是一个已有选项')
    if (item.sourceAnswers) gradeAcfle({ ...item, answers: item.sourceAnswers }, item.kind === 'choice' ? '' : [])
    ids.add(item.id)
  }
  return items
}

export async function readCorpus(from) {
  if (!from) throw new Error('必须指定 --from acfle 目录')
  await noSymlinks(from)
  const directory = await realpath(from)
  await noSymlinks(join(directory, 'exercises.json'))
  const raw = await readFile(join(directory, 'exercises.json'), 'utf8')
  const items = validateItems(JSON.parse(raw)), manifest = await readJson(join(directory, 'manifest.json'))
  if (manifest.exercisesSha256 !== digest(raw)) throw new Error('ac-fle exercises.json 与 manifest 哈希不符')
  const map = await optionalJson(join(directory, 'unit-map.json')), candidates = await optionalJson(join(directory, 'unit-candidates.json'))
  const decisions = await optionalJson(join(directory, 'decisions.json'))
  return { directory, raw, items, manifest, map, candidates, decisions, fingerprint: corpusFingerprint(items) }
}

export function rebindMap(map, before, after, raw) {
  if (!map || map.exercisesSha256 !== digest(before.raw)) return map
  const old = new Map(before.items.map((item) => [item.id, itemFingerprint(item)]))
  const current = new Map(after.map((item) => [item.id, itemFingerprint(item)]))
  const unchanged = Object.values(map.units ?? {}).flat().every((id) => old.has(id) && old.get(id) === current.get(id))
  return unchanged ? { ...map, exercisesSha256: digest(raw) } : map
}

export async function writeNewDirectory(output, files) {
  await mkdir(dirname(output), { recursive: true })
  const stage = `${output}.stage-${randomUUID()}`
  await mkdir(stage)
  try {
    for (const [name, value] of Object.entries(files)) await writeFile(join(stage, name), typeof value === 'string' ? value : json(value), { flag: 'wx' })
    // mkdir reserves the destination and rejects existing output, even if empty.
    await mkdir(output)
    try { await rename(stage, output) }
    catch (error) { await rm(output, { recursive: true }); throw error }
  } finally { await rm(stage, { recursive: true, force: true }) }
}

/** Interrupted process locks require an explicit PID check before removal.
 * The persisted in-flight record prevents a second paid request on resume. */
export async function withBlindLock(output, action) {
  await mkdir(output, { recursive: true })
  const path = join(output, '.blind.lock'), lock = await open(path, 'wx')
  try { await lock.writeFile(String(process.pid)); return await action() }
  finally { await lock.close(); await rm(path, { force: true }) }
}
