// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile, mkdir, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSynthesisFixture, seedCompleted, synthesisIndex, synthesisMainline, synthesisArticleId, synthesisLoader, synthesisConnection, synthesisMark, taskQuestionProvider, taskCheckProvider, taskFixtureDraft } from '../scripts/phase10b/fixture.mjs'
import { response, taskFixtureText } from '../scripts/phase10a/fixture.mjs'
import { createTasksService, taskMarkPayload } from './tasks.mjs'
import { createTaskStore } from './taskStore.mjs'
import { submitMaterialAttempt } from './materialQuestions.mjs'
import { taskReadingCatalogue, selectTaskExam } from './taskMaterials.mjs'
import { correctTask, taskCorrectionErrors, TASK_FORMAT_ERROR } from './taskCorrection.mjs'
import { taskTemplate } from '../src/learn/tasks.mjs'

let root, directory, content, options, service
const ladderId = 'latelier-a1:3'
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-synthesis-test-')); directory = join(root, 'learn'); content = join(root, 'content')
  await createSynthesisFixture(content, directory)
  options = { directory, content, mainline: synthesisMainline(content, directory), catalogue: { literatureRoot: join(content, 'literature'), magazineIndex: synthesisIndex },
    materialOptions: { loadMaterial: synthesisLoader(content), provider: taskQuestionProvider, checkProvider: taskCheckProvider }, correctionOptions: { connection: synthesisConnection } }
  service = createTasksService(options)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
async function answer(task, materialIndex, { all = true, right = false } = {}) {
  const group = await service.questions({ taskId: task.taskId, ...(materialIndex === undefined ? {} : { materialIndex }) })
  let last
  for (const q of all ? group.questions : group.questions.slice(0, -1)) last = await submitMaterialAttempt({ sessionId: `synthesis-${group.groupId}`, groupId: group.groupId, questionId: q.id,
    answer: q.kind === 'rewrite' ? 'Je vais continuer.' : right ? '0' : '1', ...(q.grading === 'self' ? { selfAssessment: 'again' } : {}) }, { directory, content, loadMaterial: synthesisLoader(content) })
  const result = await service.answered({ taskId: task.taskId, attemptId: last.id, ...(materialIndex === undefined ? {} : { materialIndex }) })
  return { group, last, result }
}
async function ready() {
  const view = await service.open({ ladderId, rung: 5 })
  await answer(view.task, 0); await answer(view.task, 1)
  return service.open({ ladderId, rung: 5 })
}

