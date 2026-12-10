// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Writable } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { importAcfle } from '../../scripts/content/acfle/import.mjs'
import { createAcfleRoutes, gradeAcfle } from './index.mjs'
import { digest, itemFingerprint } from '../../scripts/content/acfle/check-data.mjs'

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function put(root, path, data) {
  const full = join(root, path); await mkdir(join(full, '..'), { recursive: true }); await writeFile(full, typeof data === 'string' ? data : JSON.stringify(data))
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-acfle-test-')); roots.push(root)
  const from = join(root, 'source'), to = join(root, 'content'), grammarPath = join(root, 'grammar.json')
  await put(root, 'grammar.json', { book: 'invented-a1', units: { 0: { title: 'Début', grammar: ['les articles partitifs'], verbs: [] } } })
  await put(from, 'data/repas.json', { url: 'https://example.test/repas/', title: 'Les articles partitifs A1', h5p: [
    { id: 'b-1', library: 'H5P.Blanks 1.12', title: 'Les articles partitifs', content: { text: 'Complétez.', questions: ['Je mange *du* pain.'] } },
    { id: 'c-1', library: 'H5P.SingleChoiceSet 1.11', content: { choices: [{ question: 'Le banc est ___.', answers: ['bleu', 'bleue'] }] } },
  ] })
  await put(from, 'data/second.json', { url: 'https://example.test/second/', title: 'Autre activité', h5p: [{ library: 'H5P.Blanks 1.12', content: { questions: ['Je mange *du* pain.'] } }] })
  await put(from, 'html/second.html', '<nav><a href="/category/exercices/c1/">C1</a></nav><ol class="breadcrumbs"><a href="/category/exercices/a2/">A2</a></ol>')
  return { root, from, to, grammarPath }
}
async function request(handler, path, method = 'GET') {
  const chunks = [], response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers; response.headersSent = true }
  const handled = await handler({ url: path, method }, new URL(path, 'http://localhost'), response)
  const text = Buffer.concat(chunks).toString()
  return { handled, status: response.status, headers: response.headers, text, data: text ? JSON.parse(text) : null }
}
const reviewedMap = (result) => ({ schemaVersion: 1, status: 'approved', reviewedBy: 'Claude', reviewedAt: '2026-10-29T00:00:00Z', exercisesSha256: result.manifest.exercisesSha256, units: { 'invented-a1:0': ['acfle:repas:2'] } })
async function agreeFixture(result) {
  const items = JSON.parse(await readFile(join(result.directory, 'exercises.json'), 'utf8'))
  for (const item of items) item.blindCheck = { status: 'agree', itemFingerprint: itemFingerprint(item), model: 'fixture', at: '2026-11-04T00:00:00Z', batch: 'fixture' }
  const raw = JSON.stringify(items)
  result.manifest.exercisesSha256 = digest(raw)
  await put(result.directory, 'exercises.json', raw)
  await put(result.directory, 'manifest.json', result.manifest)
}

it('imports only to a private destination, reads back stats, preserves source and repeats identically', async () => {
  const f = await fixture(), source = await readFile(join(f.from, 'data/repas.json'), 'utf8')
  await put(f.to, 'textbooks/keep.txt', 'existing')
  const result = await importAcfle(f)
  expect(result.manifest.statistics).toMatchObject({ jsonFiles: 2, rawExercises: 3, exercises: 2, duplicates: 1, byLevel: { A1: 2 } })
  expect(result.manifest.choiceSamples[0].dataCheck).toBe('passed')
  const before = await readFile(join(result.directory, 'manifest.json'), 'utf8')
  expect(await readdir(result.directory)).not.toContain('unit-map.json')
  await put(result.directory, 'unit-map.json', reviewedMap(result))
  await importAcfle(f)
  expect(await readFile(join(result.directory, 'manifest.json'), 'utf8')).toBe(before)
  expect(JSON.parse(await readFile(join(result.directory, 'unit-map.json'), 'utf8'))).toEqual(reviewedMap(result))
  expect(await readFile(join(f.to, 'textbooks/keep.txt'), 'utf8')).toBe('existing')
  expect(await readFile(join(f.from, 'data/repas.json'), 'utf8')).toBe(source)
})

it('returns empty unit results until explicit review, then only approved IDs, with shuffled choices', async () => {
  const f = await fixture(), handler = createAcfleRoutes({ directory: f.to, random: () => 0 })
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
  const result = await importAcfle(f)
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
  await put(result.directory, 'unit-map.json', { ...reviewedMap(result), status: 'candidate' })
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
  await put(result.directory, 'unit-map.json', reviewedMap(result))
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
  await agreeFixture(result)
  await put(result.directory, 'unit-map.json', reviewedMap(result))
  const found = await request(handler, '/api/acfle/exercises?unit=invented-a1:0')
  expect(found.data).toHaveLength(1)
  expect(found.data[0].id).toBe('acfle:repas:2')
  expect(found.data[0].choices).toEqual(['bleue', 'bleu'])
  expect(gradeAcfle(found.data[0], found.data[0].correctChoiceIndex).correct).toBe(true)
  const alias = await request(handler, '/api/acfle/exercises/acfle%3Asecond%3A1')
  expect(alias.data.id).toBe('acfle:repas:1')
  expect((await request(handler, '/api/acfle/exercises/acfle:repas:1', 'HEAD')).text).toBe('')
})

