// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chooseTaskLine, LINE_MARGIN, LINE_MIN_QUESTIONS, selectTaskListening, taskListeningMaterial, listeningTaskResult, taskListeningRows } from './taskListening.mjs'
import { taskTemplate, rungStates } from '../src/learn/tasks.mjs'
import { createTasksService } from './tasks.mjs'
import { createTaskStore } from './taskStore.mjs'
import { createMainlineStore } from './mainline.mjs'
import { createLearnStore } from './learn.mjs'
import { createListeningTaskFixture, listeningRow, listeningKey, listeningVersion, listeningText, listeningCache, taskFixtureDraft } from '../scripts/phase10b2/fixture.mjs'
import { taskMarkConnection, taskFixtureArticle } from '../scripts/phase10a/fixture.mjs'
const now = new Date('2026-11-06T12:00:00Z'), at = now.toISOString()
const records = (r = 6, l = 6, correct = 3) => ({ materialAttempts: Array.from({ length: r }, () => ({ at, questionType: 'comprehension', grading: 'auto', correct: true })),
  listening: [{ at, comprehension: { correct, total: l } }] })
describe('10b2 local line statistics', () => {
  it('requires both six-question minima and compares the exact 0.1 boundary', () => {
    expect([LINE_MIN_QUESTIONS, LINE_MARGIN]).toEqual([6, 0.1])
    expect(chooseTaskLine(records(), now).line).toBe('listening')
    expect(chooseTaskLine(records(5), now).line).toBe('reading')
    expect(chooseTaskLine(records(6, 5), now).line).toBe('reading')
    expect(chooseTaskLine(records(10, 10, 9), now).line).toBe('listening')
    expect(chooseTaskLine(records(100, 100, 91), now).line).toBe('reading')
    expect(chooseTaskLine(records(6, 6, 6), now).line).toBe('reading')
    expect(chooseTaskLine({}, now).lineStats.reading.accuracy).toBeNull()
  })
  it('counts all levels, only auto comprehension, within 14 days inclusive; skips old listening without categories and future records', () => {
    const boundary = new Date(now.getTime() - 14 * 86400000).toISOString(), data = records()
    data.materialAttempts = data.materialAttempts.map((r, i) => ({ ...r, at: boundary, level: i % 2 ? 'A1' : 'C1' }))
    data.materialAttempts.push({ at, questionType: 'vocabulary', grading: 'auto', correct: false }, { at, questionType: 'comprehension', grading: 'self' },
      { at: new Date(Date.parse(boundary) - 1).toISOString(), questionType: 'comprehension', grading: 'auto', correct: false })
    data.listening.push({ at, correct: 0, total: 100 }, { at: '2026-11-07', comprehension: { correct: 0, total: 20 } },
      { at: new Date(Date.parse(boundary) - 1).toISOString(), comprehension: { correct: 0, total: 20 } })
    expect(chooseTaskLine(data, now)).toMatchObject({ line: 'listening', lineStats: { reading: { total: 6, correct: 6, accuracy: 1 }, listening: { total: 6, correct: 3, accuracy: 0.5 } } })
  })
})

