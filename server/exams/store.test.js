// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable, Writable } from 'node:stream'
import { createExamStore } from './store.mjs'
import { createExamRoutes } from './index.mjs'
import { gradingItems, publicExam } from './content.mjs'
import { validateSection } from '../../scripts/content/exams/parse.mjs'
import { candidateText, answerText, fixtureId } from '../../scripts/content/exams/fixture.mjs'

export function inventedManifest() {
  const sections = Object.fromEntries(['co', 'ce', 'pe', 'po'].map((code) => {
    const result = validateSection({ exam: fixtureId, section: code, candidatePages: [{ text: candidateText(code) }], answerPages: [{ text: answerText(code) }] })
    return [code, { ...result, code, practice: ['co', 'ce'].includes(code), pages: [{ image: 'pages/fake.png', file: 'candidat.pdf', number: 1 }], answerPages: [], rubricPages: [], transcriptPages: [{ image: 'pages/fake.png', file: 'transcript.pdf', number: 1 }], audio: [{ id: 'audio-fake', path: 'media/fake.mp3', integral: true, exercise: null }], durationMinutes: 1 }]
  }))
  return { schemaVersion: 1, fingerprint: 'fixture-v1', id: fixtureId, title: '自编试卷', level: 'A1', audience: 'tp', sourceRef: { kind: 'exam', id: fixtureId, label: '自编试卷' }, files: [{ pages: [{ image: 'pages/fake.png' }] }], sections, candidatePages: [], referencePages: [] }
}

let root, content, directory, manifest, store, clock
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'exam-store-test-')); content = join(root, 'content'); directory = join(root, 'learn')
  manifest = inventedManifest(); const examDir = join(content, 'exams', fixtureId)
  await mkdir(join(examDir, 'pages'), { recursive: true }); await mkdir(join(examDir, 'media'))
  await writeFile(join(examDir, 'manifest.json'), JSON.stringify(manifest))
  await writeFile(join(examDir, 'pages/fake.png'), Buffer.from('fake-png'))
  await writeFile(join(examDir, 'media/fake.mp3'), Buffer.from('0123456789'))
  clock = new Date('2026-10-29T01:00:00.000Z')
  store = createExamStore({ content, directory, now: () => clock })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
const startInput = (section = 'co', activityId = 'exam-test') => ({ activityId, sessionId: 'fixture-session', section, sourceRef: manifest.sourceRef, timed: true })
function answers(section = 'co') { return Object.fromEntries(gradingItems(manifest, section).map((i) => [i.itemId, i.answer ?? 'Je voudrais ce carnet.'])) }

