// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { Readable, Writable } from 'node:stream'
import { createExamRoutes } from './index.mjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordingForTranscription } from './recording.mjs'
import { parseFloat32Wave } from '../transcription.mjs'
import { estimateErrors, estimateKey, oralErrors, runExamAI } from './ai.mjs'
import { officialCriteria } from './grids.mjs'
import { createExamStore } from './store.mjs'
import { publicExam, gradingItems } from './content.mjs'
import { mockFixtureManifest } from '../../scripts/content/exams/mock-fixture.mjs'
import { compareSamples, comparisonReport } from '../../scripts/content/exams/ai-estimate-compare.mjs'
import { textCoverageReport } from '../../scripts/content/exams/ai-text-report.mjs'
import { pageText, rubricSections, borrowRubrics } from '../../scripts/content/exams/production-text.mjs'

// Entirely authored fixtures; every model/transcription call is an injected stand-in.
const estimate = (items) => ({ exercises: items.map((i) => ({ itemId: i.itemId, exercise: i.exercise, maxPoints: i.points,
  // At least three rubric items for an exercise of 5 points or more; names come from the rubric text below.
  criteria: [{ nameFr: 'Clarté inventée', nameZh: '自编清晰度', maxPoints: i.points - 2, points: 4, reasonZh: '文中 « Bonjour » 可以明确开场。' },
    { nameFr: 'Détails inventés', nameZh: '自编细节', maxPoints: 1, points: 0, reasonZh: '还没有具体细节。' },
    { nameFr: 'Cohérence inventée', nameZh: '自编连贯', maxPoints: 1, points: 0, reasonZh: '句子之间缺少连接。' }], adviceZh: '请补一个具体细节。' })) })