describe('10b synthesis service with isolated authored material', () => {
  it('opens and persists a pair with no AI, and rejects writes until every question in both groups is answered', async () => {
    const provider = { complete: vi.fn(taskQuestionProvider.complete) }, connection = { complete: vi.fn(synthesisConnection.complete) }
    service = createTasksService({ ...options, materialOptions: { ...options.materialOptions, provider }, correctionOptions: { connection } })
    const overview = await service.overview()
    expect(overview.ladders.find((s) => s.id === ladderId).rungs.at(-1).rung).toBe(5)
    expect(overview.ladders.find((s) => s.id === 'c1:1')).toBeTruthy()
    expect(overview.unseenSynthesis).toContain(ladderId)
    const view = await service.open({ ladderId, rung: 5 }), taskId = view.task.taskId
    expect((await service.overview()).unseenSynthesis).not.toContain(ladderId)
    expect(view.task.materials).toHaveLength(2); expect(view.task).not.toHaveProperty('material')
    expect(view.task.materials.map((m) => m.unit)).toEqual(['6', '6'])
    expect(view.writingReady).toBe(false)
    expect(provider.complete).not.toHaveBeenCalled(); expect(connection.complete).not.toHaveBeenCalled()
    for (const method of ['draft', 'check']) await expect(service[method]({ taskId, text: 'essai' })).rejects.toThrow('每一道题')
    await expect(service.mark({ taskId })).rejects.toThrow('每一道题')
    await expect(service.self({ taskId, version: 1, points: [3, 3, 3, 0, 0] })).rejects.toThrow('每一道题')
    await expect(service.questions({ taskId })).rejects.toThrow('材料编号')
    await answer(view.task, 0)
    expect((await service.open({ ladderId, rung: 5 })).writingReady).toBe(false)
    await answer(view.task, 1, { all: false })
    expect((await service.open({ ladderId, rung: 5 })).writingReady).toBe(false)
    const { result } = await answer(view.task, 1)
    expect(result.writingReady).toBe(true)
    const reopened = await createTasksService(options).open({ ladderId, rung: 5 })
    expect(reopened.task.materials).toEqual(view.task.materials)
    expect(reopened.reading.map((r) => [r.score, r.total, r.complete])).toEqual([[0, 5, true], [0, 5, true]])
    expect(reopened.completed).toBeNull()
    expect((await createTaskStore(directory).read()).filter((e) => e.type === 'answered').map((e) => e.materialIndex)).toContain(1)
    expect(connection.complete).not.toHaveBeenCalled()
  })
  it('sends only two labelled question/answer references and checks overlap against both materials locally', async () => {
    const view = await ready(), taskId = view.task.taskId
    const connection = { complete: vi.fn(synthesisConnection.complete) }
    service = createTasksService({ ...options, correctionOptions: { connection } })
    const check = await service.check({ taskId, text: taskFixtureText })
    expect(new Set(check.overlaps.map((r) => r.materialIndex))).toEqual(new Set([0, 1]))
    expect(Object.keys(check.overlaps[0]).sort()).toEqual(['end', 'materialIndex', 'start'])
    expect(JSON.stringify(check)).not.toContain(taskFixtureText)
    expect(connection.complete).not.toHaveBeenCalled()
    await service.draft({ taskId, text: taskFixtureDraft })
    const mark = await service.mark({ taskId })
    const sent = JSON.parse(connection.complete.mock.calls[0][0].messages[1].content)
    expect(Object.keys(sent)).toEqual(['level', 'task', 'criteria', 'reference', 'text'])
    expect(sent.reference.map((r) => r.material)).toEqual(['材料一', '材料二'])
    for (const ref of sent.reference) {
      expect(ref.points).toHaveLength(5)
      for (const point of ref.points) expect(Object.keys(point)).toEqual(['question', 'answer'])
    }
    expect(JSON.stringify(sent)).not.toContain(taskFixtureText)
    expect(JSON.stringify(sent)).not.toContain('evidence')
    expect(JSON.stringify(sent)).not.toContain('À huit heures, Léa')
    expect(mark).toMatchObject({ score: 10, total: 15, provider: 'deepseek', reasoningEffort: 'high' })
    const reopened = await createTasksService(options).open({ ladderId, rung: 5 })
    expect(reopened.completed.method).toBe('ai')
    expect((await service.overview()).ladders.find((s) => s.id === ladderId).rungs.at(-1).completed).toBeTruthy()
    await expect(service.replace({ taskId, materialIndex: 0, reason: 'choose-another' })).rejects.toThrow('已完成')
  })
  it('replaces one or both references, retains the unchanged reading, and invalidates old drafts and scores', async () => {
    const view = await ready(), taskId = view.task.taskId
    const draft = await service.draft({ taskId, text: taskFixtureDraft })
    await service.self({ taskId, version: draft.version, points: [0, 0, 0, 0, 0] })
    const before = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    const changed = await service.replace({ taskId, materialIndex: 0, reason: 'choose-another' })
    expect(changed.task.materials[0]).not.toEqual(view.task.materials[0])
    expect(changed.task.materials[1]).toEqual(view.task.materials[1])
    expect(changed.reading.map((r) => r.complete)).toEqual([false, true])
    expect(changed.drafts).toEqual([]); expect(changed.marks).toEqual([]); expect(changed.writingReady).toBe(false)
    await answer(changed.task, 0)
    await expect(service.self({ taskId, version: draft.version, points: [3, 3, 3, 3, 3] })).rejects.toThrow('先保存')
    const newDraft = await service.draft({ taskId, text: taskFixtureDraft })
    expect(newDraft.version).toBe(draft.version + 1)
    const both = await service.replace({ taskId, materialIndex: 'both', reason: 'choose-another' })
    expect(both.reading.map((r) => r.complete)).toEqual([false, false])
    expect(both.task.materialIndex).toBe('both')
    expect((await readFile(join(directory, 'tasks.jsonl'), 'utf8')).startsWith(before)).toBe(true)
    expect((await createTaskStore(directory).read()).filter((e) => e.type === 'material-replaced').map((e) => e.materialIndex)).toEqual([0, 'both'])
  })
  it('does not count another material, old attempt, or wrong materialIndex and preserves old JSONL rows', async () => {
    const view = await service.open({ ladderId, rung: 5 })
    const { last } = await answer(view.task, 0)
    await expect(service.answered({ taskId: view.task.taskId, attemptId: last.id, materialIndex: 1 })).rejects.toThrow('不一致')
    await expect(service.answered({ taskId: view.task.taskId, attemptId: last.id, materialIndex: 2 })).rejects.toThrow('材料编号')
    const old = await service.open({ ladderId: 'latelier-a1:1', rung: 1 })
    const raw = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    await appendFile(join(directory, 'tasks.jsonl'), 'null\n{"bad":')
    await service.replace({ taskId: old.task.taskId, reason: 'choose-another' })
    expect((await createTaskStore(directory).read()).some((e) => e.taskId === old.task.taskId && e.material?.kind === 'textbook')).toBe(true)
    expect((await readFile(join(directory, 'tasks.jsonl'), 'utf8')).startsWith(raw)).toBe(true)
  })
  it('finishes by self assessment at 60% with no AI request', async () => {
    const view = await ready(), taskId = view.task.taskId
    const draft = await service.draft({ taskId, text: 'Très court.' })
    const mark = await service.self({ taskId, version: draft.version, points: [3, 3, 3, 0, 0] })
    expect(mark).toMatchObject({ score: 9, total: 15, provider: 'self' })
    expect((await service.open({ ladderId, rung: 5 })).completed.method).toBe('self')
  })
  it('does not complete a replacement pair with an AI result that started on the old pair', async () => {
    const view = await ready(), taskId = view.task.taskId
    await service.draft({ taskId, text: taskFixtureDraft })
    let resolveMark, started
    const pending = new Promise((resolve) => { resolveMark = resolve })
    const entering = new Promise((resolve) => { started = resolve })
    service = createTasksService({ ...options, correctionOptions: { connection: { complete: async ({ messages }) => {
      started(); await pending
      return response(synthesisMark(JSON.parse(messages[1].content)))
    } } } })
    const result = service.mark({ taskId }).catch((error) => error)
    await entering
    await service.replace({ taskId, materialIndex: 1, reason: 'choose-another' })
    resolveMark()
    expect((await result).message).toContain('材料已更换')
    const reopened = await service.open({ ladderId, rung: 5 })
    expect(reopened.completed).toBeNull(); expect(reopened.marks).toEqual([])
    expect(reopened.reading.map((r) => r.complete)).toEqual([true, false])
  })
})