it('invalidates stale approvals after changed input and fails closed on corrupt or unknown maps', async () => {
  const f = await fixture(), result = await importAcfle(f), handler = createAcfleRoutes({ directory: f.to })
  await put(result.directory, 'unit-map.json', { ...reviewedMap(result), exercisesSha256: 'old' })
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
  await put(result.directory, 'unit-map.json', { ...reviewedMap(result), units: { 'invented-a1:0': ['acfle:unknown:1'] } })
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).status).toBe(500)
  await put(result.directory, 'unit-map.json', '{broken')
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).status).toBe(500)
})

it('preserves but deactivates a real review when reimport changes the exercises', async () => {
  const f = await fixture(), result = await importAcfle(f), handler = createAcfleRoutes({ directory: f.to })
  await agreeFixture(result)
  await put(result.directory, 'unit-map.json', reviewedMap(result))
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toHaveLength(1)
  const source = JSON.parse(await readFile(join(f.from, 'data/repas.json'), 'utf8'))
  source.h5p[1].content.choices[0].question = 'Le vélo est ___.'
  await put(f.from, 'data/repas.json', source)
  const updated = await importAcfle(f)
  expect(updated.manifest.exercisesSha256).not.toBe(result.manifest.exercisesSha256)
  expect(JSON.parse(await readFile(join(result.directory, 'unit-map.json'), 'utf8'))).toEqual(reviewedMap(result))
  expect((await request(handler, '/api/acfle/exercises?unit=invented-a1:0')).data).toEqual([])
})

it('rejects traversal, invalid IDs/units, writes and unrelated routes', async () => {
  const f = await fixture(); await importAcfle(f)
  const handler = createAcfleRoutes({ directory: f.to })
  for (const path of ['/api/acfle/exercises/%2e%2e/secret', '/api/acfle/exercises/%252e%252e', '/api/acfle/exercises/%zz', '/api/acfle/exercises/a%5Cb', '/api/acfle/exercises//acfle:repas:1', '/api/acfle/exercises', '/api/acfle/exercises?unit=../x', '/api/acfle/exercises?unit=a:1&unit=b:2']) {
    expect((await request(handler, path)).status, path).toBe(400)
  }
  expect((await request(handler, '/api/acfle/exercises/acfle:missing:1')).status).toBe(404)
  expect((await request(handler, '/api/acfle/exercises?unit=a:1', 'POST')).status).toBe(405)
  expect((await request(handler, '/api/acflex')).handled).toBe(false)
})

it('refuses symlinked files and directories in both importer and runtime', async () => {
  const f = await fixture(), result = await importAcfle(f)
  await symlink(f.to, join(f.root, 'alias'))
  await expect(importAcfle({ ...f, to: join(f.root, 'alias') })).rejects.toThrow('符号链接')
  await rm(join(result.directory, 'exercises.json'))
  await symlink(join(f.from, 'data/repas.json'), join(result.directory, 'exercises.json'))
  expect((await request(createAcfleRoutes({ directory: f.to }), '/api/acfle/exercises/acfle:repas:1')).status).toBe(400)
  await expect(importAcfle(f)).rejects.toThrow('符号链接')
})

it('rejects protected destinations, source overlap and repository output without touching them', async () => {
  const f = await fixture()
  for (const to of [join(f.root, 'private-data/output'), join(f.root, 'Parcours-Trial/demo'), join(f.root, 'Library/Application Support/Parcours/content')]) {
    await expect(importAcfle({ ...f, to })).rejects.toThrow('只读')
  }
  await expect(importAcfle({ ...f, to: join(f.from, 'output') })).rejects.toThrow('相互包含')
  await expect(importAcfle({ ...f, to: join(process.cwd(), 'content/acfle-test') })).rejects.toThrow('仓库')
  await expect(importAcfle({ ...f, to: undefined })).rejects.toThrow('--to')
})

it('leaves the old output and human review intact after parse failures or unknown-file conflicts', async () => {
  const f = await fixture(), result = await importAcfle(f)
  const before = await readFile(join(result.directory, 'exercises.json'), 'utf8')
  await put(result.directory, 'unit-map.json', reviewedMap(result))
  await put(f.from, 'data/bad.json', '{bad')
  await expect(importAcfle(f)).rejects.toThrow()
  expect(await readFile(join(result.directory, 'exercises.json'), 'utf8')).toBe(before)
  await rm(join(f.from, 'data/bad.json'))
  await put(result.directory, 'notes.txt', 'reviewer notes')
  await expect(importAcfle(f)).rejects.toThrow('非导入器文件')
  expect(await readFile(join(result.directory, 'notes.txt'), 'utf8')).toBe('reviewer notes')
  expect(JSON.parse(await readFile(join(result.directory, 'unit-map.json'), 'utf8')).reviewedBy).toBe('Claude')
})
