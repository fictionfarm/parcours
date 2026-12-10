// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createLearnStore } from './learn.mjs'
import { createFrhelper, createWordLibraryRoutes, readLibraryBody } from './wordLibrary.mjs'
import { conservativeFrhelperEntry } from '../src/learn/words.mjs'
import { TENSES } from '../src/learn/conjugation.mjs'

const directories = []
const at = '2026-10-23T00:00:00.000Z'
const csv = '#,单词,星标,音标,释义\n1,portais,★,[pɔʁtɛ],动词变位提示：portais可能是动词porter的变位形式 v.t. 1. 搬运 2. 穿着\n2,lampe,,,n. f. 灯\n3,,,,\n'
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'parcours-words-test-'))
  directories.push(directory)
  return createLearnStore(directory)
}
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))) })
function request(method, payload, contentType = 'application/json') {
  const req = Readable.from(payload === undefined ? [] : [contentType === 'text/csv' ? payload : JSON.stringify(payload)])
  req.method = method; req.headers = { 'content-type': contentType }
  return req
}
const url = (path) => new URL(path, 'http://localhost')

describe('word routes and atomic local records', () => {
  it('adds, merges, reads, patches and deletes, persisting across store handles', async () => {
    const store = await fixture()
    const route = createWordLibraryRoutes(store)
    expect(await route(request('GET'), url('/api/learn/words'))).toEqual({ status: 200, payload: [] })
    const created = await route(request('POST', { lemma: ' PORTER ', meaningZh: '搬东西', forms: [{ form: 'portais', context: 'Je portais une lampe.', source: 'Récit', at }] }), url('/api/learn/words'))
    expect(created.status).toBe(201)
    const id = created.payload.id
    await route(request('POST', { lemma: 'porter', meaningZh: '不能覆盖', forms: [{ form: 'portons', at }] }), url('/api/learn/words'))
    let words = await createLearnStore(store.directory).words()
    expect(words).toHaveLength(1)
    expect(words[0]).toMatchObject({ id, lemma: 'porter', meaningZh: '搬东西' })
    expect(words[0].forms).toHaveLength(2)
    await route(request('PATCH', { meaningZh: '亲自编辑', starred: true }), url(`/api/learn/words/${id}`))
    words = await createLearnStore(store.directory).words()
    expect(words[0]).toMatchObject({ meaningZh: '亲自编辑', starred: true })
    expect(await store.records()).not.toHaveProperty('words')
    expect((await readdir(store.directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    await route(request('DELETE'), url(`/api/learn/words/${id}`))
    expect(await createLearnStore(store.directory).words()).toEqual([])
    await expect(route(request('DELETE'), url(`/api/learn/words/${id}`))).rejects.toMatchObject({ statusCode: 404 })
  })
  it('imports UTF-8 CSV text, reports counts, and preserves user edits on repeat import', async () => {
    const store = await fixture()
    const route = createWordLibraryRoutes(store, { organize: async (rows, { at }) => rows.map((row) => ({ ...conservativeFrhelperEntry(row, at), lemma: row.word === 'portais' ? 'porter' : row.word, meaningZh: row.word === 'portais' ? '携带' : '灯' })) })
    const first = await route(request('POST', csv, 'text/csv'), url('/api/learn/words/import-frhelper'))
    expect(first.payload).toMatchObject({ added: 2, merged: 0, skipped: 1, fallback: 0 })
    const word = (await store.words()).find((entry) => entry.lemma === 'porter')
    await store.patchWord(word.id, { meaningZh: '自己的说明', starred: false, ipa: 'custom', partOfSpeech: '动词', gender: 'm' })
    const second = await route(request('POST', { csv }), url('/api/learn/words/import-frhelper'))
    expect(second.payload).toMatchObject({ added: 0, merged: 2, skipped: 1, fallback: 0 })
    const reopened = (await createLearnStore(store.directory).words()).find((entry) => entry.id === word.id)
    expect(reopened).toMatchObject({ meaningZh: '自己的说明', starred: false, ipa: 'custom', partOfSpeech: '动词', gender: 'm' })
    expect(reopened.forms).toHaveLength(1)
  })
  it('serializes simultaneous adds without lost words; a failed request does not poison the queue', async () => {
    const store = await fixture()
    const other = createLearnStore(store.directory)
    await expect(store.addWord({ lemma: '' })).rejects.toThrow()
    await Promise.all(Array.from({ length: 15 }, (_, i) => (i % 2 ? store : other).addWord({ lemma: `mot-${i}` })))
    await Promise.all(Array.from({ length: 8 }, () => store.addWord({ lemma: 'DUPLICATE' })))
    expect(await store.words()).toHaveLength(16)
    const first = (await store.words())[0]
    await expect(store.patchWord(first.id, { lemma: 'duplicate' })).rejects.toMatchObject({ statusCode: 409 })
    expect(await store.words()).toHaveLength(16)
  })
  it('keeps damaged storage unchanged and rejects invalid input before writing', async () => {
    const store = await fixture()
    const path = join(store.directory, 'words.json')
    await writeFile(path, '{broken')
    await expect(store.addWord({ lemma: 'mot' })).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('{broken')
    await writeFile(path, '[]')
    await expect(store.addWord({ lemma: 'mot', frhelper: { definition: 'x'.repeat(4001) } })).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('[]')
    await expect(readLibraryBody(request('POST', { csv }), 10)).rejects.toMatchObject({ statusCode: 413 })
    await expect(createWordLibraryRoutes(store)(request('POST', null), url('/api/learn/words/import-frhelper'))).rejects.toMatchObject({ statusCode: 400 })
  })
  it('preserves all engine tenses in fluency records', async () => {
    const store = await fixture()
    for (const tense of TENSES) await store.addFluency({ kind: 'conjugation', verb: 'porter', tense, person: 'tu', answer: 'forme', correct: false, ms: 10, sessionId: 'test' })
    expect((await createLearnStore(store.directory).records()).fluency.map((record) => record.tense)).toEqual(TENSES)
  })
})

describe('French helper external routes', () => {
  it('checks the exact installed app path and opens only one encoded URL via execFile', async () => {
    const exists = vi.fn().mockResolvedValue(true)
    const execute = vi.fn().mockResolvedValue({ stdout: '' })
    const route = createWordLibraryRoutes(await fixture(), { frhelper: createFrhelper({ exists, execute }) })
    expect((await route(request('GET'), url('/api/external/frhelper/status'))).payload).toEqual({ available: true })
    const word = "d'abord / café; $(echo secret)"
    expect((await route(request('POST', { word }), url('/api/external/frhelper'))).payload).toEqual({ opened: true })
    expect(exists).toHaveBeenCalledWith('/Applications/Frhelper.app')
    expect(execute).toHaveBeenCalledExactlyOnceWith('open', [`eudic-fr://dict/${encodeURIComponent(word)}`])
  })
  it('does not launch for invalid input or missing app, and reports launch errors', async () => {
    const execute = vi.fn().mockResolvedValue({})
    const helper = createFrhelper({ exists: async () => false, execute })
    expect(await helper.status()).toEqual({ available: false })
    for (const payload of [null, {}, { word: '' }, { word: 'x'.repeat(101) }, { word: 'a\n' }]) await expect(helper.open(payload)).rejects.toMatchObject({ statusCode: 400 })
    await expect(helper.open({ word: 'mot' })).rejects.toMatchObject({ statusCode: 409 })
    expect(execute).not.toHaveBeenCalled()
    const broken = createFrhelper({ exists: async () => true, execute: vi.fn().mockRejectedValue(new Error('failure')) })
    await expect(broken.open({ word: 'mot' })).rejects.toMatchObject({ statusCode: 502 })
  })
})

describe('tense reference route', () => {
  it('serves all 18 approved entries from the default content path', async () => {
    const route = createWordLibraryRoutes(await fixture())
    const content = JSON.parse(await readFile(new URL('../content/reference/tenses.json', import.meta.url), 'utf8'))
    const result = await route(request('GET'), url('/api/reference/tenses'))
    expect(result.status).toBe(200)
    expect(result.payload).toEqual(content)
    expect(result.payload).toHaveLength(18)
    expect(new Set(result.payload.map((entry) => entry.key)).size).toBe(18)
    expect(result.payload.every((entry) => entry.engineTense === null || TENSES.includes(entry.engineTense))).toBe(true)
  })
  it('returns empty content when review is pending, and reads the exact content format when present', async () => {
    const store = await fixture()
    const tensesPath = join(store.directory, 'tenses.json')
    const route = createWordLibraryRoutes(store, { tensesPath })
    expect((await route(request('GET'), url('/api/reference/tenses'))).payload).toEqual([])
    const content = JSON.parse(await readFile(new URL('../tests/fixtures/step6a-tenses.json', import.meta.url), 'utf8'))
    await writeFile(tensesPath, JSON.stringify(content))
    expect((await route(request('GET'), url('/api/reference/tenses'))).payload).toEqual(content)
    expect(await route(request('GET'), url('/api/unknown'))).toBeNull()
  })
})

describe('streamed word import', () => {
  it('streams batch progress before the result and aborts on a closed response', async () => {
    const { EventEmitter } = await import('node:events')
    const learn = await fixture()
    const organize = vi.fn(async (rows, { at }) => rows.map((row) => ({ ...conservativeFrhelperEntry(row, at), meaningZh: '测试词' })))
    const route = createWordLibraryRoutes(learn, { organize })
    const response = Object.assign(new EventEmitter(), { writableEnded: false, destroyed: false,
      writeHead: vi.fn(), write: vi.fn(), end: vi.fn(function () { this.writableEnded = true }) })
    const req = request('POST', { csv })
    req.headers.accept = 'application/x-ndjson'
    expect(await route(req, url('/api/learn/words/import-frhelper'), response)).toEqual({ streamed: true })
    const events = response.write.mock.calls.map(([line]) => JSON.parse(line))
    expect(events.map((event) => event.type)).toEqual(['progress', 'progress', 'progress', 'result'])
    expect(events[2].progress).toMatchObject({ batch: 1, phase: 'saved', report: { added: 2 } })
    expect(response.end).toHaveBeenCalledOnce()
    expect(response.listenerCount('close')).toBe(0)

    const interruptedStore = await fixture()
    const interrupted = createWordLibraryRoutes(interruptedStore, { organize })
    const rows = '#,单词,星标,音标,释义\n' + Array.from({ length: 41 }, (_, index) => `${index},mot-${index},,,n. m. 测试词`).join('\n')
    const closed = Object.assign(new EventEmitter(), { writableEnded: false, destroyed: false, writeHead: vi.fn(), end: vi.fn(), write: vi.fn() })
    closed.write.mockImplementation((line) => {
      const event = JSON.parse(line)
      if (event.type === 'progress' && event.progress.phase === 'saved') { closed.destroyed = true; closed.emit('close') }
    })
    const interruptedRequest = request('POST', { csv: rows })
    interruptedRequest.headers.accept = 'application/x-ndjson'
    organize.mockClear()
    await interrupted(interruptedRequest, url('/api/learn/words/import-frhelper'), closed)
    expect(organize).toHaveBeenCalledOnce()
    expect(await interruptedStore.words()).toHaveLength(40)
    expect(closed.write.mock.calls.map(([line]) => JSON.parse(line).type)).not.toContain('result')
  })
})