const oral = () => ({ coverage: { coveredZh: ['有开场'], missingZh: ['缺少细节'] }, structureZh: '开场后可以展开，再总结。', improvements: [1, 2, 3].map((i) => ({ adviceZh: `补充细节 ${i}`, exampleFr: `Voici mon idée ${i}.` })) })
const reply = (value) => ({ choices: [{ message: { content: JSON.stringify(value) } }] })
let root, directory, content, manifest, store, connection
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'exam-ai-test-')); directory = join(root, 'learn'); content = join(root, 'content')
  manifest = mockFixtureManifest()
  for (const code of ['pe', 'po']) Object.assign(manifest.sections[code], { practice: true, promptText: 'Une consigne entièrement inventée.', rubricText: 'Une grille entièrement inventée : Clarté inventée, Détails inventés, Cohérence inventée.', rubricSource: manifest.id })
  await mkdir(join(content, 'exams', manifest.id), { recursive: true })
  await writeFile(join(content, 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
  connection = { complete: vi.fn(async () => reply(estimate(gradingItems(manifest, 'pe')))) }
  store = createExamStore({ directory, content, aiOptions: { connection }, transcribe: vi.fn(async () => ({ text: 'Bonjour original.', modelId: 'whisper-fixture', truncated: false })) })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
async function begin(code, id = code) {
  await store.start({ activityId: id, sessionId: id, sourceRef: manifest.sourceRef, section: code, timed: false })
  if (code === 'po') await store.oralExam({ activityId: id })
  return id
}
async function finish(code, id = code) {
  await begin(code, id)
  await store.submit({ activityId: id, answers: Object.fromEntries(gradingItems(manifest, code).map((i) => [i.itemId, 'Bonjour inventé.'])) })
}
function input() { return { kind: 'writing', provider: 'deepseek', reasoningEffort: 'low', examId: manifest.id, level: 'A1', items: gradingItems(manifest, 'pe').map(({ itemId, exercise, points }) => ({ itemId, exercise, points })), promptText: manifest.sections.pe.promptText, rubricText: manifest.sections.pe.rubricText, responses: { essay: 'Bonjour.' } } }
function wav() { const bytes = Buffer.alloc(46); bytes.write('RIFF'); bytes.write('WAVE', 8); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(16000, 24); bytes.writeUInt16LE(16, 34); bytes.writeUInt32LE(2, 40); return bytes }

describe('生产项文字与公开边界', () => {
  it('文字层按页保留；空白、扫描和部分扫描不提供不完整原文', () => {
    expect(pageText([{ text: 'Inventé A', hasText: true }, { text: 'Inventé B', hasText: true }])).toBe('Inventé A\n\nInventé B')
    expect(pageText([{ text: '', hasText: false }])).toBeNull()
    expect(pageText([{ text: 'A', hasText: true }, { text: '', hasText: false }])).toBeNull()
    const scoped = rubricSections([{ name: 'grille.pdf', pages: [{ text: 'Production écrite\nClarté inventée', number: 1 }, { text: 'Suite inventée', number: 2 }, { text: 'Production orale\nÉchange inventé', number: 3 }] }])
    expect(scoped.pe).toHaveLength(2); expect(scoped.po).toHaveLength(1)
  })
  it('评分表来源只给人能读的样题标题，不靠内部 id', () => {
    const own = publicExam(manifest).sections.pe
    expect(own).toMatchObject({ rubricSource: manifest.id, rubricSourceTitle: manifest.title })
    const borrowed = structuredClone(manifest); borrowed.sections.pe.rubricSource = 'authored-donor'
    expect(publicExam(borrowed, new Map([['authored-donor', 'Sujet inventé 2']])).sections.pe.rubricSourceTitle).toBe('Sujet inventé 2')
    expect(publicExam(borrowed).sections.pe.rubricSourceTitle).toBeNull()
  })
  it('自己的答案页只写「voir grille」时，保留原文并在后面补上同级评分表，只补一次', async () => {
    const donor = structuredClone(manifest); donor.id = 'delf-a1-grilles-tp'; donor.category = 'materials'
    donor.sections.pe.rubricText = 'Grille inventée : Cohérence inventée, Lexique inventé.'; donor.sections.pe.rubricPages = [{ file: 'grille.pdf', number: 1, image: 'pages/g.png' }]
    manifest.sections.pe.rubricText = 'EXERCICE 1 Prénom : 1 point. EXERCICE 2 Voir grille d’évaluation.'
    manifest.sections.pe.rubricPages = [{ file: 'corrige.pdf', number: 3, image: 'pages/c.png' }]
    await borrowRubrics([manifest, donor], content)
    expect(manifest.sections.pe.rubricText).toBe('EXERCICE 1 Prénom : 1 point. EXERCICE 2 Voir grille d’évaluation.\n\nGrille inventée : Cohérence inventée, Lexique inventé.')
    expect(manifest.sections.pe).toMatchObject({ rubricSource: manifest.id, rubricSupplement: donor.id })
    expect(manifest.sections.pe.rubricPages.map((page) => page.examId)).toEqual([undefined, donor.id])
    await borrowRubrics([manifest, donor], content)
    expect(manifest.sections.pe.rubricText.match(/Grille inventée/gu)).toHaveLength(1)
    expect(manifest.sections.pe.rubricPages).toHaveLength(2)
  })
  it('只借同等级同对象材料，自己的扫描表不替换，来源及图片引用保留', async () => {
    const donor = structuredClone(manifest); donor.id = 'delf-a1-grilles-tp'; donor.category = 'materials'; donor.sections.pe.rubricPages = [{ file: 'invented.pdf', number: 2, image: 'pages/a.png' }]
    const wrong = structuredClone(donor); wrong.id = 'delf-a2-grilles-tp'; wrong.level = 'A2'
    manifest.sections.pe.rubricText = null; manifest.sections.pe.rubricSource = null
    manifest.sections.po.rubricPages = [{ file: 'scan.pdf', number: 1, image: null }]; manifest.sections.po.rubricText = null
    await borrowRubrics([manifest, wrong], content); expect(manifest.sections.pe.rubricText).toBeNull()
    await borrowRubrics([manifest, donor], content)
    expect(manifest.sections.pe.rubricSource).toBe(donor.id)
    expect(manifest.sections.pe.rubricPages[0].examId).toBe(donor.id)
    expect(manifest.sections.po.rubricText).toBeNull()
    const data = publicExam(manifest)
    expect(data.sections.pe).toMatchObject({ hasPromptText: true, hasRubricText: true, rubricSource: donor.id })
    for (const text of [manifest.sections.pe.promptText, manifest.sections.pe.rubricText]) expect(JSON.stringify(data)).not.toContain(text)
    expect(data.sections.pe).not.toHaveProperty('promptText'); expect(data.sections.pe).not.toHaveProperty('rubricText')
  })
})
describe('严格校验、重写与缓存', () => {
  it.each(['exercise', 'total', 'overflow', 'step', 'reason', 'extra'])('拒绝错误：%s', (kind) => {
    const items = gradingItems(manifest, 'pe'), value = estimate(items), ex = value.exercises[0], c = ex.criteria[0]
    if (kind === 'exercise') ex.exercise = '99'
    if (kind === 'total') c.maxPoints = 20
    if (kind === 'overflow') c.points = 11
    if (kind === 'step') c.points = 2.3
    if (kind === 'reason') c.reasonZh = ' '
    if (kind === 'extra') c.score = 3
    expect(estimateErrors(value, items).length).toBeGreaterThan(0)
  })
  it('5 分以上的练习不能合并成一项；评分项名须取自评分表或题目', () => {
    const items = gradingItems(manifest, 'pe'), source = manifest.sections.pe.rubricText
    expect(estimateErrors(estimate(items), items, source)).toEqual([])
    // A whole rubric folded into one item (the real comparison saw 0/15 this way).
    const folded = estimate(items); folded.exercises[0].criteria = [{ ...folded.exercises[0].criteria[0], maxPoints: items[0].points }]
    expect(estimateErrors(folded, items, source)).toContain('满分 5 分及以上的练习须按评分表分成至少 3 项，不能合并成一项')
    // A slightly reworded rubric name passes; an invented one does not.
    const reworded = estimate(items); reworded.exercises[0].criteria[0].nameFr = 'La clarté inventée'
    expect(estimateErrors(reworded, items, source)).toEqual([])
    const invented = estimate(items); invented.exercises[0].criteria[0].nameFr = 'Originalité du vocabulaire'
    expect(estimateErrors(invented, items, source)).toContain('评分项法语名须取自评分表或题目原文')
  })
  it('已收录的官方评分表按等级、标志项名和练习分值匹配，儿童版和分值不符时不套用', () => {
    const a1 = [{ itemId: 'ex1', exercise: '1', points: 10 }, { itemId: 'ex2', exercise: '2', points: 15 }]
    const rubric = 'Grille inventée. Capacité à informer et / ou à décrire.'
    const found = officialCriteria({ level: 'A1', examId: 'delf-a1-sujet-9-tp', rubricText: rubric, items: a1 })
    expect(found.grid).toBe('a1-2010')
    expect(found.criteria.ex1).toBeUndefined()
    expect(found.criteria.ex2.map((c) => c.max)).toEqual([2, 2, 4, 3, 3, 1])
    expect(officialCriteria({ level: 'A1', examId: 'delf-a1-sujet-9-prim', rubricText: rubric, items: a1 })).toBeNull()
    expect(officialCriteria({ level: 'A1', examId: 'delf-a1-sujet-9-tp', rubricText: rubric, items: [{ itemId: 'all', exercise: '整项', points: 25 }] })).toBeNull()
    const current = officialCriteria({ level: 'B2', examId: 'delf-b2-sujet-9-tp', rubricText: 'Réalisation de la tâche ; Adéquation sociolinguistique', items: [{ itemId: 'all', exercise: '整项', points: 25 }] })
    expect(current.grid).toBe('b1-b2-2023'); expect(current.criteria.all.every((c) => c.max === 5 && c.values.join() === '0,1,3,5')).toBe(true)
  })
  it('套用官方评分表时，项数、顺序名称、各项满分和档位都要照表', () => {
    const items = [{ itemId: 'all', exercise: '整项', points: 25 }]
    const fixed = officialCriteria({ level: 'B1', examId: 'delf-b1-sujet-9-tp', rubricText: 'Réalisation de la tâche, Adéquation sociolinguistique', items }).criteria
    const value = () => ({ exercises: [{ itemId: 'all', exercise: '整项', maxPoints: 25, adviceZh: '多举一个例子。',
      criteria: fixed.all.map((c) => ({ nameFr: c.nameFr, nameZh: '项', maxPoints: 5, points: 3, reasonZh: '引用 « exemple »。' })) }] })
    expect(estimateErrors(value(), items, '', fixed)).toEqual([])
    const step = value(); step.exercises[0].criteria[0].points = 2.5
    expect(estimateErrors(step, items, '', fixed)).toContain('给分只能取官方评分表中的档位')
    const order = value(); [order.exercises[0].criteria[0], order.exercises[0].criteria[3]] = [order.exercises[0].criteria[3], order.exercises[0].criteria[0]]
    expect(estimateErrors(order, items, '', fixed)).toContain('评分项须按官方评分表的顺序和名称')
    const fewer = value(); fewer.exercises[0].criteria.pop(); fewer.exercises[0].criteria[0].maxPoints = 10
    expect(estimateErrors(fewer, items, '', fixed)).toContain('该练习须按官方评分表逐项给分，共 5 项')
    const weights = value(); weights.exercises[0].criteria[0].maxPoints = 6; weights.exercises[0].criteria[1].maxPoints = 4
    expect(estimateErrors(weights, items, '', fixed)).toContain('各项满分须与官方评分表一致')
  })
  it('缺少整项元数据时按整项 25 分，不猜分配', () => {
    manifest.sections.pe.exercises = []
    const items = gradingItems(manifest, 'pe')
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ exercise: '整项', points: 25 })
    expect(estimateErrors(estimate(items), items)).toEqual([])
  })
  it('仅重写一次，通过后缓存；每个输入边界改变都换缓存键', async () => {
    connection.complete.mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply(estimate(input().items)))
    const result = await runExamAI(input(), { directory, connection })
    expect(result).toMatchObject({ attempts: 2, rewritten: true, cached: false })
    expect((await runExamAI(input(), { directory, connection })).cached).toBe(true)
    expect(connection.complete).toHaveBeenCalledTimes(2)
    for (const key of ['provider', 'examId', 'promptText', 'rubricText', 'responses', 'reasoningEffort']) expect(estimateKey({ ...input(), [key]: 'different' })).not.toBe(estimateKey(input()))
  })
  it('Claude 再估一次带上设置里的推理强度（ultra 按 max 发），缓存键和记录写实际发送的强度', async () => {
    const sent = []
    const client = { messages: { stream: (params) => { sent.push(params)
      return { finalMessage: async () => ({ model: params.model, stop_reason: 'end_turn', content: [{ type: 'text', text: reply(estimate(input().items)).choices[0].message.content }] }) } } } }
    const generationDeps = { claude: { readKey: async () => 'test-key-not-real', createClient: () => client } }
    const redo = await runExamAI({ ...input(), provider: 'claude', redo: true, reasoningEffort: 'ultra' }, { directory, connection, generationDeps })
    expect(sent[0].output_config).toMatchObject({ effort: 'max' })
    expect(redo).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'max' })
    expect(redo.cacheKey).toBe(estimateKey({ ...input(), provider: 'claude', model: 'claude-opus-5-5', reasoningEffort: 'max' }))
    const plain = await runExamAI({ ...input(), provider: 'claude', redo: true, reasoningEffort: undefined }, { directory, connection, generationDeps })
    expect(sent[1].output_config).not.toHaveProperty('effort')
    expect(plain).toMatchObject({ reasoningEffort: 'default' })
  })
  it('再估一次跟随所选服务：Codex 键不变；DeepSeek 用起草模型、键与首次不同；Claude 与缺起草模型都报错不回退', async () => {
    const codex = await runExamAI({ ...input(), provider: 'codex', redo: true }, { directory, connection })
    expect(codex.cacheKey).toBe(estimateKey({ ...input(), provider: 'codex', model: 'gpt-6-astra' }))
    expect(connection.complete.mock.calls[0][0]).toEqual({ model: 'gpt-6-astra', messages: expect.any(Array) })
    expect((await runExamAI({ ...input(), provider: 'codex' }, { directory, connection })).cached).toBe(true)
    const first = await runExamAI(input(), { directory, connection })
    expect(first).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash' })
    const calls = connection.complete.mock.calls.length
    const fetch = vi.fn(async () => ({ json: async () => reply(estimate(input().items)) }))
    const generationDeps = { getCredential: async () => ({ key: 'test-only', source: 'test' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], fetch }
    const redo = await runExamAI({ ...input(), provider: 'deepseek', redo: true }, { directory, connection, generationDeps })
    expect(redo).toMatchObject({ provider: 'deepseek', model: 'deepseek-v4-pro', cached: false })
    expect(redo.cacheKey).not.toBe(first.cacheKey)
    expect(JSON.parse(fetch.mock.calls[0][2].body)).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'enabled' }, max_tokens: 16000 })
    expect((await runExamAI({ ...input(), provider: 'deepseek', redo: true }, { directory, connection, generationDeps })).cached).toBe(true)
    expect(fetch).toHaveBeenCalledOnce(); expect(connection.complete).toHaveBeenCalledTimes(calls)
    const noDraft = { ...generationDeps, listModels: async () => ['deepseek-flash'] }
    await expect(runExamAI({ ...input(), responses: 'Autre.', provider: 'deepseek', redo: true }, { directory, connection, generationDeps: noDraft })).rejects.toThrow('没有可用的起草模型')
    await expect(runExamAI({ ...input(), provider: 'claude', redo: true }, { directory, connection, generationDeps: { claude: { readKey: async () => null } } })).rejects.toMatchObject({ message: expect.stringContaining('还没有 Claude 密钥'), statusCode: 503 })
    expect(fetch).toHaveBeenCalledOnce(); expect(connection.complete).toHaveBeenCalledTimes(calls)
    await expect(runExamAI({ ...input(), provider: 'claude' }, { connection })).rejects.toThrow('来源无效')
  })
  it('JSON 错误也重写；第二次仍错不返回半成品或缓存', async () => {
    connection.complete.mockResolvedValue({ choices: [{ message: { content: '{' } }] })
    await expect(runExamAI(input(), { directory, connection })).rejects.toThrow('AI 估分格式不对')
    expect(connection.complete).toHaveBeenCalledTimes(2)
  })
  it('口语严格无分数字段，3–5 条建议附法语示例', () => {
    expect(oralErrors(oral())).toEqual([])
    expect(oralErrors({ ...oral(), score: 10 }).length).toBeGreaterThan(0)
    const value = oral(); value.improvements[0].points = 1
    expect(oralErrors(value).length).toBeGreaterThan(0)
  })
})
describe('记录只追加；确认才入成绩', () => {
  it('不得交卷前发送；估分不计成绩，确认分数由细项相加，记录强度来自设置', async () => {
    await begin('pe')
    await expect(store.writingEstimate({ activityId: 'pe' })).rejects.toThrow('交')
    expect(connection.complete).not.toHaveBeenCalled()
    await store.submit({ activityId: 'pe', answers: {} })
    await mkdir(directory, { recursive: true }); await writeFile(join(directory, 'settings.json'), JSON.stringify({ reasoningEffort: 'high', generationService: 'codex' }))
    // A service named by the client is ignored: the first estimate is flash, a redo uses the saved setting (here Codex).
    expect(await store.writingEstimate({ activityId: 'pe', provider: 'codex' })).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash' })
    const ai = await store.writingEstimate({ activityId: 'pe', redo: true, reasoningEffort: 'ultra' })
    expect(ai).toMatchObject({ provider: 'codex', model: 'gpt-6-astra', reasoningEffort: 'high' })
    expect(await store.result('pe')).toMatchObject({ score: 0, complete: false })
    const result = await store.selfGrade({ activityId: 'pe', itemId: ai.exercises[0].itemId, estimateId: ai.estimateId, criterionPoints: [3.5, 0, 0], points: 99 })
    expect(result.score).toBe(3.5)
    expect(result.items[0].criteria[0]).toMatchObject({ points: 3.5, estimatedPoints: 4 })
    await expect(store.selfGrade({ activityId: 'pe', itemId: ai.exercises[1].itemId, estimateId: ai.estimateId, criterionPoints: [0.2, 0, 0] })).rejects.toThrow('0.5')
    expect((await store.events()).filter((e) => e.type === 'ai-estimated')).toHaveLength(2)
    expect((await readFile(join(directory, 'exams.jsonl'), 'utf8')).split('\n').filter(Boolean)).toHaveLength(5)
  })
  it('再估一次读设置里的服务：选 Claude 但没有密钥时不发请求，提示先粘贴密钥', async () => {
    await finish('pe')
    await mkdir(directory, { recursive: true }); await writeFile(join(directory, 'settings.json'), JSON.stringify({ generationService: 'claude' }))
    const claude = createExamStore({ directory, content, aiOptions: { connection, generationDeps: { claude: { readKey: async () => null } } } })
    await expect(claude.writingEstimate({ activityId: 'pe', redo: true, provider: 'codex' })).rejects.toThrow('还没有 Claude 密钥')
    expect(connection.complete).not.toHaveBeenCalled()
    expect((await claude.events()).filter((e) => e.type === 'ai-estimated')).toHaveLength(0)
  })
  it('转写只读所属录音，改稿记来源和 edited；建议不改自评；两项计入关卡', async () => {
    await begin('po')
    await store.practiceRecording('po', wav())
    await store.submit({ activityId: 'po', answers: {} })
    const transcript = await store.oralTranscribe({ activityId: 'po' })
    expect(transcript).toMatchObject({ text: 'Bonjour original.', model: 'whisper-fixture', edited: false })
    const edited = await store.oralTranscript({ activityId: 'po', text: 'Bonjour modifié.' })
    expect(edited.edited).toBe(true)
    connection.complete.mockResolvedValue(reply(oral()))
    const feedback = await store.oralFeedback({ activityId: 'po', provider: 'deepseek' })
    expect(feedback).toMatchObject({ transcriptText: 'Bonjour modifié.', feedback: oral() })
    expect(await store.result('po')).toMatchObject({ complete: false, score: 0 })
    await finish('pe')
    for (const code of ['pe', 'po']) for (const item of gradingItems(manifest, code)) await store.selfGrade({ activityId: code, itemId: item.itemId, points: item.points })
    const levels = (await store.mockSummaries([manifest])).levels
    expect(levels.A1).toMatchObject({ completed: 0, bestTotal: null, bestSections: { pe: { score: 25, source: 'practice' }, po: { score: 25, source: 'practice' } } })
    const fresh = createExamStore({ directory, content })
    expect((await fresh.result('po')).transcription).toMatchObject({ edited: true, text: 'Bonjour modifié.' })
    expect((await fresh.summaries([manifest]))[manifest.id].pe.best.score).toBe(25)
  })
  it('无录音可手写稿，缺文字不调模型，未知来源不自动切换', async () => {
    await finish('po')
    expect((await store.oralTranscript({ activityId: 'po', text: 'Manuel.' })).model).toBeNull()
    await expect(store.oralTranscribe({ activityId: 'po' })).rejects.toThrow('没有录音')
    await finish('pe')
    manifest.sections.pe.promptText = null
    await writeFile(join(content, 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
    await expect(store.writingEstimate({ activityId: 'pe' })).rejects.toThrow('缺少')
    expect(connection.complete).not.toHaveBeenCalled()
    await expect(runExamAI({ ...input(), provider: 'unknown' }, { connection })).rejects.toThrow('来源无效')
  })
})

describe('对比与覆盖报告不带私有原文', () => {
  it('按自编输入编号选练习，两个来源都有指标；口语无分数；报告无题目与评分表', async () => {
    const run = vi.fn(async (input) => ({ result: input.kind === 'writing' ? estimate(input.items) : oral(), provider: input.provider, model: 'fixture', reasoningEffort: input.reasoningEffort, attempts: 1, rewritten: false, cached: false }))
    const samples = [{ examId: manifest.id, kind: 'writing', exercise: '1', text: 'Une rédaction inventée.' }, { examId: manifest.id, kind: 'oral', text: 'Une parole inventée.' }]
    const rows = await compareSamples({ content, ids: [manifest.id], samples, reasoningEffort: 'medium', directory, run })
    expect(run).toHaveBeenCalledTimes(4)
    expect(run.mock.calls[0][0].items).toHaveLength(1)
    const report = comparisonReport(rows)
    expect(report).toContain('分差（DeepSeek − Codex）：0')
    expect(report).toContain('不评分'); expect(report).toContain(samples[0].text)
    expect(report).not.toContain(manifest.sections.pe.promptText); expect(report).not.toContain(manifest.sections.pe.rubricText)
    expect(report).not.toContain('Clarté inventée')
    expect(textCoverageReport([manifest])).toContain('| A1 | 1 | 1 | 1 | 1 |')
  })
})

it('PCM16 录音转换为本机 Whisper 可读的 Float32，源文件字节不变', () => {
  const bytes = wav(); bytes.writeInt16LE(-16384, 44)
  const original = Buffer.from(bytes), converted = recordingForTranscription(bytes)
  expect([...parseFloat32Wave(converted)]).toEqual([-0.5]); expect(bytes).toEqual(original)
  expect(converted.readUInt16LE(20)).toBe(3); expect(converted.readUInt16LE(34)).toBe(32)
})

it('真实考试路由使用替身模型，写入后可读回；模拟考四项齐前不发送', async () => {
  const route = createExamRoutes({ content, directory, store })
  async function call(path, body) {
    const request = Readable.from(body ? [JSON.stringify(body)] : []); request.method = body ? 'POST' : 'GET'; request.url = path; request.headers = {}
    const chunks = [], response = new Writable({ write(chunk, _, callback) { chunks.push(chunk); callback() } })
    response.writeHead = (status) => { response.status = status; response.headersSent = true }
    await route(request, new URL(path, 'http://localhost'), response)
    return { status: response.status, data: JSON.parse(Buffer.concat(chunks).toString()) }
  }
  await finish('pe')
  const estimated = await call('/api/learn/exams/writing-estimate', { activityId: 'pe', provider: 'deepseek' })
  expect(estimated.status).toBe(200)
  const persisted = await call('/api/learn/exams/result?activity=pe')
  expect(persisted.data).toMatchObject({ score: 0, estimate: { estimateId: estimated.data.estimateId } })
  const list = await call('/api/exams')
  expect(JSON.stringify(list.data)).not.toContain(manifest.sections.pe.promptText)
  expect(JSON.stringify(list.data)).not.toContain(manifest.sections.pe.rubricText)
  await store.mockStart({ mockId: 'gated', sourceRef: manifest.sourceRef })
  for (const code of ['co', 'ce', 'pe']) {
    await store.mockAction({ mockId: 'gated', action: 'submit', activityId: `gated-${code}`, answers: {} })
    await store.mockAction({ mockId: 'gated', action: 'next' })
  }
  const before = connection.complete.mock.calls.length
  const denied = await call('/api/learn/exams/writing-estimate', { activityId: 'gated-pe' })
  expect(denied.status).toBe(409); expect(connection.complete).toHaveBeenCalledTimes(before)
})

it('旧 6b-1 清单已有原页即可分项练习，缺 AI 原文仍手动自评', async () => {
  manifest.sections.pe.practice = false
  delete manifest.sections.pe.promptText; delete manifest.sections.pe.rubricText
  await writeFile(join(content, 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
  expect(publicExam(manifest).sections.pe).toMatchObject({ practice: true, hasPromptText: false, hasRubricText: false })
  await finish('pe')
  await expect(store.writingEstimate({ activityId: 'pe' })).rejects.toThrow('缺少')
  expect(connection.complete).not.toHaveBeenCalled()
  const item = gradingItems(manifest, 'pe')[0]
  expect(await store.selfGrade({ activityId: 'pe', itemId: item.itemId, points: 3 })).toMatchObject({ score: 3 })
})