describe('考试记录及服务端判分', () => {
  it('分别统计分项旧版本活动条数，当前成绩和旧活动互不混淆', async () => {
    await store.start(startInput('co', 'old-one'))
    await store.submit({ activityId: 'old-one', answers: answers() })
    await store.start(startInput('co', 'old-two'))
    expect((await store.summaries([manifest]))[fixtureId].co).toMatchObject({ changed: false, oldCount: 0 })
    manifest.fingerprint = 'authored-v2'
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify(manifest))
    await store.start(startInput('co', 'current'))
    await store.submit({ activityId: 'current', answers: answers() })
    const summary = (await store.summaries([manifest]))[fixtureId]
    expect(summary.co).toMatchObject({ oldCount: 2, changed: true, last: { activityId: 'current', score: 20 } })
    expect(summary.ce).toMatchObject({ oldCount: 0, changed: false, last: null })
    expect((await store.events()).filter((e) => e.type === 'section-started')).toHaveLength(3)
  })
  it('只追加原始作答；服务端计算分数、计时，自评采用最后一条，重读可复算', async () => {
    await store.start(startInput()); clock = new Date('2026-10-29T01:00:12.000Z')
    const saved = await store.submit({ activityId: 'exam-test', answers: answers(), score: 999, automatic: 999, elapsedSeconds: 1 })
    expect(saved).toMatchObject({ score: 20, automatic: 20, manual: 0, complete: false, elapsedSeconds: 12 })
    const item = saved.items.find((i) => !i.auto)
    expect(await store.selfGrade({ activityId: 'exam-test', itemId: item.itemId, points: 4.5 })).toMatchObject({ score: 24.5, complete: true })
    expect(await store.selfGrade({ activityId: 'exam-test', itemId: item.itemId, points: 2 })).toMatchObject({ score: 22, manual: 2 })
    const events = await store.events()
    expect(events.map((e) => e.type)).toEqual(['section-started', 'section-submitted', 'self-graded', 'self-graded'])
    expect(events[1]).not.toHaveProperty('score'); expect(events[1]).not.toHaveProperty('automatic')
    const reopened = createExamStore({ content, directory })
    expect(await reopened.result('exam-test')).toMatchObject({ score: 22, manual: 2, complete: true })
    const summary = await reopened.summaries([manifest])
    expect(summary[fixtureId].co).toMatchObject({ last: { score: 22 }, best: { score: 22 }, active: null })
  })
  it('并发开始/交卷幂等，第二次交卷不能改第一次；听读活动隔离', async () => {
    await Promise.all([store.start(startInput()), store.start(startInput())])
    await Promise.all([store.submit({ activityId: 'exam-test', answers: answers() }), store.submit({ activityId: 'exam-test', answers: {} })])
    expect((await store.events()).length).toBe(2)
    expect((await store.result('exam-test')).score).toBe(20)
    await expect(store.start(startInput('ce'))).rejects.toThrow('另一项')
    await store.start(startInput('ce', 'reading-test'))
    expect(await store.submit({ activityId: 'reading-test', answers: {} })).toMatchObject({ score: 0 })
  })
  it('拒绝虚构题号、非法选择、自评越界/非半分、自评自动题、提前自评和未开放的分项练习', async () => {
    await expect(store.submit({ activityId: 'absent', answers: {} })).rejects.toThrow('尚未开始')
    const browse = { ...manifest, sections: { ...manifest.sections, pe: { ...manifest.sections.pe, pages: [] } } }
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify(browse))
    await expect(store.start(startInput('pe'))).rejects.toThrow('只能翻看')
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify(manifest))
    await store.start(startInput())
    await expect(store.selfGrade({ activityId: 'exam-test', itemId: 'bad', points: 5 })).rejects.toThrow('先交卷')
    await expect(store.submit({ activityId: 'exam-test', answers: { 'made-up': 'A' } })).rejects.toThrow('题号')
    const choice = gradingItems(manifest, 'co')[0]
    await expect(store.submit({ activityId: 'exam-test', answers: { [choice.itemId]: 'Z' } })).rejects.toThrow('题号')
    const result = await store.submit({ activityId: 'exam-test', answers: answers() }), manual = result.items.find((i) => !i.auto)
    for (const points of [-0.5, 5.5, 0.1, null, '2']) await expect(store.selfGrade({ activityId: 'exam-test', itemId: manual.itemId, points })).rejects.toThrow('自评分')
    await expect(store.selfGrade({ activityId: 'exam-test', itemId: choice.itemId, points: 0 })).rejects.toThrow('自评分')
  })
  it('成绩仅从完成的自评计入最好；未完成不冒充完整成绩', async () => {
    await store.start(startInput()); const first = await store.submit({ activityId: 'exam-test', answers: answers() })
    expect((await store.summaries([manifest]))[fixtureId].co.best).toBeNull()
    await store.selfGrade({ activityId: 'exam-test', itemId: first.items.find((i) => !i.auto).itemId, points: 4 })
    await store.start(startInput('co', 'second')); await store.submit({ activityId: 'second', answers: {} })
    const summary = (await store.summaries([manifest]))[fixtureId].co
    expect(summary.best.score).toBe(24); expect(summary.last.complete).toBe(false)
  })
  it('样题更新时不以新版答案偷偷改历史成绩；截断尾行后可继续追加', async () => {
    await store.start(startInput()); await appendFile(join(directory, 'exams.jsonl'), '{broken')
    await store.submit({ activityId: 'exam-test', answers: answers() })
    expect((await store.events()).length).toBe(2)
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify({ ...manifest, fingerprint: 'changed' }))
    await expect(store.result('exam-test')).rejects.toThrow('内容已变更')
    const raw = await readFile(join(directory, 'exams.jsonl'), 'utf8')
    expect(raw).toContain('{broken\n')
  })
  it('按练习降级：保留每道官方答案，缺题分只给练习总分，不改记录结构', async () => {
    const section = validateSection({ exam: fixtureId, section: 'co', candidatePages: [{ text: candidateText() }], answerPages: [{ text: answerText().replace('5 points par réponse', '按练习总分核对') }] })
    manifest.sections.co = { ...manifest.sections.co, ...section }
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify(manifest))
    const items = gradingItems(manifest, 'co')
    expect(items.filter((i) => i.auto).reduce((s, i) => s + i.points, 0)).toBe(10)
    expect(items.filter((i) => i.referenceOnly)).toHaveLength(3)
    expect(items.at(-1)).toMatchObject({ exercise: '2', number: '整组', points: 10, auto: false })
    await store.start(startInput())
    const saved = await store.submit({ activityId: 'exam-test', answers: answers() })
    expect(saved.items.filter((i) => i.referenceOnly).every((i) => i.reference.length > 0)).toBe(true)
    await expect(store.selfGrade({ activityId: 'exam-test', itemId: saved.items.find((i) => i.referenceOnly).itemId, points: 0 })).rejects.toThrow('自评分')
    for (const item of saved.items.filter((i) => !i.auto && !i.referenceOnly)) await store.selfGrade({ activityId: 'exam-test', itemId: item.itemId, points: item.points })
    expect(await store.result('exam-test')).toMatchObject({ automatic: 10, manual: 15, score: 25, complete: true })
    expect((await store.events()).every((e) => !('score' in e))).toBe(true)
  })
  it('分项总分未核对仍保留已核对练习，仅未计分部分自评，始终不超过 25', async () => {
    const section = validateSection({ exam: fixtureId, section: 'co', candidatePages: [{ text: candidateText() }], answerPages: [{ text: answerText().replace('EXERCICE 2 10', 'EXERCICE 2 9') }] })
    manifest.sections.co = { ...manifest.sections.co, ...section }
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify(manifest))
    expect(gradingItems(manifest, 'co').at(-1)).toMatchObject({ points: 10, number: '未核对部分' })
    await store.start(startInput())
    const result = await store.submit({ activityId: 'exam-test', answers: answers() })
    expect(result.automatic).toBe(10)
    for (const item of result.items.filter((i) => !i.auto && !i.referenceOnly)) await store.selfGrade({ activityId: 'exam-test', itemId: item.itemId, points: item.points })
    expect(await store.result('exam-test')).toMatchObject({ score: 25, complete: true })
  })
  it('公开答题卡不带官方答案、占位标记、配对单项分值；未知整项仍保留逐题答案', () => {
    const data = publicExam(manifest)
    for (const item of data.sections.co.items) {
      expect(item).not.toHaveProperty('answer'); expect(item).not.toHaveProperty('reference'); expect(item).not.toHaveProperty('placeholder')
      if (item.type === 'matching') expect(item.points).toBeNull()
    }
    manifest.sections.co.totalsVerified = false
    manifest.sections.co.exercises.forEach((ex) => { ex.autoEligible = false })
    const items = gradingItems(manifest, 'co')
    expect(items.at(-1)).toMatchObject({ points: 25, auto: false, type: 'open' })
    expect(items.filter((i) => i.referenceOnly)).toHaveLength(7)
    expect(items.every((i) => !i.auto)).toBe(true)
    expect(new Set(items.map((i) => i.itemId)).size).toBe(items.length)
  })

})

