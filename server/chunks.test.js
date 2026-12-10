// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import fixture from '../tests/fixtures/chunks.json' with { type: 'json' }
import { readChunks } from './chunks.mjs'
import { validateTextbookChunks } from '../src/learn/chunks.mjs'
import { createLearnStore, validateFluency } from './learn.mjs'
import { createMainlineStore } from './mainline.mjs'
import { fixtureBook, emptyRecords } from '../src/learn/mainlineFixture'
import { makeSession, taskDone, validMainlineEvent } from '../src/learn/coreSession.mjs'
import { unitProgress } from '../src/learn/mainline.mjs'

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function folder() { const root = await mkdtemp(join(tmpdir(), 'phase9b-authored-')); roots.push(root); return root }
const options = { bookId: 'latelier-a1', level: 'A1', units: [{ unit: '0', startPage: 2, endPage: 3 }] }
const sample = { kind: 'chunk', chunkId: 'textbook:latelier-a1:smile', source: { kind: 'textbook', bookId: 'latelier-a1', unit: '0', page: 2 },
  answer: 'Avec le sourire', right: true, inTime: true, ms: 2000, limitMs: 6250, retry: false, sessionId: 'authored' }

describe('private chunk sidecar, using authored files only', () => {
  it('reads a valid file with a stable book namespace, treats a missing file as normal, and never logs content', async () => {
    const root = await folder(), warn = vi.fn()
    expect(await readChunks(root, options, warn)).toEqual([])
    expect(warn).not.toHaveBeenCalled()
    await writeFile(join(root, 'chunks.json'), JSON.stringify(fixture))
    const chunks = await readChunks(root, options, warn)
    expect(chunks).toHaveLength(6)
    expect(chunks[0]).toMatchObject({ id: sample.chunkId, level: 'A1', source: sample.source })
    const broken = structuredClone(fixture); broken.units['0'][1].zh = ''
    await writeFile(join(root, 'chunks.json'), JSON.stringify(broken))
    expect(await readChunks(root, options, warn)).toEqual([])
    expect(await readChunks(root, options, warn)).toEqual([])
    expect(warn).toHaveBeenCalledExactlyOnceWith('语块回想：latelier-a1 的 chunks.json 无效，整份停用。')
  })
  it.each([
    (f) => { f.version = 2 }, (f) => { f.bookId = 'other' }, (f) => { f.units['99'] = f.units['0'] },
    (f) => { f.units['0'][1].id = f.units['0'][0].id }, (f) => { f.units['0'][0].page = 99 },
    (f) => { f.units['0'][0].exampleFr = 1 }, (f) => { f.units['0'][0].fr = '' },
    (f) => { f.units = [] }, (f) => { f.units['0'][0].id = '../escape' },
  ])('rejects the whole malformed file', (mutate) => {
    const value = structuredClone(fixture); mutate(value)
    expect(() => validateTextbookChunks(value, options)).toThrow()
  })
  it('rejects symlink sidecars and keeps invalid chunks from breaking the mainline catalogue', async () => {
    const root = await folder(), content = join(root, 'content'), bookRoot = join(content, 'textbooks', 'latelier-a1')
    await mkdir(bookRoot, { recursive: true })
    await writeFile(join(bookRoot, 'manifest.json'), JSON.stringify(fixtureBook('latelier-a1', ['0'])))
    const outside = join(root, 'authored.json'); await writeFile(outside, JSON.stringify(fixture))
    await symlink(outside, join(bookRoot, 'chunks.json'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const books = await createMainlineStore({ directory: join(root, 'learn'), content, bank: [] }).catalogue()
      expect(books).toHaveLength(1); expect(books[0].chunks).toEqual([])
      expect(warn).toHaveBeenCalledOnce()
    } finally { warn.mockRestore() }
  })
})

describe('chunk storage and mainline completion', () => {
  it('enforces the shared five-new-per-day cap under concurrent writes, keeps reviews usable and deduplicates first-answer save retries', async () => {
    const root = await folder(), learn = createLearnStore(root)
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => learn.addFluency({ ...sample, chunkId: `authored-${i}` })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    await createLearnStore(root).addFluency({ ...sample, chunkId: 'authored-0' })
    expect((await learn.records()).fluency).toHaveLength(5)
    await learn.addFluency({ ...sample, chunkId: 'authored-0', sessionId: 'review' })
    await learn.addFluency({ ...sample, chunkId: 'authored-0', retry: true })
    expect((await createLearnStore(root).records()).fluency).toHaveLength(7)
  })
  it.each([{ right: 1 }, { inTime: 'true' }, { retry: 0 }, { ms: -1 }, { ms: 1.5 }, { ms: Infinity }, { limitMs: 0 }, { inTime: false }, { answer: '' }, { chunkId: '../bad' }, { source: { kind: 'textbook', bookId: '../bad', unit: '0' } }, { source: { kind: 'connecteur', group: '' } }])('rejects malformed fields %j', (change) => {
    expect(() => validateFluency({ ...sample, ...change })).toThrow()
  })
  it('reopens old archives unchanged, writes chunks into fluency only, and strips extra payload fields', async () => {
    const root = await folder(), learn = createLearnStore(root)
    await learn.addFluency({ kind: 'conjugation', verb: 'être', tense: 'présent', person: 'je', answer: 'je suis', correct: true, ms: 100, sessionId: 'old' })
    const before = await readFile(join(root, 'fluency.jsonl'), 'utf8')
    expect((await createLearnStore(root).records()).fluency).toHaveLength(1)
    await learn.addFluency({ ...sample, secret: 'ignored', source: { ...sample.source, extra: 'ignored' } })
    const reopened = await createLearnStore(root).records()
    expect(reopened.fluency[1]).toEqual({ ...sample, at: expect.any(String) })
    expect(reopened.attempts).toEqual([])
    expect((await readFile(join(root, 'fluency.jsonl'), 'utf8')).startsWith(before)).toBe(true)
  })
  it('freezes IDs only, requires both parts and successful retyping, and leaves retell and legacy rounds unchanged', () => {
    const book = fixtureBook('latelier-a1', ['0']), records = emptyRecords(), current = unitProgress(book, book.units[0], [book], records, [])
    const session = makeSession({ current, records, today: '2026-11-05', at: '2026-11-05T12:00:00Z', candidates: { chunkIds: [sample.chunkId] } })
    const task = session.tasks[3], at = '2026-11-05T12:00:00Z'
    expect(task.chunkIds).toEqual([sample.chunkId]); expect(JSON.stringify(task)).not.toContain(sample.answer)
    records.mainline = [session]
    records.fluency = [{ kind: 'round-complete', count: 10, at, sessionId: 'main', activityId: task.activityId, sourceRef: task.sourceRef }]
    expect(taskDone(task, records)).toBe(false)
    expect(unitProgress(book, book.units[0], [book], records, []).steps.find((s) => s.id === 'fluency').status).toBe('active')
    records.fluency.push({ ...sample, at, inTime: false, ms: 9000, activityId: task.activityId, sourceRef: task.sourceRef })
    expect(taskDone(task, records)).toBe(false)
    records.fluency.push({ ...sample, at, retry: true, right: false, activityId: task.activityId, sourceRef: task.sourceRef })
    expect(taskDone(task, records)).toBe(false)
    records.fluency.push({ ...sample, at, retry: true, activityId: task.activityId, sourceRef: task.sourceRef })
    expect(taskDone(task, records)).toBe(true)
    expect(unitProgress(book, book.units[0], [book], records, []).steps.find((s) => s.id === 'fluency').status).toBe('complete')
    expect(taskDone({ ...task, chunkIds: undefined }, { fluency: records.fluency.slice(0, 1) })).toBe(true)
    expect(taskDone({ ...task, kind: 'retell', chunkIds: undefined }, { fluency: [{ kind: 'retell', activityId: task.activityId, rounds: [240, 180, 120] }] })).toBe(true)
    expect(validMainlineEvent(session)).toBe(true)
    expect(validMainlineEvent({ ...session, tasks: session.tasks.map((t) => t === task ? { ...t, chunkIds: ['bad/id'] } : t) })).toBe(false)
  })
  it('loads the authored private catalogue, rejects unknown IDs and persists an eligible selection without content', async () => {
    const root = await folder(), content = join(root, 'content'), bookRoot = join(content, 'textbooks/latelier-a1'), book = fixtureBook('latelier-a1', ['0'])
    await mkdir(bookRoot, { recursive: true })
    await writeFile(join(bookRoot, 'manifest.json'), JSON.stringify(book))
    await writeFile(join(bookRoot, 'chunks.json'), JSON.stringify(fixture))
    const mainline = createMainlineStore({ directory: join(root, 'learn'), content, bank: [], now: () => new Date('2026-11-05T12:00:00Z') })
    expect((await mainline.catalogue())[0].chunks).toHaveLength(6)
    const input = { sourceRef: { ...book.sourceRef, unit: '0' }, candidates: { chunkIds: ['missing'] } }
    await expect(mainline.start(input)).rejects.toThrow('语块清单无效')
    const selected = await mainline.start({ ...input, candidates: { chunkIds: [sample.chunkId] } })
    expect(selected.tasks[3].chunkIds).toEqual([sample.chunkId])
    expect(await readFile(join(root, 'learn/mainline.jsonl'), 'utf8')).not.toContain(sample.answer)
  })
})
