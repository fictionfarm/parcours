// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTaskFixture, taskQuestionProvider, taskCheckProvider, taskMarkConnection, taskFixtureDraft, taskFixtureText, taskFixtureArticle } from '../scripts/phase10a/fixture.mjs'
import { createTasksService, taskMarkPayload } from './tasks.mjs'
import { createTaskStore, validTaskEvent } from './taskStore.mjs'
import { submitMaterialAttempt } from './materialQuestions.mjs'
import { taskInstruction, TASK_SPEAKING } from '../src/learn/tasks.mjs'

let root, directory, content, service, store, options
const ladderId = 'latelier-a1:1'
const spoken = (text = taskFixtureDraft, asrText = text, seconds = 60) => ({ text, source: 'spoken', asrText, seconds, model: 'whisper-fixture', edited: text !== asrText })
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-task-speaking-')); directory = join(root, 'learn'); content = join(root, 'content')
  await createTaskFixture(content, directory)
  options = { directory, content, catalogue: { literatureRoot: join(content, 'literature'), magazineIndex: taskFixtureArticle },
    materialOptions: { provider: taskQuestionProvider, checkProvider: taskCheckProvider }, correctionOptions: { connection: taskMarkConnection } }
  service = createTasksService(options); store = createTaskStore(directory)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
