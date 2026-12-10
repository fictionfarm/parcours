// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { createExamplesRoutes, createExamplesStore } from './examples.mjs'
import { exampleId } from '../src/learn/examples.mjs'
import { sourceKey } from '../src/learn/sourceRef.mjs'

const folders = []
afterEach(async () => { await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'parcours-phase1-test-')); folders.push(root)
  const options = { directory: join(root, 'learn'), content: join(root, 'content') }
  const store = createExamplesStore(options)
  return { ...options, store, route: createExamplesRoutes(store) }
}
function request(method, input) {
  const result = Readable.from(input === undefined ? [] : [JSON.stringify(input)])
  result.method = method
  return result
}
const url = (path) => new URL(path, 'http://localhost')
const ref = { kind: 'magazine', id: 'invented-article', label: 'Un article inventé', paragraph: 0 }
const text = 'Elle marche près du fleuve.'
const at = '2026-10-24T00:00:00.000Z'
async function collect() {
  const id = await exampleId(ref, text)
  return { type: 'collect', exampleId: id, itemId: id, sourceRef: ref, text, style: 'underline', anchor: text, at, sessionId: 'test' }
}
describe('examples and overrides local APIs', () => {
  it('appends events, reloads derived state across handles, and never rewrites the earlier bytes', async () => {
    const { route, directory, content } = await fixture()
    expect((await route(request('GET'), url('/api/learn/examples'))).payload).toEqual({ examples: [], daily: {} })
    const event = await collect()
    expect((await route(request('POST', event), url('/api/learn/examples'))).status).toBe(201)
    const first = await readFile(join(directory, 'examples.jsonl'), 'utf8')
    await route(request('POST', { ...event, type: 'favorite' }), url('/api/learn/examples'))
    const next = await readFile(join(directory, 'examples.jsonl'), 'utf8')
    expect(next.startsWith(first)).toBe(true)
    const state = await createExamplesStore({ directory, content }).state()
    expect(state.examples[0]).toMatchObject({ text, favorite: true, dueAt: '2026-10-25T00:00:00.000Z' })
    expect(JSON.parse(next.trim().split('\n')[1])).not.toHaveProperty('dueAt')
  })
  it('validates malformed requests before writing and recovers after errors', async () => {
    const { route, directory } = await fixture()
    for (const payload of [null, {}, { ...await collect(), sessionId: '' }, { ...await collect(), style: 'red' }]) {
      expect((await route(request('POST', payload), url('/api/learn/examples'))).status).toBe(400)
    }
    const invalid = Readable.from(['{']); invalid.method = 'POST'
    expect((await route(invalid, url('/api/learn/examples'))).status).toBe(400)
    await expect(readFile(join(directory, 'examples.jsonl'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await route(request('POST', await collect()), url('/api/learn/examples'))).status).toBe(201)
    expect((await route(request('DELETE'), url('/api/learn/examples'))).status).toBe(405)
    expect((await route(request('POST', null), url('/api/learn/examples/daily'))).status).toBe(400)
  })
  it('decodes UTF-8 across network chunks and rejects oversized bodies', async () => {
    const { route } = await fixture()
    const input = { ...await collect(), translationZh: '她在河边走。' }
    const bytes = Buffer.from(JSON.stringify(input))
    const start = bytes.indexOf(Buffer.from('她'))
    const req = Readable.from([bytes.subarray(0, start + 1), bytes.subarray(start + 1)])
    req.method = 'POST'
    expect((await route(req, url('/api/learn/examples'))).payload.translationZh).toBe(input.translationZh)
    const large = Readable.from(['x'.repeat(32_001)]); large.method = 'POST'
    expect((await route(large, url('/api/learn/examples'))).status).toBe(413)
  })
  it('serializes parallel writers and separates a damaged tail without deleting it', async () => {
    const { store, directory, content } = await fixture()
    const event = await collect()
    await store.add(event)
    await appendFile(join(directory, 'examples.jsonl'), '{"broken":')
    const other = createExamplesStore({ directory, content })
    await Promise.all(Array.from({ length: 8 }, (_, n) => (n % 2 ? store : other).add({ ...event, type: 'translate', translationZh: `译文 ${n}` })))
    const raw = await readFile(join(directory, 'examples.jsonl'), 'utf8')
    expect(raw).toContain('{"broken":\n')
    expect(raw.trim().split('\n')).toHaveLength(10)
    expect((await other.state()).examples[0].translationZh).toBe('译文 7')
  })
  it('locates overrides by source key and exact original fragment, retaining only the latest value on reads', async () => {
    const { route, content, directory } = await fixture()
    const input = { sourceRef: ref, original: 'La riviere coule.', text: 'La rivière coule.', accuracy: 'ocr' }
    expect((await route(request('POST', input), url('/api/content/overrides'))).payload).toMatchObject({ key: sourceKey(ref), accuracy: 'ocr-verified' })
    await route(request('POST', { ...input, text: 'La rivière avance.' }), url('/api/content/overrides'))
    await route(request('POST', { ...input, sourceRef: { ...ref, paragraph: 1 } }), url('/api/content/overrides'))
    const rows = (await route(request('GET'), url(`/api/content/overrides?key=${encodeURIComponent(sourceKey(ref))}`))).payload
    expect(rows).toHaveLength(1)
    expect(rows[0].text).toBe('La rivière avance.')
    expect(await createExamplesStore({ directory, content }).overrides(sourceKey(ref))).toEqual(rows)
    const raw = await readFile(join(content, 'overrides', 'overrides.jsonl'), 'utf8')
    expect(raw.trim().split('\n')).toHaveLength(3)
    expect((await route(request('POST', { ...input, accuracy: 'original' }), url('/api/content/overrides'))).status).toBe(400)
    expect((await route(request('POST', { ...input, sourceRef: { ...ref, id: '../escape' } }), url('/api/content/overrides'))).status).toBe(400)
    expect((await route(request('GET'), url('/api/content/overrides'))).status).toBe(400)
  })
  it('chooses one daily example under simultaneous requests and prefers favorites', async () => {
    const { store, directory } = await fixture()
    const event = await collect()
    await store.add(event); await store.add({ ...event, type: 'favorite' })
    const input = { date: '2026-10-24', at, sessionId: 'daily-test' }
    const states = await Promise.all([store.daily(input), store.daily(input), store.daily(input)])
    expect(states.every((s) => s.daily[input.date] === event.exampleId)).toBe(true)
    const raw = await readFile(join(directory, 'examples.jsonl'), 'utf8')
    expect(raw.trim().split('\n').map(JSON.parse).filter((e) => e.type === 'daily')).toHaveLength(1)
  })
  it('caches a 12–30 word literature fallback in learn; stores no private content and makes no AI call', async () => {
    const { route, store, directory } = await fixture()
    const text = 'Elle regarde la rivière et pense aux amis qui sont partis vers la grande ville.'
    const input = { date: '2026-10-24', at, sessionId: 'empty-library', fallback: { text, anchor: text, sourceRef: { kind: 'literature', id: 'invented', label: 'Récit de test', paragraph: 0 } } }
    const response = await route(request('POST', input), url('/api/learn/examples/daily'))
    const candidate = response.payload.examples[0]
    expect(candidate).toMatchObject({ collected: false, sourceRef: { kind: 'literature' } })
    expect(candidate.text.split(/\s+/u).length).toBeGreaterThanOrEqual(12)
    expect(candidate.text.split(/\s+/u).length).toBeLessThanOrEqual(30)
    await store.add({ type: 'translate', exampleId: candidate.exampleId, itemId: candidate.exampleId, sourceRef: candidate.sourceRef, text: candidate.text, translationZh: '已缓存的翻译', at, sessionId: 'translate' })
    expect((await store.daily(input)).examples[0].translationZh).toBe('已缓存的翻译')
    expect((await readFile(join(directory, 'examples.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(2)
    expect((await route(request('POST', { ...input, date: '2026-99-01' }), url('/api/learn/examples/daily'))).status).toBe(400)
  })
})