async function call(route, path, { method = 'GET', body, headers = {} } = {}) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []); req.url = path; req.method = method; req.headers = headers
  const chunks = [], res = new Writable({ write(chunk, _, callback) { chunks.push(chunk); callback() } })
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; res.headersSent = true }
  await route(req, new URL(path, 'http://localhost'), res)
  const raw = Buffer.concat(chunks).toString()
  return { status: res.status, headers: res.headers, data: res.headers?.['Content-Type']?.includes('json') ? JSON.parse(raw) : raw }
}
describe('只读内容和学习 API', () => {
  it('目录/明细隐藏答案；真实路由写入并读取结果；音频 Range/HEAD', async () => {
    const routes = createExamRoutes({ content, directory, store })
    const list = await call(routes, '/api/exams'); expect(list.status).toBe(200)
    expect(list.data.exams[0].sections.co.items[0]).not.toHaveProperty('answer')
    expect((await call(routes, `/api/exams/${fixtureId}`)).status).toBe(200)
    expect((await call(routes, '/api/learn/exams/start', { method: 'POST', body: startInput() })).status).toBe(200)
    expect((await call(routes, '/api/learn/exams/submit', { method: 'POST', body: { activityId: 'exam-test', answers: answers(), score: 100 } })).data.score).toBe(20)
    expect((await call(routes, '/api/learn/exams/result?activity=exam-test')).data.items[0].reference).toContain('Bleu')
    const audio = await call(routes, `/api/exams/${fixtureId}/media/fake.mp3`, { headers: { range: 'bytes=2-5' } })
    expect(audio).toMatchObject({ status: 206, data: '2345' }); expect(audio.headers['Content-Range']).toBe('bytes 2-5/10')
    expect((await call(routes, `/api/exams/${fixtureId}/media/fake.mp3`, { headers: { range: 'bytes=99-' } })).status).toBe(416)
    expect((await call(routes, `/api/exams/${fixtureId}/pages/fake.png`, { method: 'HEAD' })).data).toBe('')
  })
  it('拒绝越界路径、未列入清单的文件、写内容、干跑内容库', async () => {
    const routes = createExamRoutes({ content, directory, store })
    expect((await call(routes, `/api/exams/${fixtureId}/%2e%2e/secret`)).status).toBe(400)
    expect((await call(routes, `/api/exams/${fixtureId}/manifest.json`)).status).toBe(404)
    expect((await call(routes, `/api/exams/${fixtureId}`, { method: 'POST', body: {} })).status).toBe(405)
    await writeFile(join(content, 'exams', fixtureId, 'manifest.json'), JSON.stringify({ ...manifest, dryRun: true }))
    expect((await call(routes, '/api/exams')).data.exams).toEqual([])
    expect((await call(routes, `/api/exams/${fixtureId}`)).status).toBe(409)
  })
})
