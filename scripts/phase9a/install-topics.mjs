import { readFile, mkdir, writeFile, rename, copyFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { collectFamilies, repository } from './families.mjs'
import { validateTopics, validateTopicMap } from '../../src/learn/grammarTopics.mjs'
import { noSymlinks } from '../../server/textbooks/paths.mjs'

const sourceKey = (source) => `${source.source}:${source.bookId ?? ''}`
export function validateInstallation(bundle, inventory) {
  if (bundle?.schemaVersion !== 1 || !Array.isArray(bundle.maps)) throw new Error('安装包结构无效')
  validateTopics(bundle.topics)
  if (bundle.topics.fixtureOnly) throw new Error('夹具主题表不能正式安装')
  const sources = new Map(inventory.sources.map((s) => [sourceKey(s), s])), used = new Set()
  for (const map of bundle.maps) {
    const key = sourceKey(map), source = sources.get(key)
    if (!source || used.has(key)) throw new Error('未知或重复的映射来源')
    validateTopicMap(map, { ...source, topics: bundle.topics })
    used.add(key)
  }
  if (used.size !== sources.size) throw new Error('漏掉的映射来源')
  return { topics: bundle.topics.topics.length, families: inventory.families.length, maps: used.size }
}
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
function cleanMap(map) {
  return { schemaVersion: 1, reviewedBy: map.reviewedBy, reviewedAt: map.reviewedAt, source: map.source,
    ...(map.bookId ? { bookId: map.bookId } : {}),
    ...Object.fromEntries(['exercisesSha256', 'bankSha256', 'tocSha256'].filter((key) => map[key]).map((key) => [key, map[key]])),
    mappings: map.mappings.map(({ familyId, topic, reason }) => ({ familyId, topic, ...(topic === null ? { reason } : {}) })) }
}
async function atomicWrite(file, raw) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try { await writeFile(temporary, raw, { flag: 'wx', mode: 0o600 }); await rename(temporary, file) }
  finally { await rm(temporary, { force: true }) }
}
/** repoRoot is injectable for isolated tests; CLI always targets this checkout. */
export async function installTopics({ content, mapFile, dryRun = false, repoRoot = repository }) {
  const bundle = JSON.parse(await readFile(mapFile, 'utf8')), inventory = await collectFamilies(content)
  const counts = validateInstallation(bundle, inventory)
  const header = { schemaVersion: 1, reviewedBy: bundle.topics.reviewedBy, reviewedAt: bundle.topics.reviewedAt }
  const writes = [{ file: join(repoRoot, 'content/grammar/topics.json'), raw: json({ ...header,
    topics: bundle.topics.topics.map(({ key, level, labelZh, labelFr }) => ({ key, level, labelZh, labelFr })) }) },
  ...bundle.maps.map((map) => ({ file: map.source === 'grammar' ? join(repoRoot, 'content/grammar/topic-map.json')
    : map.source === 'acfle' ? join(content, 'acfle/topic-map.json') : join(content, 'books', map.bookId, 'topic-map.json'), raw: json(cleanMap(map)) }))]
  for (const { file } of writes) await noSymlinks(file, { missing: true })
  if (dryRun) return { ...counts, dryRun: true }
  const backup = join(content, 'topic-map-backups', randomUUID())
  await noSymlinks(backup, { missing: true }); await mkdir(backup, { recursive: true })
  // Back up every existing target before changing any target. Missing targets are recorded too.
  const previous = []
  for (let index = 0; index < writes.length; index++) {
    const { file } = writes[index]
    const raw = await readFile(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e })
    if (raw !== null) await copyFile(file, join(backup, `${index}.json`))
    previous.push({ file, raw })
  }
  await writeFile(join(backup, 'manifest.json'), json(previous.map(({ file, raw }, index) => ({ file, backup: raw === null ? null : `${index}.json` }))), { flag: 'wx', mode: 0o600 })
  const written = []
  try {
    for (const entry of writes) {
      await mkdir(dirname(entry.file), { recursive: true })
      await atomicWrite(entry.file, entry.raw); written.push(entry.file)
    }
  } catch (error) {
    for (const { file, raw } of previous.filter((entry) => written.includes(entry.file))) {
      if (raw === null) await rm(file, { force: true }); else await atomicWrite(file, raw)
    }
    throw error
  }
  return { ...counts, dryRun: false, backup }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { content: { type: 'string' }, map: { type: 'string' }, 'dry-run': { type: 'boolean' } } })
    if (!values.content || !values.map) throw new Error('需要 --content 和 --map')
    console.log(JSON.stringify(await installTopics({ content: values.content, mapFile: values.map, dryRun: values['dry-run'] })))
  } catch (e) { console.error(`安装失败：${e instanceof SyntaxError ? 'JSON 格式无效' : e.message}`); process.exitCode = 1 }
}