describe('10b2 listening selection and completion rules', () => {
  const stage = { level: 'A1', bookId: 'latelier-a1', units: ['0', '1', '2'] }
  const track = (id, unit = '0', extra = {}) => ({ textbook: stage.bookId, media: id, sourceRef: { unit }, gist: true, listenOnly: false, ...extra })
  const context = { stage, now, position: { current: { bookId: stage.bookId, unit: '1' }, units: ['0', '1', '2'].map((unit) => ({ unit, bookId: stage.bookId, complete: unit === '0' })) }, records: {}, events: [] }
  const pick = (tracks, ctx = {}) => selectTaskListening([{ id: stage.bookId, units: [{ tracks }] }], { ...context, ...ctx })
  const ref = (media) => ({ kind: 'listening-track', id: stage.bookId, media })
  const withdrawn = (kind, id) => ({ id: `withdraw-${id}`, action: 'withdraw', object: { kind, id } })
  it('excludes listen-only/no-gist, future units, recently heard, previously assigned/switched and withdrawn tracks; completed units come first', () => {
    const tracks = [track('current', '1'), track('short', '0', { listenOnly: true }), track('no-gist', '0', { gist: false }), track('future', '2'), track('used'), track('switched'), track('heard'), track('withdrawn'), track('eligible')]
    const ctx = { records: { listening: [{ at, sourceRef: { kind: 'textbook', id: stage.bookId, media: 'heard' } }], pruning: [withdrawn('audio', `${stage.bookId}:withdrawn`)] },
      events: [{ type: 'assigned', material: ref('used') }, { type: 'line-switched', material: ref('switched') }] }
    expect(pick(tracks, ctx).material).toEqual(ref('eligible'))
    expect(pick(tracks, { ...ctx, events: [...ctx.events, { type: 'material-replaced', material: ref('eligible') }] }).material.media).toBe('current')
    expect(pick(tracks, { records: { pruning: [withdrawn('textbook', stage.bookId)] } }).reason).toContain('没有')
    expect(pick([track('heard')], { records: { listening: [{ at: '2026-10-20', sourceRef: { kind: 'textbook', id: stage.bookId, media: 'heard' } }] } }).material.media).toBe('heard')
  })
  it('skips tracks too short for the task minimum of gist questions, keeps unknown lengths, and explains unit zero', () => {
    const tracks = [track('short', '0', { usableWords: 39 }), track('unknown', '1'), track('long', '0', { usableWords: 40 })]
    expect(pick(tracks).material.media).toBe('long')
    expect(pick(tracks.slice(0, 2)).material.media).toBe('unknown')
    const unitZero = { position: { current: { bookId: stage.bookId, unit: '0' }, units: [{ unit: '0', bookId: stage.bookId }] } }
    const { reason } = pick([track('short', '0', { usableWords: 16 })], unitZero)
    expect(reason).toContain('2 道大意题')
    expect(reason).toContain('学到第 1 单元后会有更多')
    expect(pick([track('short', '0', { usableWords: 16 })]).reason).not.toContain('第 0 单元')
  })
  it('selects A2 tracks using the same eligibility and completed-unit order', () => {
    const a2 = { ...context, stage: { ...stage, level: 'A2', bookId: 'latelier-a2' }, position: { current: { bookId: 'latelier-a2', unit: '1' }, units: [{ bookId: 'latelier-a2', unit: '0', complete: true }, { bookId: 'latelier-a2', unit: '1' }] } }
    const tracks = [track('current', '1'), track('done')].map((t) => ({ ...t, textbook: 'latelier-a2' }))
    expect(selectTaskListening([{ id: 'latelier-a2', units: [{ tracks }] }], a2).material.media).toBe('done')
  })
  it('matches programme levels, counts recent listening before active preference; C1 prefers long B2 programmes', () => {
    const programme = (id, levelRange, updateMode, typicalDuration = '5 分钟') => ({ id, levelRange, updateMode, typicalDuration })
    const sources = [programme('a2', 'A2', 'active'), programme('often', 'B1–B2', 'active'), programme('rare', 'B1–B2', 'archive'), programme('active', 'B1–B2', 'active'), programme('long', 'B2', 'archive', '6–20 分钟')]
    const ctx = { ...context, stage: { level: 'B1' }, records: { listening: [{ at, sourceId: 'often' }], pruning: [] } }
    expect(selectTaskListening(sources, ctx).material.id).toBe('active')
    expect(selectTaskListening(sources, { ...ctx, exclude: { id: 'active' } }).material.id).toBe('rare')
    expect(selectTaskListening(sources, { ...ctx, stage: { level: 'B2' } }).material.id).toBe('active')
    expect(selectTaskListening(sources, { ...ctx, stage: { level: 'C1' } }).material.id).toBe('long')
    expect(selectTaskListening(sources, { ...ctx, stage: { level: 'C1' }, records: { pruning: [withdrawn('rfi', 'long')] } }).material.id).toBe('active')
    expect(selectTaskListening([sources[0]], ctx).reason).toContain('没有')
  })
  it('assigns only programmes supported by the unchanged listening entry point, including C1', async () => {
    const selected = await taskListeningMaterial({ position: {}, records: {}, events: [] }, { level: 'C1' }, { now })
    expect(selected.material).toEqual({ kind: 'listening-programme', id: 'rfi-journal-facile' })
  })
  it('pins earliest matching episode, excludes pre-task/wrong source, and respects saved pin across reloads', () => {
    const task = { at, material: { kind: 'listening-programme', id: 'wanted' } }
    const rows = [listeningRow({ at: '2026-11-05', sourceId: 'wanted' }), listeningRow({ at, sourceId: 'other' }),
      listeningRow({ at: '2026-11-06T12:00:01Z', sourceId: 'wanted', episodeId: 'first' }), listeningRow({ at: '2026-11-06T12:00:02Z', sourceId: 'wanted', episodeId: 'second' }),
      listeningRow({ at: '2026-11-06T12:00:03Z', sourceId: 'wanted', episodeId: 'first' })]
    expect(taskListeningRows(task, { listening: rows }).map((r) => r.episodeId)).toEqual(['first', 'first'])
    expect(taskListeningRows(task, { listening: [rows[3]] }, [{ episodeId: 'first' }])).toEqual([])
    expect(taskListeningRows({ ...task, material: ref('audio') }, { listening: [listeningRow({ at, sourceRef: { kind: 'textbook', id: 'other', media: 'audio' } })] })).toEqual([])
  })
  it.each([[2, 2, false], [3, 2, false], [3, 3, true], [5, 4, true], [5, 3, false]])('uses only comprehension: %i questions / %i correct => %s', (total, score, passed) => {
    expect(listeningTaskResult({ comprehension: { total, correct: score }, total: 50, correct: 50 }).passed).toBe(passed)
  })
  it.each([[1, 1, false], [2, 1, false], [2, 2, true], [3, 2, false], [3, 3, true]])('A1/A2 textbook tracks need two gist questions at 80%%: %i questions / %i correct => %s', (total, score, passed) => {
    expect(listeningTaskResult({ comprehension: { total, correct: score } }, ref('audio')).passed).toBe(passed)
    expect(listeningTaskResult({ comprehension: { total, correct: score } }, ref('audio')).minimum).toBe(2)
  })
  it('keeps three gist questions for programmes', () => {
    expect(listeningTaskResult({ comprehension: { total: 2, correct: 2 } }, { kind: 'listening-programme', id: 'p' })).toMatchObject({ minimum: 3, enough: false, passed: false })
  })
  it('uses the listening retell/textbook/radio templates without changing lengths or synthesis', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(taskTemplate(level, 2, ref('audio')).instruction).toBe('不看原文，用自己的话写出听到的要点。')
      expect(taskTemplate(level, 2, ref('audio')).length).toEqual(taskTemplate(level, 2).length)
      const radio = taskTemplate(level, 3, { kind: 'listening-programme' })
      expect(radio.id).toBe('radio'); expect(radio.length).toEqual(taskTemplate(level, 3, { section: 'Journal' }).length)
      expect(taskTemplate(level, 5, { kind: 'listening-programme' })).toEqual(taskTemplate(level, 5))
    }
    expect(taskTemplate('A2', 3, ref('audio')).id).toBe('textbook')
  })
})

