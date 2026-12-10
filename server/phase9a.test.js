// @vitest-environment node
import { mkdtemp, readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import points from '../content/grammar/points.json' with { type: 'json' }
import { validateTopics, validateTopicMap } from '../src/learn/grammarTopics.mjs'
import { collectFamilies, exportFamilies, repository } from '../scripts/phase9a/families.mjs'
import { installTopics, validateInstallation } from '../scripts/phase9a/install-topics.mjs'
import { createRotationFixture, fixtureTopics, reviewed } from '../scripts/phase9a/fixture.mjs'
import { readAcfleUnit } from './acfle/index.mjs'
import { readBookUnit } from './books/routes.mjs'
import { createLearnStore } from './learn.mjs'
import { createMainlineStore } from './mainline.mjs'

vi.mock('../content/grammar/topics.json', async () => ({ default: (await import('../tests/fixtures/rotation-topics.json')).default }))
vi.mock('../content/grammar/topic-map.json', () => ({ default: { fixtureOnly: true } }))

const roots = []
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-phase9a-unit-')); roots.push(root)
  const content = join(root, 'content'), learn = join(root, 'learn'), repoRoot = join(root, 'checkout')
  await createRotationFixture(content, learn)
  const inventory = await collectFamilies(content)
  const bundle = { schemaVersion: 1, topics: fixtureTopics, maps: inventory.sources.map((source) => ({ ...reviewed,
    source: source.source, ...(source.bookId ? { bookId: source.bookId } : {}), ...source.hashes,
    mappings: source.familyIds.map((familyId) => ({ familyId, topic: 'present' })) })) }
  const mapFile = join(root, 'reviewed.json'); await writeFile(mapFile, JSON.stringify(bundle))
  return { root, content, learn, repoRoot, inventory, bundle, mapFile }
}

