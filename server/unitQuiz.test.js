// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import { createMainlineStore, createMainlineRoutes } from './mainline.mjs'
import { createLearnStore } from './learn.mjs'
import { createQuizFixture } from '../scripts/phase4/create-quiz-fixture.mjs'
import { createPhase4Fixture } from '../scripts/phase4/create-fixture.mjs'
import { emptyRecords } from '../src/learn/mainlineFixture'
import { completeQuizPrerequisites, quizStart } from '../src/learn/unitQuizFixture'
import { Readable } from 'node:stream'

const folders = []
afterEach(async () => { await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
async function setup({ enough = true, legacy = false, conjugationOnly = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'parcours-quiz-test-')); folders.push(root)
  const content = await (enough ? createQuizFixture : createPhase4Fixture)(join(root, 'content')), directory = join(root, 'learn')
  if (conjugationOnly) {
    const mapFile = join(content, 'acfle/unit-map.json'), map = JSON.parse(await readFile(mapFile, 'utf8'))
    map.units['latelier-a1:0'] = []
    await writeFile(mapFile, JSON.stringify(map))
    await writeFile(join(content, 'books/manifest.json'), JSON.stringify({ schemaVersion: 1, books: [] }))
  }
  let time = '2026-10-29T12:00:00'
  const options = { content, directory, now: () => new Date(time) }, store = createMainlineStore(options), learn = createLearnStore(directory)
  if (!legacy) await store.ensureQuizPolicy()
  const before = await store.position(), current = before.current
  const records = emptyRecords()
  completeQuizPrerequisites(records, current.exercises)
  records.textbook = before.books[0].pages.filter((p) => p.sourceRef.unit === '0').map((p) => ({ type: 'page-view', at: new Date(time).toISOString(), sessionId: 'read', sourceRef: p.sourceRef }))
  records.mainline[0].sourceRef.media = 'phase4-audio'
  await mkdir(directory, { recursive: true })
  const prior = await readFile(join(directory, 'mainline.jsonl'), 'utf8').catch(() => '')
  for (const key of ['textbook', 'mainline', 'attempts', 'writing', 'speaking', 'fluency']) {
    await writeFile(join(directory, `${key}.jsonl`), `${key === 'mainline' ? prior : ''}${records[key].map((e) => JSON.stringify(e)).join('\n')}\n`)
  }
  return { root, content, directory, store, learn, options, ref: current.sourceRef, items: current.exercises, setDay: (day) => { time = day } }
}
async function answer(store, start, itemId, correct = true) {
  return store.quizAnswer({ activityId: start.activityId, itemId, correct, answer: correct ? 'calme' : 'faux', ms: 100, kind: 'first' })
}
it('freezes once under concurrency, resumes after restart, scores persisted first answers and clears once', async () => {
  const { store, learn, ref, options, directory, content } = await setup()
  const contentBefore = await readFile(join(content, 'acfle/exercises.json'), 'utf8')
  const starts = await Promise.all([store.quizStart({ sourceRef: ref }), createMainlineStore(options).quizStart({ sourceRef: ref })])
  expect(starts[0]).toEqual(starts[1])
  const start = starts[0]
  expect(start.itemIds).toHaveLength(20)
  await Promise.all([answer(store, start, start.itemIds[0], false), answer(store, start, start.itemIds[0], true)])
  const restored = await createMainlineStore(options).quizStart({ sourceRef: ref })
  expect(restored).toEqual(start)
  await expect(store.quizFinish({ activityId: start.activityId, correct: 20, passed: true })).rejects.toThrow('全部测验题')
  for (let i = 1; i < 20; i++) await answer(store, start, start.itemIds[i], i < 17)
  const finishes = await Promise.all([store.quizFinish({ activityId: start.activityId }), store.quizFinish({ activityId: start.activityId })])
  expect(finishes[0]).toMatchObject({ correct: 16, total: 20, passed: true })
  expect(finishes[0]).toEqual(finishes[1])
  const records = await learn.records()
  expect(records.attempts.filter((a) => a.activityId === start.activityId)).toHaveLength(20)
  expect(records.attempts.find((a) => a.activityId === start.activityId)).toMatchObject({ correct: false, unitRef: ref, sessionId: start.sessionId })
  expect(records.mainline.filter((e) => e.type === 'quiz-started')).toHaveLength(1)
  expect(records.mainline.filter((e) => e.type === 'unit-cleared')).toHaveLength(1)
  expect((await createMainlineStore(options).position()).current.unit).toBe('1')
  expect(await readFile(join(content, 'acfle/exercises.json'), 'utf8')).toBe(contentBefore)
  // Recover a crash after quiz-finished but before unit-cleared.
  await writeFile(join(directory, 'mainline.jsonl'), records.mainline.filter((e) => e.type !== 'unit-cleared').map((e) => JSON.stringify(e)).join('\n') + '\n')
  await store.quizFinish({ activityId: start.activityId })
  expect((await learn.records()).mainline.filter((e) => e.type === 'unit-cleared')).toHaveLength(1)
})
it('keeps a failed unit current, blocks same-day retakes, and redraws on the next day', async () => {
  const { store, learn, ref, setDay } = await setup()
  const first = await store.quizStart({ sourceRef: ref })
  for (let i = 0; i < 20; i++) await answer(store, first, first.itemIds[i], i < 15)
  expect(await store.quizFinish({ activityId: first.activityId })).toMatchObject({ passed: false, correct: 15 })
  expect((await store.position()).current.unit).toBe('0')
  await expect(store.quizStart({ sourceRef: ref })).rejects.toThrow('明天')
  setDay('2026-10-30T00:00:01')
  const second = await store.quizStart({ sourceRef: ref })
  expect(second.activityId).not.toBe(first.activityId)
  expect(second.itemIds).not.toEqual(first.itemIds)
  const lastMistakes = first.itemIds.slice(15)
  expect(second.itemIds.slice(0, 5).sort()).toEqual(lastMistakes.sort())
  expect((await learn.records()).mainline.some((e) => e.type === 'unit-cleared')).toBe(false)
})
it('preserves old completed units with an append-only, idempotent policy boundary', async () => {
  const { store, ref, directory, learn } = await setup({ legacy: true })
  const file = join(directory, 'mainline.jsonl'), before = await readFile(file, 'utf8')
  await Promise.all([store.ensureQuizPolicy(), store.ensureQuizPolicy()])
  expect((await readFile(file, 'utf8')).startsWith(before)).toBe(true)
  const unit = (await store.position()).units[0]
  expect(unit).toMatchObject({ complete: true, legacyComplete: true, quiz: { optional: true } })
  const optional = await store.quizStart({ sourceRef: ref })
  for (const id of optional.itemIds) await answer(store, optional, id, false)
  await store.quizFinish({ activityId: optional.activityId })
  expect((await store.position()).current.unit).toBe('1')
  expect((await learn.records()).mainline.filter((e) => e.type === 'quiz-policy-started')).toHaveLength(1)
})
it('starts a quiz with the actual count in the small authored phase-4 fixture', async () => {
  const { store, ref, items } = await setup({ enough: false })
  expect(items.length).toBeGreaterThanOrEqual(5)
  expect(items.length).toBeLessThan(20)
  expect((await store.quizStart({ sourceRef: ref })).itemIds).toHaveLength(items.length)
})
it.each([4, 5])('persists and resumes all six conjugations and finishes at %s/6', async (correct) => {
  const { store, ref, options, learn } = await setup({ enough: false, conjugationOnly: true })
  const start = await store.quizStart({ sourceRef: ref })
  expect(start.itemIds).toHaveLength(6)
  for (let i = 0; i < 3; i++) await answer(store, start, start.itemIds[i], i < correct)
  const restored = createMainlineStore(options)
  expect(await restored.quizStart({ sourceRef: ref })).toEqual(start)
  for (let i = 3; i < 6; i++) await answer(restored, start, start.itemIds[i], i < correct)
  const finish = await restored.quizFinish({ activityId: start.activityId })
  expect(finish).toMatchObject({ correct, total: 6, passed: correct === 5 })
  expect((await learn.records()).mainline.filter((e) => e.type === 'quiz-finished')).toEqual([finish])
  expect((await restored.position()).current.unit).toBe(correct === 5 ? '1' : '0')
})
it('does not start a quiz with three eligible items and advances past an unfinished core', async () => {
  const { store, ref, items, learn } = await setup({ enough: false, conjugationOnly: true })
  const old = await store.start({ sourceRef: ref })
  for (const item of items.slice(3)) await learn.addFlag({ itemId: item.id, answer: 'faux' })
  const position = await store.position()
  expect(position.units[0]).toMatchObject({ complete: true, quiz: { notApplicable: true } })
  expect(position.units[0].steps[5]).toMatchObject({ status: 'not-applicable' })
  expect(position.current.unit).toBe('1')
  await expect(store.quizStart({ sourceRef: ref })).rejects.toThrow('本单元题目不足 5 道，不设测验')
  expect((await learn.records()).mainline.some((e) => e.type === 'quiz-started')).toBe(false)
  const next = await store.start({ sourceRef: position.current.sourceRef })
  expect(next.sessionId).not.toBe(old.sessionId)
  expect(next.sourceRef.unit).toBe('1')
})
it('filters mismatched result totals on disk while preserving valid five- and twenty-item history', async () => {
  const { directory, learn } = await setup()
  const starts = [4, 5, 20, 21].map((total) => ({ ...quizStart(), activityId: `quiz-boundary-${total}`, itemIds: Array.from({ length: total }, (_, i) => `boundary-${i}`) }))
  const rows = starts.flatMap((start) => [start, { ...start, type: 'quiz-finished', total: start.itemIds.length, correct: start.itemIds.length, passed: true }])
  const mismatch = { ...rows[3], total: 20, correct: 20 }
  await writeFile(join(directory, 'mainline.jsonl'), [...rows, mismatch].map((e) => JSON.stringify(e)).join('\n') + '\n')
  expect((await learn.records()).mainline).toEqual(rows.slice(2, 6))
})
it('rejects unavailable prerequisites, unknown IDs and retry attempts', async () => {
  const { store, ref, directory } = await setup()
  await writeFile(join(directory, 'speaking.jsonl'), '')
  await expect(store.quizStart({ sourceRef: ref })).rejects.toThrow('前五步')
  await expect(store.quizAnswer({ activityId: 'unknown', itemId: 'unknown', kind: 'first' })).rejects.toThrow('不属于')
  await expect(store.quizFinish({ activityId: 'unknown' })).rejects.toThrow('没有找到')
})
it('routes quiz start/finish through the existing service with validation errors', async () => {
  const { store, ref } = await setup(), route = createMainlineRoutes(store)
  const request = (payload) => Object.assign(Readable.from([JSON.stringify(payload)]), { method: 'POST' })
  const started = await route(request({ sourceRef: ref }), new URL('http://local/api/learn/mainline/quiz-start'))
  expect(started.status).toBe(200)
  expect((await route(request({ activityId: started.payload.activityId }), new URL('http://local/api/learn/mainline/quiz-finish'))).status).toBe(400)
})