let root, directory, content, options, service, connection, clock
const ladderId = 'latelier-a1:1'
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-10b2-test-')); directory = join(root, 'learn'); content = join(root, 'content'); clock = new Date(now)
  await createListeningTaskFixture(content, directory, true, now)
  connection = { complete: vi.fn(taskMarkConnection.complete) }
  options = { directory, content, now: () => clock, catalogue: { literatureRoot: join(content, 'literature'), magazineIndex: taskFixtureArticle }, correctionOptions: { connection } }
  service = createTasksService(options)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
const save = async (input) => {
  const row = listeningRow({ at: new Date(now.getTime() + 1000).toISOString(), sessionId: 'matched', episodeId: 'latelier-a1:audio-1', sourceId: 'latelier-a1',
    sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Livre inventé', media: 'audio-1' }, questionCacheKey: listeningKey,
    level: 'A1', playCount: 1, transcriptVersion: listeningVersion, score: 4, total: 5, ...input })
  if (row.sourceRef) row.sourceRef = { label: 'Livre inventé', ...row.sourceRef }
  await appendFile(join(directory, 'listening.jsonl'), JSON.stringify(row) + '\n'); return row
}
const open = () => service.open({ ladderId, rung: 1 })
describe('10b2 service persistence, switches, matching and privacy', () => {
  it('assigns once locally, freezes stats across reopening, uses real catalogue eligibility, and exposes no text', async () => {
    const [a, b] = await Promise.all([open(), open()])
    expect(a.task).toMatchObject({ line: 'listening', lineChosenBy: 'local', material: { kind: 'listening-track', id: 'latelier-a1', media: 'audio-1' } })
    expect(b.task.taskId).toBe(a.task.taskId)
    await save({ score: 100, total: 100 })
    const reopened = await createTasksService(options).open({ ladderId, rung: 1 })
    expect(reopened.task.lineStats).toEqual(a.task.lineStats)
    expect(reopened.task.link).toBe('/listening?textbook=latelier-a1&media=audio-1')
    expect(JSON.stringify(reopened)).not.toContain(listeningText)
    expect(connection.complete).not.toHaveBeenCalled()
    await expect(service.questions({ taskId: a.task.taskId })).rejects.toThrow('只有读懂')
  })
  it('switches exactly once under concurrency, reselects requirements/material, records from/to, and keeps old bytes', async () => {
    const a = await open(), path = join(directory, 'tasks.jsonl'), before = await readFile(path, 'utf8')
    const chunksPath = join(content, 'textbooks/latelier-a1/chunks.json'), chunks = JSON.parse(await readFile(chunksPath, 'utf8'))
    chunks.units['0'].push({ id: 'ensemble', fr: 'Tous ensemble', zh: '大家一起', page: 2 })
    await writeFile(chunksPath, JSON.stringify(chunks))
    await mkdir(join(directory, 'pruning'), { recursive: true })
    await writeFile(join(directory, 'pruning/decisions.jsonl'), JSON.stringify({ id: 'retire-smile', listId: '2026-11-06', candidateId: 'fixture-retire',
      object: { kind: 'chunk', id: a.task.requirements.chunks[0] }, action: 'retire', reason: '自编测试', executor: 'learner', at }) + '\n')
    const results = await Promise.allSettled([service.switchLine({ taskId: a.task.taskId }), service.switchLine({ taskId: a.task.taskId })])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(results[0].value.task).toMatchObject({ type: 'line-switched', line: 'reading', fromLine: 'listening', toLine: 'reading', lineChosenBy: 'learner', material: { kind: 'textbook' }, lineSwitched: true })
    expect(results[0].value.task.requirements.chunks).not.toEqual(a.task.requirements.chunks)
    expect((await readFile(path, 'utf8')).startsWith(before)).toBe(true)
    const events = await createTaskStore(directory).read()
    expect(events.filter((e) => e.type === 'line-switched')).toHaveLength(1)
    expect(rungStates(events, ladderId)[0].assigned.line).toBe('reading')
    const replacement = await service.replace({ taskId: a.task.taskId, reason: 'choose-another' })
    expect(replacement.task.lineSwitched).toBe(true)
    await expect(service.switchLine({ taskId: a.task.taskId })).rejects.toThrow('一次')
  })
  it('uses available reading when the statistically preferred listening has no candidate', async () => {
    const path = join(content, 'textbooks/latelier-a1/manifest.json'), book = JSON.parse(await readFile(path, 'utf8'))
    book.media = []; await writeFile(path, JSON.stringify(book))
    const a = await open()
    expect(a.task).toMatchObject({ line: 'reading', lineChosenBy: 'availability', material: { kind: 'textbook' } }); expect(a.task.materialReason).toContain('没有可用的听力')
    expect((await open()).task.taskId).toBe(a.task.taskId)
    expect((await service.switchLine({ taskId: a.task.taskId })).reason).toContain('没有可用')
  })
  it('defaults old assignments to reading and allows a single switch to listening', async () => {
    await writeFile(join(directory, 'material-attempts.jsonl'), '')
    const a = await open(), { line: _line, lineStats: _stats, lineChosenBy: _by, ...old } = (await createTaskStore(directory).read())[0]
    await writeFile(join(directory, 'tasks.jsonl'), JSON.stringify(old) + '\n')
    expect((await open()).task.line).toBe('reading')
    expect((await service.switchLine({ taskId: a.task.taskId })).task.line).toBe('listening')
    expect((await createLearnStore(directory).records()).tasks).toHaveLength(2)
  })
  it('reads only matching post-assignment records, locks first episode, supports same-episode retry, and completes locally once', async () => {
    const a = await open(), input = { taskId: a.task.taskId }
    await save({ sessionId: 'early', at: '2026-11-05' })
    await save({ sessionId: 'other-track', sourceRef: { kind: 'textbook', id: 'latelier-a1', media: 'audio-4' } })
    expect((await service.listening(input)).message).toContain('尚未找到')
    await save({ score: 2 })
    await save({ sessionId: 'different-episode', episodeId: 'other-episode', score: 5 })
    expect((await service.listening(input)).passed).toBe(false)
    expect((await open()).task.reviewLink).toBe('/listening?result=matched')
    await save({ sessionId: 'retry', at: '2026-11-06T12:00:02Z' })
    expect(await service.listening(input)).toMatchObject({ passed: true, score: 4, total: 5, episodeId: 'latelier-a1:audio-1', sessionId: 'retry' })
    await service.listening(input)
    const events = await createTaskStore(directory).read()
    expect(events.filter((e) => e.type === 'answered').map((e) => e.sessionId)).toEqual(['matched', 'retry'])
    expect(events.filter((e) => e.type === 'completed')).toHaveLength(1)
    expect(events.find((e) => e.type === 'completed')).toMatchObject({ method: 'local', sessionId: 'retry' })
    expect((await service.overview()).ladders[0].rungs).toHaveLength(2)
    await expect(service.switchLine(input)).rejects.toThrow('已完成')
    await expect(service.replace({ ...input, reason: 'choose-another' })).rejects.toThrow('已完成')
  })
  it('insufficient gist gives replacement advice; replacement resets episode pin and ignores previous results', async () => {
    const a = await open(); await save({ score: 1, total: 1 })
    expect((await service.listening({ taskId: a.task.taskId })).message).toBe('这组大意题不足 2 道，请换一份材料。')
    clock = new Date('2026-11-06T12:00:03Z')
    const b = await service.replace({ taskId: a.task.taskId, reason: 'too-few-auto' })
    expect(b.task.material.media).toBe('audio-2'); expect(b.answered).toEqual([])
    expect((await service.listening({ taskId: a.task.taskId })).message).toContain('尚未找到')
    await save({ at: '2026-11-06T12:00:04Z', sessionId: 'new-material', episodeId: 'latelier-a1:audio-2', sourceRef: { kind: 'textbook', id: 'latelier-a1', media: 'audio-2' } })
    expect((await service.listening({ taskId: a.task.taskId })).passed).toBe(true)
  })
  it('programme tasks pin the first saved episode, keep it for retell/radio and allow a new programme on replacement', async () => {
    const position = await createMainlineStore({ directory, content }).position()
    const bookId = 'latelier-b1', programmeLadder = `${bookId}:1`
    const mainline = { position: async () => ({ ...position, current: { ...position.current, bookId, level: 'B1' },
      books: position.books.map((b) => ({ ...b, id: bookId, chunks: b.chunks?.map((c) => ({ ...c, source: { ...c.source, bookId } })) })),
      units: position.units.map((u) => ({ ...u, bookId, level: 'B1', exercises: [{ id: 'invented-b1-point', point: 'present-irreguliers' }] })) }) }
    const programme = createTasksService({ ...options, mainline })
    const first = await programme.open({ ladderId: programmeLadder, rung: 1 })
    expect(first.reason).toBeUndefined()
    const input = { taskId: first.task.taskId }
    expect(first.task.material.kind).toBe('listening-programme')
    const sourceId = first.task.material.id
    expect(first.task.link).toBe(`/listening?mode=practice&source=${sourceId}`)
    const add = (data) => save({ sourceId, sourceRef: { kind: 'rfi', id: sourceId }, ...data })
    await add({ sessionId: 'programme-wrong', sourceId: 'other' })
    expect((await programme.listening(input)).passed).toBe(false)
    await add({ sessionId: 'programme-first', episodeId: 'episode-first', score: 3 })
    await add({ sessionId: 'programme-second', episodeId: 'episode-second', score: 5, at: '2026-11-06T12:00:02Z' })
    expect((await programme.listening(input)).passed).toBe(false)
    expect((await createTaskStore(directory).read()).filter((e) => e.type === 'answered')).toMatchObject([{ sessionId: 'programme-first', episodeId: 'episode-first' }])
    await add({ sessionId: 'programme-retry', episodeId: 'episode-first', at: '2026-11-06T12:00:03Z' })
    expect((await programme.listening(input)).passed).toBe(true)
    const second = await programme.open({ ladderId: programmeLadder, rung: 2 })
    await programme.switchForm({ taskId: second.task.taskId })
    expect(second.task.reviewLink).toBe('/listening?result=programme-retry')
    expect(second.task.material).toEqual(first.task.material)
    const draft = await programme.draft({ taskId: second.task.taskId, text: taskFixtureDraft })
    await programme.self({ taskId: second.task.taskId, version: draft.version, points: [3, 3, 3, 3, 3] })
    const third = await programme.open({ ladderId: programmeLadder, rung: 3 })
    expect(third.task).toMatchObject({ material: first.task.material, template: { id: 'radio' }, reviewLink: '/listening?result=programme-retry' })
    // Restore only this isolated fixture to its unfinished state to exercise replacement.
    const original = (await createTaskStore(directory).read()).find((e) => e.type === 'assigned' && e.rung === 1)
    await writeFile(join(directory, 'tasks.jsonl'), JSON.stringify(original) + '\n')
    clock = new Date('2026-11-06T12:00:04Z')
    expect((await programme.replace({ ...input, reason: 'choose-another' })).task.material.id).not.toBe(sourceId)
  })
  it('retells/imitation use the same track; sends only gist question and answer; checks the exact cached text, tolerates missing text/cache', async () => {
    const first = await open(); await save(); await service.listening({ taskId: first.task.taskId })
    const second = await service.open({ ladderId, rung: 2 }), input = { taskId: second.task.taskId }
    await service.switchForm(input)
    expect(second.task.material).toEqual(first.task.material)
    expect(second.task.template.instruction).toContain('听到的要点')
    const checks = await service.check({ ...input, text: listeningText })
    expect(checks.overlaps).toHaveLength(1); expect(checks.comparisonAvailable).toBe(true)
    expect(Object.keys(checks.overlaps[0])).toEqual(['start', 'end'])
    expect(JSON.stringify(checks)).not.toContain(listeningText)
    await service.draft({ ...input, text: taskFixtureDraft }); await service.mark(input)
    const sent = JSON.parse(connection.complete.mock.calls[0][0].messages[1].content)
    expect(sent.reference).toEqual(listeningCache.questions.filter((q) => q.kind === 'gist').map((q) => ({ question: q.question, answer: q.options[q.answer] })))
    expect(JSON.stringify(sent)).not.toContain(listeningText); expect(JSON.stringify(sent)).not.toContain('evidence'); expect(JSON.stringify(sent)).not.toContain('découverte')
    const third = await service.open({ ladderId, rung: 3 })
    expect(third.task.material).toEqual(first.task.material); expect(third.task.template.id).toBe('textbook')
    const path = join(directory, 'listening-questions', `${listeningKey}.json`), { transcript: _text, ...withoutText } = listeningCache
    await writeFile(path, JSON.stringify(withoutText))
    expect(await service.check({ ...input, text: listeningText })).toMatchObject({ overlaps: [], comparisonAvailable: false })
    await service.draft({ ...input, text: taskFixtureDraft + ' Merci.' }); await service.mark(input)
    await rm(path)
    expect(await service.check({ ...input, text: listeningText })).toMatchObject({ overlaps: [], comparisonAvailable: false })
    await expect(service.mark(input)).rejects.toThrow('缓存')
  })
})