describe('10b C1 service and correction', () => {
  it('uses authored long text, C1 questions/attempts, synthèse retelling and essai imitation', async () => {
    const view = await service.open({ ladderId: 'c1:1', rung: 1 })
    expect(view.task.material.id).toBe(synthesisArticleId)
    const { result, group } = await answer(view.task, undefined, { right: true })
    expect(group.level).toBe('C1'); expect(result.passed).toBe(true)
    expect(group.material.truncated).toBe(true)
    const retell = await service.open({ ladderId: 'c1:1', rung: 2 })
    await service.switchForm({ taskId: retell.task.taskId })
    expect(retell.criteria.reduce((n, c) => n + c.maxPoints, 0)).toBe(13)
    const draft = await service.draft({ taskId: retell.task.taskId, text: taskFixtureDraft })
    await expect(service.self({ taskId: retell.task.taskId, version: draft.version, points: [1.25, 3, 3, 2.5, 3] })).rejects.toThrow('档位')
    const mark = await service.mark({ taskId: retell.task.taskId })
    expect(mark).toMatchObject({ score: 13, total: 13 })
    const imitation = await service.open({ ladderId: 'c1:1', rung: 3 })
    expect(imitation.criteria.reduce((n, c) => n + c.maxPoints, 0)).toBe(12)
    const third = await service.draft({ taskId: imitation.task.taskId, text: 'Un texte inventé.' })
    await service.self({ taskId: imitation.task.taskId, version: third.version, points: [1, 3, 3, 0.5, 0] })
    expect((await service.open({ ladderId: 'c1:1', rung: 3 })).completed).toMatchObject({ score: 7.5, total: 12, method: 'self' })
  })
  it('catalogues B2 literature for C1 without changing the A1 single-page prose threshold', async () => {
    const position = await synthesisMainline(content, directory).position()
    expect(position.units.filter((u) => u.complete)).toHaveLength(41)
    const list = await taskReadingCatalogue({ content, stage: { level: 'C1', stage: 2 }, position, books: position.books, ...options.catalogue })
    expect(list.some((m) => m.kind === 'literature' && m.id === 'phase10b-literature')).toBe(true)
    const book = position.books.find((b) => b.id === 'latelier-a1'), path = join(content, 'textbooks/latelier-a1/text/14.json')
    const data = JSON.parse(await readFile(path, 'utf8'))
    data.paragraphs = [{ text: 'mot '.repeat(30), lineIds: [] }]; await writeFile(path, JSON.stringify(data))
    const args = { content, position, books: [book], stage: { level: 'A1', bookId: book.id, units: ['6', '7', '8'] } }
    expect((await taskReadingCatalogue(args)).some((m) => m.pages.length === 2)).toBe(true)
    expect((await taskReadingCatalogue({ ...args, singlePages: true })).some((m) => m.pages.includes(14))).toBe(false)
  })
  it('selects only unused practicable DALF C1 PE and unlocks stage two immediately on synced exam completion', async () => {
    const a1 = JSON.parse(await readFile(join(content, 'exams/delf-a1-sujet-task-fixture/manifest.json'), 'utf8'))
    for (const id of ['delf-c1-invalid', 'dalf-c1-used', 'dalf-c1-unavailable', 'dalf-c1-invented']) {
      const dir = join(content, 'exams', id); await mkdir(dir)
      const data = structuredClone(a1); data.id = id; data.level = 'C1'; data.sourceRef.id = id
      if (id.endsWith('unavailable')) data.sections.pe.practice = false
      await writeFile(join(dir, 'manifest.json'), JSON.stringify(data))
    }
    const history = [{ type: 'section-started', sourceRef: { id: 'dalf-c1-used' } }]
    expect((await selectTaskExam(content, { level: 'C1' }, history, [])).material.id).toBe('dalf-c1-invented')
    await seedCompleted(directory, 'c1:1', 3)
    const result = { started: { sourceRef: { id: 'dalf-c1-invented' }, section: 'pe' }, submitted: true, complete: true, score: 15, total: 25 }
    const exams = { events: async () => history, start: vi.fn(), result: async () => result }
    service = createTasksService({ ...options, exams })
    const view = await service.open({ ladderId: 'c1:1', rung: 4 })
    await service.exam({ taskId: view.task.taskId })
    expect(exams.start).toHaveBeenCalledWith(expect.objectContaining({ timed: true, section: 'pe', sourceRef: { kind: 'exam', id: 'dalf-c1-invented' } }))
    expect((await service.overview()).ladders.map((s) => s.id)).toContain('c1:2')
  })
  it('rejects 1.25, rewrites once, accepts 0.5 increments and retains the fixed prompt', async () => {
    for (const rung of [2, 3, 5]) {
      const req = { chunks: [{ id: 'chunk', fr: 'Avec le sourire' }], grammar: { id: 'grammar', nameZh: '现在时' } }
      const input = taskMarkPayload({ level: 'C1', rung, template: taskTemplate('C1', rung) }, req, taskFixtureDraft, [{ material: '材料一', points: [{ question: 'Quand ?', answer: 'Le matin' }] }])
      const good = synthesisMark(input), bad = structuredClone(good); bad.criteria[1].points = 1.25
      expect(taskCorrectionErrors(bad, input).join()).toContain('0.5')
      const connection = { complete: vi.fn().mockResolvedValueOnce(response(bad)).mockResolvedValueOnce(response(good)) }
      expect(await correctTask(input, { directory, connection, reasoningEffort: 'high' })).toMatchObject({ attempts: 2, rewritten: true })
      expect(connection.complete).toHaveBeenCalledTimes(2)
      expect(input.criteria.every((c) => c.values.includes(0.5))).toBe(true)
      const broken = { complete: vi.fn(async () => response(bad)) }
      await expect(correctTask({ ...input, text: input.text + ' Encore.' }, { directory, connection: broken })).rejects.toThrow(TASK_FORMAT_ERROR)
      expect(broken.complete).toHaveBeenCalledTimes(2)
    }
  })
})
