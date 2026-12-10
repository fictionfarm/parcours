// @vitest-environment node
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import authored from './fixtures/mainline.json' with { type: 'json' }
import { readBookUnit, createBookExerciseRoutes } from './routes.mjs'
import { digest } from '../../scripts/content/books/storage.mjs'
import { createMainlineStore } from '../mainline.mjs'
import { bookItemId } from '../../src/learn/books.mjs'

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'book-routes-')); roots.push(root)
  const toc = { book: 'gp-intermediaire', review: 'approved', reviewedBy: 'Claude', chapters: [{ number: 1, title: 'Un cadeau inventé', startPage: 10, endPage: 10, units: ['latelier-a1:0'] }] }
  const raw = JSON.stringify(authored), tocRaw = JSON.stringify(toc)
  const dir = join(root, 'books/gp-intermediaire'); await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'bank.json'), raw); await writeFile(join(dir, 'toc.json'), tocRaw)
  await writeFile(join(root, 'books/manifest.json'), JSON.stringify({ schemaVersion: 1, books: [{ id: toc.book, bankSha256: digest(raw), tocSha256: digest(tocRaw) }] }))
  return { root, dir, tocRaw }
}
async function request(routes, path, method = 'GET') {
  const response = { writeHead(status, headers) { this.status = status; this.headers = headers }, end(body) { this.body = body ? JSON.parse(body.toString()) : null } }
  const handled = await routes({ url: path, method }, new URL(path, 'http://localhost'), response)
  return { handled, ...response }
}
it('returns only the mapped bank and resolves its original stable id; unimported units are empty', async () => {
  const { root } = await fixture(), routes = createBookExerciseRoutes({ directory: root })
  expect(await readBookUnit(root, 'latelier-a1:0')).toEqual(authored.map((item) => ({ ...item, level: 'A1' })))
  expect(await readBookUnit(root, 'latelier-a1:1')).toEqual([])
  expect(await request(routes, '/api/books/exercises?unit=latelier-a1:0')).toMatchObject({ status: 200, body: authored })
  expect(await request(routes, `/api/books/exercises/${encodeURIComponent(authored[0].id)}`)).toMatchObject({ status: 200, body: authored[0] })
  expect(await request(routes, '/api/books/exercises?unit=latelier-a1:0', 'HEAD')).toMatchObject({ status: 200, body: null })
  expect((await request(routes, '/api/acfle/exercises')).handled).toBe(false)
})
it('reads a B2-C1 question by ID while leaving every unit empty when its mapping is pending', async () => {
  const { root } = await fixture(), book = 'vp-b2c1', dir = join(root, 'books', book)
  await mkdir(dir)
  const item = { ...authored[0], id: 'book:vp-b2c1:p10:e1:1', bookLevel: 'B2-C1', sourceRef: { ...authored[0].sourceRef, id: book } }
  const toc = { book, review: 'approved', reviewedBy: 'Claude', chapters: [{ number: 1, title: 'Un chapitre inventé', startPage: 10, endPage: 10, units: [] }] }
  const raw = JSON.stringify([item]), tocRaw = JSON.stringify(toc)
  await writeFile(join(dir, 'bank.json'), raw); await writeFile(join(dir, 'toc.json'), tocRaw)
  await writeFile(join(root, 'books/manifest.json'), JSON.stringify({ schemaVersion: 1, books: [{ id: book, bankSha256: digest(raw), tocSha256: digest(tocRaw) }] }))
  const routes = createBookExerciseRoutes({ directory: root })
  expect(await request(routes, `/api/books/exercises/${encodeURIComponent(item.id)}`)).toMatchObject({ status: 200, body: item })
  expect(await readBookUnit(root, 'latelier-b2:1')).toEqual([])
  expect(await readBookUnit(root, 'latelier-a1:0')).toEqual([])
})
it('fails closed for TOC/hash drift and bank drift, including direct id lookup', async () => {
  const { root, dir, tocRaw } = await fixture(), routes = createBookExerciseRoutes({ directory: root })
  await writeFile(join(dir, 'toc.json'), tocRaw + '\n')
  expect(await readBookUnit(root, 'latelier-a1:0')).toEqual([])
  expect((await request(routes, `/api/books/exercises/${authored[0].id}`)).status).toBe(404)
  await writeFile(join(dir, 'toc.json'), tocRaw)
  await writeFile(join(dir, 'bank.json'), '[]')
  expect(await readBookUnit(root, 'latelier-a1:0')).toEqual([])
})
it('rejects writes, malformed/double-encoded paths and symlink files', async () => {
  const { root, dir } = await fixture(), routes = createBookExerciseRoutes({ directory: root })
  for (const path of ['/api/books/exercises?unit=../bad', '/api/books/exercises?unit=latelier-a1:0&unit=latelier-a1:1', '/api/books/exercises/%2e%2e/private', '/api/books/exercises/%252e%252e', '/api/books/exercises/%', '/api/books/exercises//bad', '/api/books/exercises/%5csecret']) expect((await request(routes, path)).status).toBe(400)
  expect((await request(routes, '/api/books/exercises?unit=latelier-a1:0', 'POST')).status).toBe(405)
  const outside = join(root, 'outside.json'); await writeFile(outside, JSON.stringify(authored)); await rm(join(dir, 'bank.json')); await symlink(outside, join(dir, 'bank.json'))
  expect((await request(routes, '/api/books/exercises?unit=latelier-a1:0')).status).toBe(400)
})
it('server-side planning loads the same adapter and preserves short IDs and book attribution', async () => {
  const { root } = await fixture(), folder = join(root, 'textbooks/latelier-a1'); await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'manifest.json'), JSON.stringify({ id: 'latelier-a1', sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Inventé' },
    units: [{ unit: '0', title: 'Inventé', startPage: 2, endPage: 3, sections: [] }], pages: [{ key: '2', page: 2 }], sections: [], media: [] }))
  const store = createMainlineStore({ directory: join(root, 'learn'), content: root, bank: [] })
  const plan = await store.position(), question = plan.current.exercises.at(-1)
  expect(question).toMatchObject({ id: bookItemId(authored[0].id), source: 'books', level: 'A1', bookLevel: 'A1', sourceRef: authored[0].sourceRef })
})
