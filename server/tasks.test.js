// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile, appendFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTaskFixture, taskQuestionProvider, taskCheckProvider, taskMarkConnection, taskExamConnection, taskFixtureDraft, taskFixtureText, taskFixtureArticle, authoredMark, response } from '../scripts/phase10a/fixture.mjs'
import { createTasksService, taskMarkPayload } from './tasks.mjs'
import { createLearnStore } from './learn.mjs'
import { createTaskStore } from './taskStore.mjs'
import { taskReadingCatalogue, selectTaskExam, recordTaskMaterialOpen } from './taskMaterials.mjs'
import { createMainlineStore } from './mainline.mjs'
import { correctTask, taskCorrectionErrors, taskCorrectionKey, TASK_SYSTEM, TASK_FORMAT_ERROR } from './taskCorrection.mjs'
import { taskCriteria, GRIDS } from './exams/grids.mjs'
import { createExamStore } from './exams/store.mjs'
import { prepareMaterial, materialQuestions, submitMaterialAttempt, cleanMaterialCandidates, materialGrading, validateMaterialInput } from './materialQuestions.mjs'
import { TEXTBOOK_CONFIDENCE, readTaskTextbook } from './taskTextbook.mjs'
let root, directory, content, service, options, fixture
const ladderId = 'latelier-a1:1'
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-task-test-')); directory = join(root, 'learn'); content = join(root, 'content')
  fixture = await createTaskFixture(content, directory)
  options = { directory, content, catalogue: { literatureRoot: join(content, 'literature'), magazineIndex: taskFixtureArticle },
    materialOptions: { provider: taskQuestionProvider, checkProvider: taskCheckProvider }, correctionOptions: { connection: taskMarkConnection } }
  service = createTasksService(options)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
async function readComplete() {
  const view = await service.open({ ladderId, rung: 1 }), group = await service.questions({ taskId: view.task.taskId })
  const sessionId = `fixture-${Date.now()}`; let last
  for (const [index, q] of group.questions.entries()) last = await submitMaterialAttempt({ sessionId, groupId: group.groupId, questionId: q.id,
    answer: q.kind === 'rewrite' ? 'Je vais continuer.' : index === 1 ? '1' : '0', ...(q.grading === 'self' ? { selfAssessment: 'understood' } : {}) }, { directory, content })
  const result = await service.answered({ taskId: view.task.taskId, attemptId: last.id })
  return { view, group, last, result }
}

describe('10a textbook integration', () => {
  it('accepts only book and contiguous page references and rejects client source/level/provider', () => {
    const input = { kind: 'textbook', id: 'latelier-a1', pages: [4, 5] }
    expect(validateMaterialInput(input)).toEqual({ ...input, refresh: false })
    for (const field of ['text', 'paragraphs', 'confidence', 'level', 'provider']) expect(() => validateMaterialInput({ ...input, [field]: 'forbidden' })).toThrow('只接受')
    for (const pages of [[], [4, 6], [4, 5, 6], ['4'], [-1]]) expect(() => validateMaterialInput({ ...input, pages })).toThrow()
  })
  it('trusts evidence at 0.9, rejects 0.899 and missing line confidence, and invalidates stale cached auto grades', async () => {
    const input = { kind: 'textbook', id: 'latelier-a1', pages: [4] }, path = join(content, 'textbooks/latelier-a1/text/4.json')
    const raw = JSON.parse(await readFile(path, 'utf8'))
    raw.lines[0].confidence = TEXTBOOK_CONFIDENCE
    await writeFile(path, JSON.stringify(raw))
    const material = await prepareMaterial(input, { content })
    const candidates = await taskQuestionProvider.complete({ messages: [{}, { content: '{"level":"A1"}' }] })
    const question = cleanMaterialCandidates(JSON.parse(candidates.choices[0].message.content), material, 'A1')[0].question
    expect(materialGrading(question, material)).toBe('auto')
    const group = await materialQuestions(input, { directory, content, ...options.materialOptions })
    const q = group.questions[0]
    await submitMaterialAttempt({ groupId: group.groupId, questionId: q.id, sessionId: 'confidence', answer: '0' }, { directory, content })
    raw.lines[0].confidence = 0.899; await writeFile(path, JSON.stringify(raw))
    expect(materialGrading(question, await prepareMaterial(input, { content }))).toBe('self')
    await expect(submitMaterialAttempt({ groupId: group.groupId, questionId: q.id, sessionId: 'changed', answer: '0' }, { directory, content })).rejects.toThrow('改变')
    delete raw.lines[0].confidence; await writeFile(path, JSON.stringify(raw))
    expect(materialGrading(question, await prepareMaterial(input, { content }))).toBe('self')
    const source = await readTaskTextbook(input, content)
    expect(source.pages[0].wordCount).toBeGreaterThanOrEqual(40)
  })
  it('checks every evidence line and does not trust confidence on an unrelated line', async () => {
    const input = { kind: 'textbook', id: 'latelier-a1', pages: [4] }, path = join(content, 'textbooks/latelier-a1/text/4.json')
    await writeFile(path, JSON.stringify({ paragraphs: [{ text: 'Une phrase sûre. Une seconde phrase.', lineIds: ['a', 'b'] }], lines: [{ id: 'a', text: 'Une phrase sûre.', confidence: 0.9 }, { id: 'b', text: 'Une seconde phrase.', confidence: 0.89 }] }))
    const material = await prepareMaterial(input, { content })
    expect(materialGrading({ kind: 'comprehension', position: { start: 0, end: 15 } }, material)).toBe('auto')
    expect(materialGrading({ kind: 'comprehension', position: { start: 0, end: material.text.length } }, material)).toBe('self')
  })
  it('catalogues only the current/learned stage and skips later units without reading their text', async () => {
    const position = await createMainlineStore({ directory, content }).position()
    expect(position.current.unit).toBe('1'); expect(position.units[0].complete).toBe(true)
    const candidates = await taskReadingCatalogue({ content, stage: { bookId: 'latelier-a1', level: 'A1', units: ['0', '1', '2'] }, position, books: position.books })
    expect(new Set(candidates.map((c) => c.unit))).toEqual(new Set(['0', '1']))
    // Completed unit 0 (already read) comes before the unit in progress: tasks re-use studied pages.
    expect((await service.open({ ladderId, rung: 1 })).task.material.pages).toEqual([2])
  })
})