async function secondRung() {
  const first = await service.open({ ladderId, rung: 1 }), taskId = first.task.taskId
  const group = await service.questions({ taskId }); let last
  for (const q of group.questions) last = await submitMaterialAttempt({ sessionId: 'speaking-fixture', groupId: group.groupId, questionId: q.id,
    answer: q.kind === 'rewrite' ? 'Mon texte inventé.' : String(q.answer), ...(q.grading === 'self' ? { selfAssessment: 'understood' } : {}) }, { directory, content })
  await service.answered({ taskId, attemptId: last.id })
  return service.open({ ladderId, rung: 2 })
}
async function makeLegacy(taskId) {
  const rows = await store.read()
  const legacy = rows.map((e) => {
    if (e.taskId !== taskId) return e
    const { form: _form, formChosenBy: _by, source: _source, ...old } = e
    return old
  })
  await writeFile(join(directory, 'tasks.jsonl'), legacy.map((e) => JSON.stringify(e)).join('\n') + '\n')
}
describe('10c speaking form, append-only history and privacy', () => {
  it('assigns spoken once, uses level targets, keeps the material and length, and reopens the same form', async () => {
    const data = await secondRung()
    expect(data.task).toMatchObject({ form: 'spoken', formChosenBy: 'default', formSwitched: false, template: { length: { unit: 'sentences', min: 3, max: 3 } } })
    expect(taskInstruction(data.task)).toContain('用法语说出要点')
    expect(taskInstruction({ ...data.task, material: { kind: 'listening-track' } })).toContain('听到的要点')
    expect(TASK_SPEAKING).toEqual({ maximum: 240, targets: { A1: 60, A2: 60, B1: 90, B2: 120, C1: 120 } })
    expect((await createTasksService(options).open({ ladderId, rung: 2 })).task).toEqual(data.task)
    expect((await store.read()).filter((e) => e.type === 'assigned' && e.rung === 2)).toMatchObject([{ form: 'spoken', formChosenBy: 'default' }])
  })
  it('defaults legacy form and draft source to written without rewriting their bytes', async () => {
    const data = await secondRung(), taskId = data.task.taskId
    await makeLegacy(taskId)
    const draft = await service.draft({ taskId, text: taskFixtureDraft })
    expect(draft.source).toBe('written')
    await makeLegacy(taskId)
    const before = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    const old = await service.open({ ladderId, rung: 2 })
    expect(old.task.form).toBe('written'); expect(old.drafts[0].source).toBe('written')
    expect(await readFile(join(directory, 'tasks.jsonl'), 'utf8')).toBe(before)
    const next = await service.switchForm({ taskId })
    expect(next.task).toMatchObject({ form: 'spoken', formChosenBy: 'learner', formSwitched: true })
    expect(next.drafts).toEqual(old.drafts)
    await expect(service.mark({ taskId })).rejects.toThrow('先录音')
    await expect(service.self({ taskId, version: draft.version, points: [3, 3, 3, 0, 0] })).rejects.toThrow('先录音')
    const recorded = await service.draft({ taskId, ...spoken() })
    expect(recorded).toMatchObject({ version: 2, source: 'spoken' })
  })
  it('serializes the single form switch, preserves all versions/material/requirements, and keeps reading switches independent', async () => {
    const first = await service.open({ ladderId, rung: 1 })
    // No eligible audio is needed here: a line choice is still persisted when material is unavailable.
    await service.switchLine({ taskId: first.task.taskId })
    await store.append({ type: 'completed', taskId: first.task.taskId, ladderId, rung: 1, at: new Date().toISOString(), method: 'local', score: 5, total: 5 })
    // Use an authored material reference to isolate form logic from missing listening content.
    const assigned = { ...first.task, type: 'assigned', taskId: 'task-11111111-1111-4111-8111-111111111111', rung: 2, form: 'spoken', formChosenBy: 'default' }
    await store.append(assigned)
    const taskId = assigned.taskId
    const draft = await service.draft({ taskId, ...spoken() }), before = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    const results = await Promise.allSettled([service.switchForm({ taskId }), service.switchForm({ taskId })])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const next = await service.open({ ladderId, rung: 2 })
    expect(next.task).toMatchObject({ form: 'written', formChosenBy: 'learner', formSwitched: true, material: first.task.material, requirements: first.task.requirements })
    expect(next.drafts).toEqual([draft])
    const raw = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    expect(raw.startsWith(before)).toBe(true)
    expect((await store.read()).filter((e) => e.type === 'form-switched')).toMatchObject([{ taskId, ladderId, rung: 2, fromForm: 'spoken', toForm: 'written' }])
    const history = (await service.overview()).ladders[0].rungs[1]
    expect(history.assigned.formSwitched).toBe(true); expect(history.lastDraft.seconds).toBe(60)
    const written = await service.draft({ taskId, text: taskFixtureDraft + ' Merci.', source: 'written' })
    expect(written).toMatchObject({ version: 2, source: 'written' }); expect(written).not.toHaveProperty('asrText')
  })
  it('disallows a switch after completion or on any other rung', async () => {
    const data = await secondRung(), taskId = data.task.taskId
    const draft = await service.draft({ taskId, ...spoken() })
    await service.self({ taskId, version: draft.version, points: [3, 3, 3, 0, 0] })
    await expect(service.switchForm({ taskId })).rejects.toThrow('已完成')
    const third = await service.open({ ladderId, rung: 3 })
    await expect(service.switchForm({ taskId: third.task.taskId })).rejects.toThrow('不能改形式')
  })
  it('stores confirmed text plus bounded transcription metadata, deduplicates saves and preserves re-recorded versions', async () => {
    const data = await secondRung(), taskId = data.task.taskId
    const input = { taskId, ...spoken(taskFixtureDraft, taskFixtureDraft.replace('jardin', 'matin')) }
    const saved = await service.draft(input)
    expect(saved).toMatchObject({ ...input, version: 1, edited: true })
    expect(await service.draft(input)).toEqual(saved)
    const next = await service.draft({ taskId, ...spoken(taskFixtureDraft, taskFixtureDraft, 90) })
    expect(next).toMatchObject({ version: 2, edited: false, seconds: 90 })
    expect((await service.open({ ladderId, rung: 2 })).drafts).toHaveLength(2)
    const longAsr = 'mot '.repeat(1800)
    const long = await service.draft({ taskId, ...spoken(longAsr.slice(0, 6000), longAsr) })
    expect(long).toMatchObject({ version: 3, asrText: longAsr, edited: true })
    await expect(service.draft({ ...input, audio: 'forbidden' })).rejects.toThrow('任务参数')
    await expect(service.draft({ taskId, text: taskFixtureDraft })).rejects.toThrow('形式已改变')
    for (const patch of [{ seconds: 241 }, { seconds: 0 }, { model: '' }, { asrText: '...' }, { edited: false }]) await expect(service.draft({ ...input, ...patch })).rejects.toThrow('先录音')
    expect(validTaskEvent({ ...saved, seconds: 241 })).toBe(false)
    expect(validTaskEvent({ ...saved, source: 'other' })).toBe(false)
    expect(JSON.stringify(await store.read())).not.toContain('audio')
  })
  it('marks only confirmed text, with spoken instructions and reference but no raw ASR, recording or source material', async () => {
    const data = await secondRung(), taskId = data.task.taskId, asrText = 'Texte brut inventé à ne jamais transmettre.'
    const connection = { complete: vi.fn(taskMarkConnection.complete) }
    const draft = await service.draft({ taskId, ...spoken(taskFixtureDraft, asrText) })
    const mark = await createTasksService({ ...options, correctionOptions: { connection } }).mark({ taskId })
    expect(mark.version).toBe(draft.version)
    const payload = JSON.parse(connection.complete.mock.calls[0][0].messages[1].content)
    expect(payload.task).toMatchObject({ mode: 'spoken', assessment: expect.stringContaining('不按拼写、标点、大小写扣分') })
    expect(payload.text).toBe(taskFixtureDraft)
    expect(payload.reference.every((r) => Object.keys(r).join() === 'question,answer')).toBe(true)
    for (const forbidden of [asrText, taskFixtureText, 'asrText', 'audio', 'seconds', 'evidence']) expect(JSON.stringify(payload)).not.toContain(forbidden)
    expect((await service.overview()).ladders[0].rungs.at(-1).rung).toBe(3)
  })
  it('does not let a delayed spoken mark complete a newly switched written form', async () => {
    const data = await secondRung(), taskId = data.task.taskId
    await service.draft({ taskId, ...spoken() })
    let release, started
    const ready = new Promise((resolve) => { started = resolve })
    const connection = { complete: async (request) => { started(); await new Promise((resolve) => { release = resolve }); return taskMarkConnection.complete(request) } }
    const result = createTasksService({ ...options, correctionOptions: { connection } }).mark({ taskId })
    const rejected = expect(result).rejects.toThrow('形式已改变')
    await ready; await service.switchForm({ taskId }); release(); await rejected
    expect((await service.open({ ladderId, rung: 2 })).completed).toBeNull()
  })
  it('omits spoken-only task fields for written and non-retell tasks', () => {
    const req = { chunks: [], grammar: { id: 'present', nameZh: '现在时' } }
    const task = { level: 'A1', rung: 2, template: { instruction: '写出要点', length: null } }
    for (const value of [task, { ...task, form: 'written' }, { ...task, rung: 3, form: 'spoken' }]) {
      const payload = taskMarkPayload(value, req, taskFixtureDraft, [])
      expect(payload.task).not.toHaveProperty('mode'); expect(payload.task).not.toHaveProperty('assessment')
    }
  })
})