describe('reviewed topic contracts and private installation', () => {
  it('validates the complete reviewed repository files and rejects incomplete maps', async () => {
    const topics = JSON.parse(await readFile(new URL('../content/grammar/topics.json', import.meta.url), 'utf8'))
    const mapping = JSON.parse(await readFile(new URL('../content/grammar/topic-map.json', import.meta.url), 'utf8'))
    expect(validateTopics(topics).size).toBe(topics.topics.length)
    const options = { topics, source: 'grammar', familyIds: points.points.map((p) => p.key) }
    // Claude installed the reviewed tables on 2026-11-05: the shipped files are complete, not placeholders.
    expect(topics.fixtureOnly).toBeUndefined(); expect(mapping.fixtureOnly).toBeUndefined()
    expect(validateTopicMap(mapping, options).size).toBe(points.points.length)
    const partial = { ...reviewed, source: 'grammar', fixtureOnly: true, mappings: [{ familyId: points.points[0].key, topic: 'present' }] }
    expect(() => validateTopicMap(partial, { ...options, topics: fixtureTopics })).toThrow('夹具')
    expect(() => validateTopicMap({ ...partial, fixtureOnly: false }, { ...options, topics: fixtureTopics })).toThrow('漏掉')
    for (const invalid of [null, { ...topics, topics: [] }, { ...topics, reviewedBy: 'unreviewed' },
      { ...topics, topics: [...topics.topics, topics.topics[0]] }, { ...topics, topics: [{ ...topics.topics[0], key: 'Bad_key' }] }]) {
      expect(() => validateTopics(invalid)).toThrow()
    }
  })
  it.each(['grammar', 'acfle', 'books'])('rejects unknown/missing families, topics and null without reason for %s', async (source) => {
    const { bundle, inventory } = await setup()
    const index = bundle.maps.findIndex((m) => m.source === source)
    for (const mutate of [
      (map) => { map.mappings[0].familyId = 'unknown-family' },
      (map) => { map.mappings[0].topic = 'unknown-topic' },
      (map) => { map.mappings.pop() },
      (map) => { map.mappings[0].topic = null },
      (map) => { map.mappings.push(map.mappings[0]) },
    ]) {
      const bad = structuredClone(bundle); mutate(bad.maps[index])
      expect(() => validateInstallation(bad, inventory)).toThrow()
    }
    const valid = structuredClone(bundle)
    valid.maps[index].mappings[0] = { ...valid.maps[index].mappings[0], topic: null, reason: '综合练习夹具' }
    expect(validateInstallation(valid, inventory).maps).toBe(3)
  })
  it('rejects either source hash mismatch and a missing map before creating any output', async () => {
    const { content, mapFile, repoRoot, bundle } = await setup()
    for (const hash of ['exercisesSha256', 'bankSha256', 'tocSha256']) {
      const bad = structuredClone(bundle); bad.maps.find((m) => hash in m)[hash] = '0'.repeat(64)
      await writeFile(mapFile, JSON.stringify(bad))
      await expect(installTopics({ content, mapFile, repoRoot })).rejects.toThrow('哈希')
      await expect(readdir(repoRoot)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    bundle.maps.pop(); await writeFile(mapFile, JSON.stringify(bundle))
    await expect(installTopics({ content, mapFile, repoRoot })).rejects.toThrow('漏掉')
    await expect(readdir(join(content, 'topic-map-backups'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('dry-run writes nothing; installation backs up all targets then atomically persists validated maps', async () => {
    const options = await setup(), grammar = join(options.repoRoot, 'content/grammar')
    await mkdir(grammar, { recursive: true })
    await writeFile(join(grammar, 'topics.json'), 'old-topics\n'); await writeFile(join(grammar, 'topic-map.json'), 'old-map\n')
    const before = await readFile(join(options.content, 'acfle/topic-map.json'), 'utf8')
    expect(await installTopics({ ...options, dryRun: true })).toMatchObject({ dryRun: true, maps: 3 })
    expect(await readFile(join(grammar, 'topics.json'), 'utf8')).toBe('old-topics\n')
    await expect(readdir(join(options.content, 'topic-map-backups'))).rejects.toMatchObject({ code: 'ENOENT' })
    const result = await installTopics(options)
    expect(await readFile(join(result.backup, '0.json'), 'utf8')).toBe('old-topics\n')
    expect(await readFile(join(result.backup, '1.json'), 'utf8')).toBe('old-map\n')
    expect(await readFile(join(result.backup, '2.json'), 'utf8')).toBe(before)
    expect(JSON.parse(await readFile(join(grammar, 'topics.json'), 'utf8'))).toEqual(fixtureTopics)
    expect((await readdir(grammar)).some((name) => name.endsWith('.tmp'))).toBe(false)
    expect((await readAcfleUnit(options.content, 'latelier-a1:0')).every((q) => q.grammarTopic === 'present')).toBe(true)
    expect((await readBookUnit(options.content, 'latelier-a1:0'))[0].grammarTopic).toBe('present')
  })
  it('exports IDs, metadata, type counts and at most two authored examples only outside a repository', async () => {
    const { content, root } = await setup(), output = join(root, 'export')
    const counts = await exportFamilies(content, output)
    expect(counts.sources).toBe(3)
    const data = JSON.parse(await readFile(join(output, 'families.json'), 'utf8'))
    expect(data.families.find((f) => f.familyId === 'gp-intermediaire:1')).toMatchObject({ title: 'Chapitre inventé', units: ['latelier-a1:0'], counts: { form: 1 } })
    expect(data.families.find((f) => f.familyId === 'acfle:rotation-filler').samples).toHaveLength(2)
    expect(data.families.find((f) => f.familyId === 'acfle:rotation-choice')).toMatchObject({ title: 'Page inventée', levels: ['A1'], counts: { choice: 1 } })
    await expect(exportFamilies(content, join(repository, 'tmp/phase9a-private'))).rejects.toThrow('仓库外')
  })
  it.each(['acfle', 'books'])('disables an entire stale %s map, warns without content, and leaves exercises usable', async (source) => {
    const { content } = await setup(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const file = join(content, source === 'acfle' ? 'acfle/topic-map.json' : 'books/gp-intermediaire/topic-map.json')
    const map = JSON.parse(await readFile(file, 'utf8'))
    map[source === 'acfle' ? 'exercisesSha256' : 'tocSha256'] = 'stale'
    await writeFile(file, JSON.stringify(map))
    const items = await (source === 'acfle' ? readAcfleUnit : readBookUnit)(content, 'latelier-a1:0')
    await (source === 'acfle' ? readAcfleUnit : readBookUnit)(content, 'latelier-a1:0')
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((q) => q.grammarTopic === undefined)).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toMatch(/整份停用/u)
    expect(warn.mock.calls[0][0]).not.toContain('Nora')
  })
})

describe('rotation persistence contracts', () => {
  it('persists the optional field and reads old attempts without modification', async () => {
    const { learn } = await setup(), store = createLearnStore(learn)
    const payload = { itemId: 'yy', answer: 'habite', correct: true, ms: 1, kind: 'first', sessionId: 'fixture', rotation: { forItemId: 'xx', ignored: true } }
    await store.addAttempt(payload)
    const records = await createLearnStore(learn).records()
    expect(records.attempts[0].rotation).toBeUndefined()
    expect(records.attempts.at(-1).rotation).toEqual({ forItemId: 'xx' })
    for (const rotation of [null, [], {}, { forItemId: 'yy' }, { forItemId: '../xx' }, { forItemId: 2 }, { forItemId: 'x'.repeat(42) }]) {
      await expect(store.addAttempt({ ...payload, rotation })).rejects.toThrow('轮换原题编号')
    }
    expect((await store.records()).attempts).toHaveLength(2)
  })
  it('rejects malformed selection writes and reads frozen rotations from the real mainline store after midnight', async () => {
    const { content, learn } = await setup()
    let now = new Date('2026-11-05T12:00:00Z')
    const store = createMainlineStore({ directory: learn, content, now: () => now })
    const sourceRef = { kind: 'textbook', id: 'latelier-a1', unit: '0', label: '自编' }
    const candidates = { reviewIds: ['yy'], itemIds: [], rotations: { yy: { forItemId: 'xx', fromType: 'choice', toType: 'cloze', topic: 'present' } } }
    await expect(store.start({ sourceRef, candidates: { ...candidates, reviewIds: ['xx'] } })).rejects.toThrow('题型轮换记录')
    const saved = await store.start({ sourceRef, candidates })
    now = new Date('2026-11-06T12:00:00Z')
    const reopened = await createMainlineStore({ directory: learn, content, now: () => now }).start({ sourceRef, candidates: {} })
    expect(reopened.tasks[1].rotations).toEqual(candidates.rotations)
    expect(reopened.tasks[1].reviewIds).toEqual(['yy'])
    expect(reopened.sessionId).toBe(saved.sessionId)
  })
})
