// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mockFixtureManifest, mockFixtureId } from '../../scripts/content/exams/mock-fixture.mjs'
import { mockEligibility, mockDurations, productionItems, passResult, pauseStats } from './mock-rules.mjs'
import { publicExam, gradingItems } from './content.mjs'
import { createExamStore } from './store.mjs'

let root, content, directory, store, manifest, time
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'parcours-mock-unit-')); content = join(root, 'content'); directory = join(root, 'learn')
  manifest = mockFixtureManifest(); await mkdir(join(content, 'exams', manifest.id), { recursive: true })
  await writeFile(join(content, 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
  time = Date.parse('2026-10-30T08:00:00.000Z'); store = createExamStore({ content, directory, now: () => new Date(time) })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
const start = (mockId = 'mock-one') => store.mockStart({ mockId, sourceRef: manifest.sourceRef })
const action = (action, section = 'co', answers, mockId = 'mock-one') => store.mockAction({ action, mockId, activityId: `${mockId}-${section}`, answers })
async function finish(mockId = 'mock-one') {
  await start(mockId)
  for (const section of ['co', 'ce', 'pe', 'po']) {
    if (section !== 'co') await action('next', section, undefined, mockId)
    if (section === 'po') await action('oral-exam', section, undefined, mockId)
    const answers = Object.fromEntries(gradingItems(manifest, section).map((i) => [i.itemId, i.auto ? 'B' : 'Texte de fiction.']))
    await action('submit', section, answers, mockId)
  }
}
async function gradeAll(points, mockId = 'mock-one') {
  for (const code of ['co', 'ce', 'pe', 'po']) for (const item of gradingItems(manifest, code).filter((i) => !i.auto)) {
    await store.selfGrade({ activityId: `${mockId}-${code}`, itemId: item.itemId, points: points?.[code]?.[item.number] ?? item.points })
  }
}
describe('模拟考规则', () => {
  it('限制等级、可练听读、有音频及四项定位，返回逐项原因', () => {
    expect(mockEligibility(manifest)).toEqual({ eligible: true, reasons: [] })
    manifest.level = 'C2'; manifest.sections.co.audio = []; manifest.sections.ce.practice = false; manifest.sections.pe.pagesLocated = false; manifest.sections.po.pages = []
    const result = mockEligibility(manifest)
    expect(result.eligible).toBe(false); expect(result.reasons).toHaveLength(5)
    manifest.level = 'A1.1'; expect(mockEligibility(manifest).eligible).toBe(false)
    expect(publicExam(manifest).mock.reasons).toEqual(mockEligibility(manifest).reasons)
  })
  it('时长优先采用样题；口语考试与准备分别覆盖，缺省用任务单表', () => {
    for (const section of Object.values(manifest.sections)) { section.durationMinutes = null; delete section.preparationMinutes }
    expect(mockDurations(manifest)).toEqual({ co: 20, ce: 30, pe: 30, po: { preparation: 10, exam: 7 } })
    manifest.level = 'C1'; expect(mockDurations(manifest)).toEqual({ co: 40, ce: 50, pe: 150, po: { preparation: 60, exam: 30 } })
    manifest.sections.co.durationMinutes = 23; manifest.sections.po.durationMinutes = 9; manifest.sections.po.preparationMinutes = 12
    expect(mockDurations(manifest)).toMatchObject({ co: 23, po: { preparation: 12, exam: 9 } })
  })
  it.each([
    [{ co: 5, ce: 15, pe: 15, po: 15 }, true, true, 0, []],
    [{ co: 5, ce: 14.5, pe: 15, po: 15 }, true, false, 0.5, []],
    [{ co: 4.5, ce: 20, pe: 20, po: 20 }, true, false, 0, ['co']],
    [{ co: 25, ce: 25, pe: 25, po: 25 }, false, null, null, []],
  ])('判定边界 %o', (scores, complete, passed, deficit, belowMinimum) => {
    expect(passResult(scores, complete)).toMatchObject({ passed, deficit, belowMinimum })
  })
  it('生产题按稳定练习键逐练习计分，未知权重明确回退整项，不均分猜测', () => {
    const items = productionItems(manifest, 'pe')
    expect(items.map((i) => i.points)).toEqual([10, 15]); expect(items.map((i) => i.itemId)).toEqual(productionItems(manifest, 'pe').map((i) => i.itemId))
    manifest.sections.pe.exercises[0].total = null
    expect(productionItems(manifest, 'pe')).toMatchObject([{ exercise: '整项', points: 25 }])
  })
  it('暂停配对、重复暂停和仍在暂停时的累计', () => {
    const at = (n) => new Date(time + n * 1000).toISOString()
    const history = [{ type: 'paused', mockId: 'm', at: at(2) }, { type: 'paused', mockId: 'm', at: at(3) }, { type: 'resumed', mockId: 'm', at: at(7) }, { type: 'paused', mockId: 'm', at: at(10) }]
    expect(pauseStats(history, 'm', time + 13000)).toMatchObject({ count: 2, seconds: 8, paused: true })
  })
})
describe('模拟考持久化与服务端状态机', () => {
  it('开始幂等，顺序受控，客户端不能通过分项接口提交或提前看答案', async () => {
    await Promise.all([start(), start()]); expect((await store.events()).map((e) => e.type)).toEqual(['mock-started', 'section-started'])
    expect((await action('next')).current.section).toBe('co')
    await expect(store.submit({ activityId: 'mock-one-co', answers: {} })).rejects.toThrow('模拟考页面')
    await action('submit', 'co', { 'co-choice': 'B' })
    await expect(store.result('mock-one-co')).rejects.toThrow('完成四项')
    await expect(store.selfGrade({ activityId: 'mock-one-co', itemId: 'co-open', points: 10 })).rejects.toThrow('完成四项')
    expect((await store.mockState('mock-one')).sections.co).not.toHaveProperty('items')
  })
  it('超时交卷使用已保存草稿，排除暂停并拒绝迟交修改；重开仍可恢复', async () => {
    await start(); time += 10000
    await action('draft', 'co', { 'co-choice': 'B', 'co-open': 'Un texte original.' })
    await action('pause'); time += 20000
    expect((await action('sync')).current).toMatchObject({ remainingSeconds: 50, paused: true })
    await expect(action('draft', 'co', {})).rejects.toThrow('继续模拟考')
    await action('resume'); time += 50000
    const result = await action('submit', 'co', { 'co-choice': 'A' })
    expect(result.submittedSections).toEqual(['co']); expect(result.pause).toEqual({ count: 1, seconds: 20 })
    const submission = (await store.events()).find((e) => e.type === 'section-submitted')
    expect(submission).toMatchObject({ reason: 'time-up', elapsedSeconds: 60, answers: { 'co-choice': 'B' } })
    expect(submission).not.toHaveProperty('score')
    const reopened = createExamStore({ content, directory, now: () => new Date(time) })
    expect((await reopened.mockState('mock-one')).submittedSections).toEqual(['co'])
  })
  it('写作草稿重读和双阶段口语计时，断开后按实际截止时刻交卷', async () => {
    await start(); await action('submit', 'co', {}); await action('next'); await action('submit', 'ce', {}); await action('next')
    const item = gradingItems(manifest, 'pe')[0]
    await action('draft', 'pe', { [item.itemId]: 'Mon récit inventé.' })
    expect((await createExamStore({ content, directory, now: () => new Date(time) }).mockState('mock-one')).current.answers[item.itemId]).toBe('Mon récit inventé.')
    await action('submit', 'pe', { [item.itemId]: 'Mon récit inventé.' }); await action('next')
    expect((await action('sync')).current.phase).toBe('preparation')
    await expect(action('submit', 'po', {})).rejects.toThrow('先进入口语考试')
    time += 30000; expect((await action('sync')).current).toMatchObject({ phase: 'exam', remainingSeconds: 60 })
    time += 75000; const result = await action('sync')
    expect(result.allSubmitted).toBe(true); expect(result.sections.po).toMatchObject({ elapsedSeconds: 90, reason: 'time-up' })
    expect(Date.parse(result.completedAt)).toBe(time - 15000)
  })
  it('自动分 + 逐练习自评分只由服务端重算，待自评不判通过', async () => {
    await finish(); let result = await store.mockState('mock-one')
    expect(result).toMatchObject({ total: 20, complete: false, passed: null })
    await gradeAll({ co: { 2: 0 }, ce: { 2: 0 }, pe: { 1: 5, 2: 10 }, po: { 1: 5, 2: 10 } })
    result = await store.mockState('mock-one')
    expect(result).toMatchObject({ total: 50, complete: true, passed: true })
    await store.selfGrade({ activityId: 'mock-one-po', itemId: gradingItems(manifest, 'po')[1].itemId, points: 9.5 })
    expect(await store.mockState('mock-one')).toMatchObject({ total: 49.5, passed: false, deficit: 0.5 })
    const itemId = gradingItems(manifest, 'pe')[0].itemId
    for (const points of [-1, 10.5, 0.1]) await expect(store.selfGrade({ activityId: 'mock-one-pe', itemId, points })).rejects.toThrow('自评分')
    expect(await readFile(join(directory, 'exams.jsonl'), 'utf8')).not.toContain('"total":')
  })
  it('每级统计按不同套计数，重复尝试保留最好，来源与第一次通关日期不被后续自评改写', async () => {
    await finish(); await gradeAll(); const firstPassed = new Date(time).toISOString()
    time += 86400000
    await finish('mock-two'); await gradeAll({ co: { 2: 0 }, ce: { 2: 0 }, pe: { 1: 5, 2: 0 }, po: { 1: 5, 2: 0 } }, 'mock-two')
    await store.start({ sourceRef: manifest.sourceRef, section: 'ce', activityId: 'practice-ce', sessionId: 'practice', timed: false })
    await store.submit({ activityId: 'practice-ce', answers: { 'ce-choice': 'B' } }); await store.selfGrade({ activityId: 'practice-ce', itemId: 'ce-open', points: 15 })
    const summary = await store.mockSummaries([manifest])
    expect(summary.levels.A1).toMatchObject({ completed: 1, attempts: 2, bestTotal: 100, passedAt: firstPassed, deficit: 0, belowMinimum: [] })
    expect(summary.levels.A1.bestSections.co.source).toBe('mock')
    expect(summary.mocks[manifest.id].last.total).toBe(30)
    await store.selfGrade({ activityId: 'mock-one-co', itemId: 'co-open', points: 14 })
    expect((await store.mockSummaries([manifest])).levels.A1.passedAt).toBe(firstPassed)
  })
  it('单项最好来源可以是分项练习；完整模拟考低于单项门槛仍失败', async () => {
    await finish(); await gradeAll({ co: { 2: 0 }, po: { 1: 0, 2: 4.5 } })
    expect(await store.mockState('mock-one')).toMatchObject({ passed: false, total: 64.5, deficit: 0, belowMinimum: ['po'] })
    await store.start({ sourceRef: manifest.sourceRef, section: 'co', activityId: 'better-practice', sessionId: 'practice', timed: false })
    await store.submit({ activityId: 'better-practice', answers: { 'co-choice': 'B' } })
    await store.selfGrade({ activityId: 'better-practice', itemId: 'co-open', points: 15 })
    const summary = await store.mockSummaries([manifest])
    expect(summary.levels.A1).toMatchObject({ passedAt: null, belowMinimum: ['po'] })
    expect(summary.levels.A1.bestSections.co).toMatchObject({ score: 25, source: 'practice' })
  })
  it('内容指纹变更拒绝继续但保留旧记录，非法题号不会进入草稿', async () => {
    await start(); await expect(action('draft', 'co', { fake: 'B' })).rejects.toThrow('题号')
    await writeFile(join(content, 'exams', mockFixtureId, 'manifest.json'), JSON.stringify({ ...manifest, fingerprint: 'new-version' }))
    await expect(action('sync')).rejects.toThrow('内容已变更')
    expect((await store.events())).toHaveLength(2)
  })
  it('录音落在隔离学习目录，只追加引用，回放读回一致，拒绝路径和格式', async () => {
    await finish()
    const wav = Buffer.alloc(48); wav.write('RIFF'); wav.writeUInt32LE(40, 4); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(4, 40)
    const { recording } = await store.mockRecording('mock-one', wav)
    expect(await store.recording(recording)).toEqual(wav)
    expect((await store.mockState('mock-one')).sections.po.recordings).toEqual([recording])
    expect((await store.events()).at(-1)).toMatchObject({ type: 'recording-saved', recording })
    await expect(store.recording('../x.wav')).rejects.toThrow('不存在')
    await expect(store.mockRecording('mock-one', Buffer.from('not-a-wave'))).rejects.toThrow('格式')
  })
})
