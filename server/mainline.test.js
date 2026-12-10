// @vitest-environment node
import { mkdtemp, mkdir, writeFile, readFile, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureBook, fixtureLongBook } from '../src/learn/mainlineFixture'
import { unitExerciseSet } from '../src/learn/unitExercises.mjs'
import { createMainlineStore } from './mainline.mjs'
import { createLearnStore } from './learn.mjs'
import { createTextbookProgressStore } from './textbook-progress.mjs'
import { createPhase4Fixture } from '../scripts/phase4/create-fixture.mjs'
import { readAcfleUnit } from './acfle/index.mjs'
import { adaptAcfle } from '../src/learn/acfle.mjs'

const folders = []
afterEach(async () => { await Promise.all(folders.splice(0).map((p) => rm(p, { recursive: true, force: true }))) })
async function setup(book = fixtureBook('latelier-a1', ['0'])) {
  const root = await mkdtemp(join(tmpdir(), 'phase4-records-')); folders.push(root)
  const directory = join(root, 'learn'), content = join(root, 'content'), books = [book]
  for (const book of books) { const dir = join(content, 'textbooks', book.id); await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'manifest.json'), JSON.stringify(book)) }
  let date = '2026-10-29T10:00:00Z'
  const options = { directory, content, now: () => new Date(date), bank: [] }
  return { root, directory, content, books, options, mainline: createMainlineStore(options), learn: createLearnStore(directory), textbook: createTextbookProgressStore({ directory, content }), setDay: (day) => { date = day } }
}
const startInput = { sourceRef: { kind: 'textbook', id: 'latelier-a1', unit: '0', label: 'Inventé' }, candidates: { itemIds: unitExerciseSet('latelier-a1', '0', 'A1').map((item) => item.id), writing: { itemId: 'mainline-latelier-a1-0-write', words: 40, prompt: 'Bonjour.' }, speaking: { itemId: 'mainline-latelier-a1-0-speak', speakingSeconds: 60 }, tenses: ['présent'] } }
describe('records from other textbooks', () => {
  // 12-05: a workbook unit in mainline.jsonl made every exercise read throw « 无效的练习书单元编号 ».
  it('reads the main line when a workbook unit was listened to', async () => {
    const { mainline, options } = await setup()
    await mkdir(options.directory, { recursive: true })
    await writeFile(join(options.directory, 'mainline.jsonl'), `${JSON.stringify({ type: 'listened', at: '2026-10-29T09:00:00Z', sessionId: 'audio',
      unitRef: { kind: 'textbook', id: 'latelier-a1-cahier', unit: '1', label: 'Cahier inventé' },
      sourceRef: { kind: 'textbook', id: 'latelier-a1-cahier', unit: '1', media: 'audio-1', label: 'Cahier inventé' }, played: 9, duration: 10 })}\n`)
    const position = await mainline.position()
    expect(position.current).toMatchObject({ bookId: 'latelier-a1', unit: '0' })
    const catalogue = await mainline.utilityCatalogue()
    expect(catalogue.units.map((unit) => `${unit.bookId}:${unit.unit}`)).toEqual(['latelier-a1:0'])
  })
})
describe('start level', () => {
  it('starts the core at the chosen level and leaves an unfinished core in a skipped unit behind', async () => {
    const { mainline, learn, content, options } = await setup()
    const b1 = fixtureBook('latelier-b1', ['0']), dir = join(content, 'textbooks', b1.id)
    await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'manifest.json'), JSON.stringify(b1))
    const first = await mainline.start(startInput)
    expect(first.sourceRef).toMatchObject({ id: 'latelier-a1', unit: '0' })
    await learn.saveSettings({ startLevel: 'B1' })
    expect((await mainline.position()).current).toMatchObject({ bookId: 'latelier-b1', unit: '0' })
    await expect(mainline.start(startInput)).rejects.toThrow('主线位置已变化')
    const moved = await mainline.start({ ...startInput, sourceRef: { ...startInput.sourceRef, id: 'latelier-b1' }, candidates: { ...startInput.candidates, itemIds: [] } })
    expect(moved.sourceRef).toMatchObject({ id: 'latelier-b1', unit: '0' })
    const rows = (await readFile(join(options.directory, 'mainline.jsonl'), 'utf8')).trim().split('\n').map((row) => JSON.parse(row))
    expect(rows.map((row) => row.type)).toEqual(['session-started', 'session-started'])
    expect((await mainline.utilityCatalogue()).currentLevel).toBe('B1')
  })
})
describe('append-only core storage', () => {
  it('fixes one core under concurrent starts and restores exactly the same unfinished selection next day', async () => {
    const { mainline, setDay, options } = await setup()
    const [a, b] = await Promise.all([mainline.start(startInput), mainline.start(startInput)])
    expect(a.tasks).toEqual(b.tasks.map(({ done, locked, included, ...task }) => task))
    setDay('2026-10-30T12:00:00Z')
    const restored = await createMainlineStore(options).start(startInput)
    expect(restored.sessionId).toBe(a.sessionId)
    expect(restored.tasks.map((t) => t.activityId)).toEqual(a.tasks.map((t) => t.activityId))
    const rows = (await readFile(join(options.directory, 'mainline.jsonl'), 'utf8')).trim().split('\n')
    expect(rows).toHaveLength(1)
    await expect(mainline.start({ ...startInput, mode: 'extra' })).rejects.toThrow('先完成核心一局')
  })
  it('validates the actual media, 80 percent coverage, and canonical page/unit attribution', async () => {
    const { mainline, learn } = await setup()
    const event = { type: 'listened', at: '2026-10-29T10:00:00Z', sessionId: 'audio', sourceRef: { ...startInput.sourceRef, media: 'audio-0', unit: '9', page: 99 }, played: 79, duration: 100 }
    await expect(mainline.add(event)).rejects.toThrow('80%')
    const good = await mainline.add({ ...event, played: 80 })
    expect(good).toMatchObject({ sourceRef: { unit: '0', page: 2, media: 'audio-0' }, itemId: 'audio-0' })
    await mainline.add({ ...event, played: 80 })
    expect((await learn.records()).mainline).toHaveLength(1)
    await expect(mainline.add({ ...event, played: 100, sourceRef: { ...event.sourceRef, media: 'missing' } })).rejects.toThrow()
  })
  it('records completion once only after all four tasks and keeps extra practice on the same unit', async () => {
    const { mainline, learn, textbook, options } = await setup(), session = await mainline.start(startInput)
    const [input, focus, output, fluency] = session.tasks
    expect(await mainline.sync()).toEqual({ completed: undefined })
    for (const p of input.pages) await textbook.add({ type: 'page-view', sessionId: 'read', at: session.at, sourceRef: p.sourceRef })
    await mainline.add({ type: 'listened', sessionId: 'audio', at: session.at, sourceRef: { ...session.sourceRef, media: 'audio-0' }, played: 8, duration: 10 })
    for (const id of focus.itemIds) await learn.addAttempt({ sessionId: 'exercise', activityId: focus.activityId, sourceRef: session.sourceRef, itemId: id, answer: 'x', correct: false, kind: 'first', ms: 100 })
    await learn.addWriting({ kind: 'piece', mode: 'daily', sujetId: output.itemId, text: 'Bonjour.', words: 40, seconds: 10, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' }, sessionId: 'writing', activityId: output.activityId, sourceRef: session.sourceRef })
    const round = { kind: 'round-complete', count: 10, sessionId: 'fluency', activityId: fluency.activityId, sourceRef: session.sourceRef }
    await expect(learn.addFluency(round)).rejects.toThrow('10 题')
    for (let i = 0; i < 10; i++) await learn.addFluency({ kind: 'conjugation', verb: 'être', tense: 'présent', person: 'je', answer: 'je suis', correct: true, ms: 100, sessionId: 'fluency', activityId: fluency.activityId, sourceRef: session.sourceRef })
    await learn.addFluency(round)
    await Promise.all([mainline.sync(), mainline.sync()])
    expect((await learn.records()).mainline.filter((e) => e.type === 'core-complete')).toHaveLength(1)
    const extra = await createMainlineStore(options).start({ ...startInput, mode: 'extra', line: 'output' })
    expect(extra.sourceRef).toMatchObject({ id: 'latelier-a1', unit: '0' })
    expect(extra.tasks[0]).toMatchObject({ kind: 'textbook-listening', pages: [], media: [{ id: 'audio-0' }] })
    const again = await mainline.start({ ...startInput, mode: 'extra', line: 'input' })
    expect(again.tasks[0].activityId).toBe(extra.tasks[0].activityId)
  })
  it('ignores invalid/truncated new rows and leaves existing bytes intact on append', async () => {
    const { mainline, learn, directory } = await setup()
    await mainline.start(startInput)
    const path = join(directory, 'mainline.jsonl')
    await appendFile(path, 'null\n{}\n{"type":"session-started"}\n{"cut"')
    const before = await readFile(path, 'utf8')
    await mainline.add({ type: 'listened', sessionId: 'audio', at: '2026-10-29T10:00:00Z', sourceRef: { ...startInput.sourceRef, media: 'audio-0' }, played: 8, duration: 10 })
    expect((await readFile(path, 'utf8')).startsWith(before)).toBe(true)
    expect((await learn.records()).mainline).toHaveLength(2)
  })
  it('pins RFI metadata once per activity rather than selecting again after a new day', async () => {
    const { mainline, directory, setDay } = await setup()
    const session = await mainline.start(startInput)
    const input = session.tasks[0]
    // Simulate an eligible higher-level extension task using authored metadata.
    const chosen = { ...session, tasks: session.tasks.map((t) => t.line === 'input' ? { ...t, kind: 'listening', sourceId: 'rfi-journal-facile' } : t) }
    await writeFile(join(directory, 'mainline.jsonl'), `${JSON.stringify(chosen)}\n`)
    const material = { source: { id: 'rfi-journal-facile', name: 'Invented', minutes: 1 }, episode: { id: 'authored-episode', title: 'Invented', pageUrl: 'https://francaisfacile.rfi.fr/fr/invented', audioUrl: 'https://example.invalid/invented.wav', duration: '1:00', publishedAt: session.at } }
    const select = vi.fn().mockResolvedValue(material)
    expect(await mainline.material(input.activityId, select)).toEqual(material)
    setDay('2026-10-30T12:00:00Z')
    expect(await mainline.material(input.activityId, select)).toEqual(material)
    expect(select).toHaveBeenCalledOnce()
  })
  it.each([false, true])('counts only open lines and appends one completion (crossed half: %s)', async (crossedHalf) => {
    const { mainline, learn, textbook, books, setDay, options } = await setup(fixtureLongBook())
    const session = await mainline.start(startInput), [, focus, output, fluency] = session.tasks
    for (const page of books[0].pages.slice(0, crossedHalf ? 8 : 2)) await textbook.add({ type: 'page-view', at: session.at, sessionId: 'read', sourceRef: page.sourceRef })
    await mainline.add({ type: 'listened', sessionId: 'audio', at: session.at, sourceRef: { ...session.sourceRef, media: 'audio-0' }, played: 8, duration: 10 })
    for (const id of focus.itemIds) await learn.addAttempt({ sessionId: 'exercise', activityId: focus.activityId, sourceRef: session.sourceRef, itemId: id, answer: 'x', correct: false, kind: 'first', ms: 100 })
    expect((await mainline.sync()).completed).toBeUndefined()
    for (let i = 0; i < 10; i++) await learn.addFluency({ kind: 'conjugation', verb: 'être', tense: 'présent', person: 'je', answer: 'je suis', correct: true, ms: 100, sessionId: 'fluency', activityId: fluency.activityId, sourceRef: session.sourceRef })
    await learn.addFluency({ kind: 'round-complete', count: 10, sessionId: 'fluency', activityId: fluency.activityId, sourceRef: session.sourceRef })
    if (crossedHalf) {
      expect((await mainline.sync()).completed).toBeUndefined()
      const restored = await mainline.start(startInput)
      expect(restored.tasks[2]).toMatchObject({ ...output, locked: false })
      await learn.addWriting({ kind: 'piece', mode: 'daily', sujetId: output.itemId, text: 'Bonjour.', words: 40, seconds: 10, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' }, sessionId: 'writing', activityId: output.activityId, sourceRef: session.sourceRef })
    }
    await Promise.all([mainline.sync(), mainline.sync()])
    expect((await learn.records()).mainline.filter((e) => e.type === 'core-complete')).toHaveLength(1)
    await createMainlineStore(options).sync()
    expect((await learn.records()).mainline.filter((e) => e.type === 'core-complete')).toHaveLength(1)
    if (!crossedHalf) {
      setDay('2026-10-30T12:00:00Z')
      const tomorrow = await mainline.start(startInput)
      expect(tomorrow.tasks[0].pages.map((p) => p.page)).toEqual([4, 5])
      expect(tomorrow.tasks[3].kind).toBe('conjugation')
    }
  })
  it('loads the same reviewed ac-fle IDs server-side from an isolated authored fixture without writing content', async () => {
    const root = await mkdtemp(join(tmpdir(), 'phase4-acfle-')); folders.push(root)
    const content = await createPhase4Fixture(join(root, 'content')), directory = join(root, 'learn')
    const before = await Promise.all(['exercises.json', 'unit-map.json'].map((file) => readFile(join(content, 'acfle', file), 'utf8')))
    const raw = await readAcfleUnit(content, 'latelier-a1:0'), exercises = adaptAcfle(raw, { level: 'A1' })
    expect(raw).toHaveLength(5); expect(exercises).toHaveLength(7)
    const store = createMainlineStore({ content, directory })
    const chosen = await store.start({ ...startInput, candidates: { ...startInput.candidates, itemIds: exercises.map((item) => item.id) } })
    expect(chosen.tasks[1].itemIds).toEqual(exercises.map((item) => item.id))
    expect(JSON.stringify(chosen)).not.toMatch(/pomme|petite|Ils sont prêts/u)
    expect(await readAcfleUnit(content, 'latelier-a1:1')).toEqual([])
    expect(await Promise.all(['exercises.json', 'unit-map.json'].map((file) => readFile(join(content, 'acfle', file), 'utf8')))).toEqual(before)
    // Separate stores must never share a source cache across content directories.
    const isolated = await setup()
    await expect(isolated.mainline.start({ ...startInput, candidates: { itemIds: [exercises[0].id] } })).rejects.toThrow('题目不属于本单元')
  })
})