describe('10a service lifecycle and persistence', () => {
  it('does no AI on overview/open/check; assigns once under concurrency, rejects skipped rungs and marks seen', async () => {
    const provider = { complete: vi.fn(taskQuestionProvider.complete) }, connection = { complete: vi.fn(taskMarkConnection.complete) }
    const s = createTasksService({ ...options, materialOptions: { ...options.materialOptions, provider }, correctionOptions: { connection } })
    expect((await s.overview()).unseen).toEqual([ladderId])
    await expect(s.open({ ladderId, rung: 2 })).rejects.toThrow('先完成')
    const [a, b] = await Promise.all([s.open({ ladderId, rung: 1 }), s.open({ ladderId, rung: 1 })])
    expect(a.task.taskId).toBe(b.task.taskId); expect(a.task.requirements).toEqual(b.task.requirements)
    expect(JSON.stringify(a)).not.toContain(taskFixtureText)
    expect(a.task.hints).toHaveLength(2); expect(a.task.hints.every((h) => !Object.hasOwn(h, 'fr'))).toBe(true)
    expect((await s.overview()).unseen).toEqual([])
    expect(provider.complete).not.toHaveBeenCalled(); expect(connection.complete).not.toHaveBeenCalled()
    const data = await readFile(join(directory, 'tasks.jsonl'), 'utf8')
    expect(data.trim().split('\n')).toHaveLength(1)
    expect(data).not.toContain('spreads'); expect(data).not.toContain(taskFixtureText)
    expect((await createTasksService(options).open({ ladderId, rung: 1 })).task.requirements).toEqual(a.task.requirements)
  })
  it('reads real material attempts, completes at 4/5 and keeps every draft/mark/choice without changing old records', async () => {
    const before = await readFile(join(directory, 'attempts.jsonl'), 'utf8')
    const { view, result } = await readComplete()
    expect(result).toMatchObject({ score: 4, total: 5, passed: true })
    expect((await service.overview()).ladders[0].rungs.map((r) => r.rung)).toEqual([1, 2])
    const second = await service.open({ ladderId, rung: 2 })
    await service.switchForm({ taskId: second.task.taskId })
    expect(second.task.material).toEqual(view.task.material)
    const check = await service.check({ taskId: second.task.taskId, text: taskFixtureDraft })
    expect(check).toMatchObject({ sentences: 3, lengthOk: true })
    const draft = await service.draft({ taskId: second.task.taskId, text: taskFixtureDraft })
    expect(draft.version).toBe(1)
    const mark = await service.mark({ taskId: second.task.taskId })
    expect(mark).toMatchObject({ provider: 'deepseek', reasoningEffort: 'high', score: 10, total: 15 })
    await service.choice({ taskId: second.task.taskId, markId: mark.markId, index: 0, accepted: true })
    await service.choice({ taskId: second.task.taskId, markId: mark.markId, index: 1, accepted: false })
    const more = await service.draft({ taskId: second.task.taskId, text: taskFixtureDraft + ' Merci.' })
    expect(more.version).toBe(2)
    const reopened = await createTasksService(options).open({ ladderId, rung: 2 })
    expect(reopened.completed.method).toBe('ai'); expect(reopened.drafts).toHaveLength(2); expect(reopened.choices.map((c) => c.accepted)).toEqual([true, false])
    expect(await readFile(join(directory, 'attempts.jsonl'), 'utf8')).toBe(before)
    const third = await service.open({ ladderId, rung: 3 }), thirdDraft = await service.draft({ taskId: third.task.taskId, text: 'Texte court.' })
    await expect(service.self({ taskId: third.task.taskId, version: thirdDraft.version, points: [1, 2, 2, 2, 2] })).rejects.toThrow('档位')
    await service.self({ taskId: third.task.taskId, version: thirdDraft.version, points: [3, 3, 3, 0, 0] })
    expect((await service.open({ ladderId, rung: 3 })).completed).toMatchObject({ method: 'self', score: 9, total: 15 })
    expect((await service.overview()).ladders[0].rungs).toHaveLength(4)
  })
  it('a redo mark uses the service saved in settings, not one named by the request', async () => {
    await readComplete()
    const second = await service.open({ ladderId, rung: 2 })
    await service.switchForm({ taskId: second.task.taskId })
    await service.draft({ taskId: second.task.taskId, text: taskFixtureDraft })
    const learn = createLearnStore(directory)
    await learn.saveSettings({ ...(await learn.settings()), generationService: 'deepseek' })
    const fetch = vi.fn(async (_path, _credential, init) => ({ json: async () => taskMarkConnection.complete(JSON.parse(init.body)) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], fetch }
    const flash = { complete: vi.fn(taskMarkConnection.complete) }
    const s = createTasksService({ ...options, correctionOptions: { connection: flash, generationDeps } })
    const first = await s.mark({ taskId: second.task.taskId })
    expect(first).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash' })
    const redo = await s.mark({ taskId: second.task.taskId }, { redo: true, provider: 'codex' })
    expect(redo).toMatchObject({ provider: 'deepseek', model: 'deepseek-v4-pro' })
    expect(redo.cacheKey).not.toBe(first.cacheKey)
    expect(flash.complete).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce()
    expect((await s.open({ ladderId, rung: 2 })).marks.map((m) => [m.provider, m.model])).toEqual([['deepseek', 'deepseek-flash'], ['deepseek', 'deepseek-v4-pro']])
  })
  it('replaces only unfinished reading material, preserves requirements, and ignores unrelated attempts', async () => {
    const view = await service.open({ ladderId, rung: 1 })
    const next = await service.replace({ taskId: view.task.taskId, reason: 'choose-another' })
    expect(next.task.material.pages).toEqual([3]); expect(next.task.requirements).toEqual(view.task.requirements)
    expect((await createTaskStore(directory).read()).map((e) => e.type)).toEqual(['assigned', 'material-replaced'])
    await expect(service.answered({ taskId: next.task.taskId, attemptId: 'not-saved' })).rejects.toThrow('不属于')
    // Then the unit in progress, then nothing left: every page of the stage's studied units has been used.
    expect((await service.replace({ taskId: view.task.taskId, reason: 'too-few-auto' })).task.material.pages).toEqual([4])
    expect((await service.replace({ taskId: view.task.taskId, reason: 'too-few-auto' })).task.material.pages).toEqual([5])
    expect((await service.replace({ taskId: view.task.taskId, reason: 'too-few-auto' })).reason).toContain('没有')
  })
  it('rejects arbitrary mark payloads and source sent by the client', async () => {
    for (const method of ['open', 'questions', 'mark', 'check', 'self']) await expect(service[method]({ taskId: 'x', text: 'source', material: { text: taskFixtureText } })).rejects.toThrow('任务参数')
  })
  it('starts a timed existing exam, reads its AI result and persists a linked completion', async () => {
    await readComplete()
    for (const rung of [2, 3]) {
      const view = await service.open({ ladderId, rung })
      if (rung === 2) await service.switchForm({ taskId: view.task.taskId })
      const draft = await service.draft({ taskId: view.task.taskId, text: taskFixtureDraft })
      await service.self({ taskId: view.task.taskId, version: draft.version, points: [3, 3, 3, 0, 0] })
    }
    const view = await service.open({ ladderId, rung: 4 }), launch = await service.exam({ taskId: view.task.taskId })
    const exams = createExamStore({ directory, content, aiOptions: { connection: taskExamConnection } })
    expect((await exams.result(launch.activityId)).started.timed).toBe(true)
    const result = await exams.submit({ activityId: launch.activityId, answers: {} })
    expect(result.submitted).toBe(true)
    await exams.writingEstimate({ activityId: launch.activityId })
    expect((await service.overview()).ladders[0].rungs[3].completed).toMatchObject({ method: 'ai', score: 20, total: 25 })
    expect((await service.open({ ladderId, rung: 4 })).completed).toMatchObject({ method: 'ai', score: 20, total: 25, activityId: launch.activityId })
    expect((await selectTaskExam(content, { level: 'A1' }, await exams.events(), [])).reason).toContain('没有')
  })
  it('skips corrupt task rows, keeps old profiles usable and appends after a truncated final line', async () => {
    expect((await createLearnStore(directory).records()).tasks).toEqual([])
    const view = await service.open({ ladderId, rung: 1 }), path = join(directory, 'tasks.jsonl'), before = await readFile(path, 'utf8')
    await appendFile(path, 'null\n{}\n{"type":"draft"}\n{"broken"')
    expect((await createLearnStore(directory).records()).tasks).toHaveLength(1)
    await service.replace({ taskId: view.task.taskId, reason: 'choose-another' })
    expect((await readFile(path, 'utf8')).startsWith(before)).toBe(true)
    expect((await createLearnStore(directory).records()).tasks).toHaveLength(2)
  })
  it('appends article-open references once per day without source text or changing earlier history', async () => {
    await Promise.all([recordTaskMaterialOpen(directory, 'article-task-fixture'), recordTaskMaterialOpen(directory, 'article-task-fixture')])
    const raw = await readFile(join(directory, 'material-usage.jsonl'), 'utf8')
    expect(raw.trim().split('\n')).toHaveLength(1)
    expect(JSON.parse(raw)).toMatchObject({ type: 'opened', kind: 'magazine', id: 'article-task-fixture' })
    expect(raw).not.toContain(taskFixtureText)
  })
})

describe('10a correction privacy and strict validation', () => {
  const req = { chunks: [{ id: 'chunk', fr: 'avoir tendance à' }], grammar: { id: 'grammar', nameZh: '现在时' } }
  const task = { level: 'A1', rung: 2, template: { instruction: '写出要点', length: { unit: 'sentences', min: 3, max: 3 } } }
  const payload = () => taskMarkPayload(task, req, taskFixtureDraft, [{ question: 'Quelle couleur ?', answer: 'Bleue' }])
  it('keeps the approved prompt exact and shares the official 2023 grids, including A2 fallback', async () => {
    const spec = await readFile(new URL('../docs/tasks/phase10a-stepped-tasks.md', import.meta.url), 'utf8')
    expect(TASK_SYSTEM).toBe(spec.split('```text\n')[1].split('\n```')[0])
    expect(taskCriteria('A2')).toEqual(taskCriteria('A1'))
    expect(taskCriteria('B1').map((c) => ({ nameFr: c.nameFr, max: c.maxPoints, values: c.values }))).toEqual(GRIDS.find((g) => g.id === 'b1-b2-2023').exercises[0].criteria)
  })
  it('sends only saved task, grid, draft and question/answer reference; never original source/evidence', async () => {
    await readComplete(); const view = await service.open({ ladderId, rung: 2 })
    await service.switchForm({ taskId: view.task.taskId })
    const draft = await service.draft({ taskId: view.task.taskId, text: taskFixtureDraft })
    const connection = { complete: vi.fn(taskMarkConnection.complete) }
    expect(draft.version).toBe(1)
    await createTasksService({ ...options, correctionOptions: { connection } }).mark({ taskId: view.task.taskId })
    const sent = JSON.parse(connection.complete.mock.calls[0][0].messages[1].content)
    expect(Object.keys(sent)).toEqual(['level', 'task', 'criteria', 'reference', 'text'])
    expect(sent.reference).toHaveLength(5); expect(Object.keys(sent.reference[0])).toEqual(['question', 'answer'])
    expect(JSON.stringify(sent)).not.toContain(taskFixtureText); expect(JSON.stringify(sent)).not.toContain('evidence')
    expect(taskMarkPayload({ ...task, rung: 3 }, req, taskFixtureDraft, ['ignored'])).not.toHaveProperty('reference')
  })
  it('rewrites an invalid score once; caches only valid outputs and includes provider/effort in keys', async () => {
    const input = payload(), good = authoredMark(input), bad = structuredClone(good)
    bad.criteria[0].points = 1
    expect(taskCorrectionErrors(bad, input).join()).toContain('档位')
    const connection = { complete: vi.fn().mockResolvedValueOnce(response(bad)).mockResolvedValueOnce(response(good)) }
    const setup = { directory, connection, redo: true, service: 'codex', reasoningEffort: 'high' }
    const output = await correctTask(input, setup)
    expect(output).toMatchObject({ attempts: 2, rewritten: true, model: 'gpt-6-astra' })
    expect(connection.complete).toHaveBeenCalledTimes(2)
    expect((await correctTask(input, setup)).cached).toBe(true)
    expect(connection.complete).toHaveBeenCalledTimes(2)
    expect(taskCorrectionKey(input, { provider: 'codex', model: 'gpt-6-astra', reasoningEffort: 'high' })).not.toBe(taskCorrectionKey(input, { provider: 'codex', model: 'gpt-6-astra', reasoningEffort: 'low' }))
    const broken = { complete: vi.fn(async () => response(bad)) }
    await expect(correctTask({ ...input, text: input.text + ' Bonjour.' }, { ...setup, connection: broken })).rejects.toThrow(TASK_FORMAT_ERROR)
    expect(broken.complete).toHaveBeenCalledTimes(2)
    const fakeQuote = structuredClone(good); fakeQuote.corrections[0].original = 'absent-source'
    expect(taskCorrectionErrors(fakeQuote, input).join()).toContain('稿子')
  })
  it('a redo follows the chosen service: Codex keeps its key, DeepSeek drafts apart from flash, Claude and missing models refuse', async () => {
    const input = payload(), good = authoredMark(input)
    const codex = { complete: vi.fn(async () => response(good)) }
    const viaCodex = await correctTask(input, { directory, connection: codex, redo: true, service: 'codex', reasoningEffort: 'high' })
    expect(viaCodex).toMatchObject({ provider: 'codex', model: 'gpt-6-astra', cacheKey: taskCorrectionKey(input, { provider: 'codex', model: 'gpt-6-astra', reasoningEffort: 'high' }) })
    expect(codex.complete.mock.calls[0][0]).toEqual({ model: 'gpt-6-astra', messages: expect.any(Array) })
    const flash = { complete: vi.fn(async () => response(good)) }
    const first = await correctTask(input, { directory, connection: flash, reasoningEffort: 'high' })
    expect(first).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash' })
    expect(flash.complete.mock.calls[0][0]).toMatchObject({ model: 'deepseek-flash', reasoning_effort: 'high' })
    const fetch = vi.fn(async () => ({ json: async () => response(good) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-reasoner'], fetch }
    const unused = { complete: vi.fn() }
    const redo = await correctTask(input, { directory, connection: unused, generationDeps, redo: true, service: 'deepseek', reasoningEffort: 'high' })
    expect(redo).toMatchObject({ provider: 'deepseek', model: 'deepseek-reasoner', cached: false })
    expect(redo.cacheKey).not.toBe(first.cacheKey)
    expect(JSON.parse(fetch.mock.calls[0][2].body)).toMatchObject({ model: 'deepseek-reasoner', thinking: { type: 'enabled' }, max_tokens: 16000 })
    expect((await correctTask(input, { directory, generationDeps, redo: true, service: 'deepseek', reasoningEffort: 'high' })).cached).toBe(true)
    expect(fetch).toHaveBeenCalledOnce(); expect(unused.complete).not.toHaveBeenCalled()
    const noDraft = { ...generationDeps, listModels: async () => ['deepseek-flash'], fetch: vi.fn() }
    await expect(correctTask(input, { directory, connection: unused, generationDeps: noDraft, redo: true, service: 'deepseek' })).rejects.toThrow('没有可用的起草模型')
    await expect(correctTask(input, { directory, connection: unused, generationDeps: { claude: { readKey: async () => null } }, redo: true, service: 'claude' })).rejects.toMatchObject({ message: expect.stringContaining('还没有 Claude 密钥'), statusCode: 503 })
    expect(noDraft.fetch).not.toHaveBeenCalled(); expect(unused.complete).not.toHaveBeenCalled()
    await expect(correctTask(input, { directory, redo: true, service: 'other' })).rejects.toThrow('AI 服务无效')
  })
})
