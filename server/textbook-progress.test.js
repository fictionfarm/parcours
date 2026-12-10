// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, appendFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createTextbookProgressStore, createTextbookProgressRoutes } from './textbook-progress.mjs'

const folders = []
afterEach(async () => { for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true }) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'textbook-progress-')); folders.push(root)
  const options = { directory: join(root, 'learn'), content: join(root, 'content') }
  const folder = join(options.content, 'textbooks/latelier-b1')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'manifest.json'), JSON.stringify({ title: 'Livre inventé', pages: [2, 3, 4].map((page) => ({ page })), units: [{ unit: '1', startPage: 2, endPage: 3 }, { unit: '2', startPage: 4, endPage: 4 }] }))
  const store = createTextbookProgressStore(options)
  return { options, store, routes: createTextbookProgressRoutes(store), path: join(options.directory, 'textbook.jsonl') }
}
const event = (page = 2, minutes = 0) => ({ at: new Date(Date.UTC(2026, 9, 24, 12, minutes)).toISOString(), type: 'page-view', sessionId: 'test-session', sourceRef: { kind: 'textbook', id: 'latelier-b1', label: 'wrong label', page, unit: '99' } })
const request = (method, input) => Object.assign(Readable.from(input === undefined ? [] : [JSON.stringify(input)]), { method })
const url = (part) => new URL(`/api/learn/textbook/${part}`, 'http://localhost')
it('deduplicates across sessions and concurrent handles, then derives per-unit unique pages after reopening', async () => {
  const { store, options, path } = await fixture(), other = createTextbookProgressStore(options)
  await Promise.all([store.add(event()), other.add({ ...event(), sessionId: 'other-session' })])
  const first = await readFile(path, 'utf8')
  expect(first.trim().split('\n')).toHaveLength(1)
  expect(JSON.parse(first).sourceRef).toEqual({ kind: 'textbook', id: 'latelier-b1', label: 'Livre inventé', page: 2, unit: '1' })
  expect(await store.add(event(2, 9))).toEqual({ saved: false })
  await store.add(event(3, 1)); await store.add(event(4, 2)); await store.add(event(2, 10))
  expect((await readFile(path, 'utf8')).startsWith(first)).toBe(true)
  expect((await createTextbookProgressStore(options).progress())['latelier-b1']).toMatchObject({ lastPage: 2, pages: [2, 3, 4], units: { '1': { viewed: 2, pages: [2, 3], lastPage: 2 }, '2': { viewed: 1, pages: [4] } } })
  expect(await readFile(path, 'utf8')).not.toMatch(/viewed|lastPage/u)
})
it('preserves a broken tail while appending later events', async () => {
  const { store, path } = await fixture()
  await store.add(event()); await appendFile(path, '{broken')
  await store.add(event(3))
  expect(await readFile(path, 'utf8')).toContain('{broken\n')
  expect((await store.progress())['latelier-b1'].units['1'].viewed).toBe(2)
})
it('rejects invalid pages, methods and oversized/malformed bodies without writing', async () => {
  const { routes, path } = await fixture()
  for (const input of [null, {}, { ...event(), sessionId: '' }, { ...event(), at: 'bad' }, event(888), { ...event(), sourceRef: { ...event().sourceRef, id: '../x' } }]) expect((await routes(request('POST', input), url('events'))).status).toBe(400)
  expect((await routes(request('POST', 'x'.repeat(8001)), url('events'))).status).toBe(413)
  expect((await routes(Object.assign(Readable.from(['{']), { method: 'POST' }), url('events'))).status).toBe(400)
  expect((await routes(request('DELETE'), url('events'))).status).toBe(405)
  expect((await routes(request('GET'), url('progress'))).payload).toEqual({})
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await routes(request('POST', event()), url('events'))).status).toBe(201)
})
