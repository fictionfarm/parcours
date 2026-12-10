// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAnswers, cleanPage, pairActivities, splitPages } from '../../scripts/content/books/prep/parse.mjs'
import { trackIdentity, privateOutput } from '../../scripts/content/books/prep/common.mjs'
import { bindContexts, readPaired, splitBook } from '../../scripts/content/books/prep/import.mjs'
import { planBlind, blindRequest, classifyCompletion, blind, review, itemFingerprint } from '../../scripts/content/books/prep/blind.mjs'
import { buildBank, installBank } from '../../scripts/content/books/prep/bank.mjs'
import { writePrepFixture, buildPrepFixture, fixtureCompletion, fixtureExamId, ocrPage } from '../../scripts/content/books/prep/fixture.mjs'
import { renderBook, recognizeBook } from '../../scripts/content/books/prepare.mjs'
import { digest, readJson, writeJson } from '../../scripts/content/books/storage.mjs'
import { manifestFingerprint } from '../../scripts/content/exams/production-text.mjs'
import { createExamStore } from './store.mjs'
import { examCatalogue, examManifest, publicExam, gradingItems } from './content.mjs'
import { mockEligibility } from './mock-rules.mjs'

const roots = []
async function root() { const r = await mkdtemp(join(tmpdir(), 'prep6-test-')); roots.push(r); return r }
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }) })
const activity = (key, numbers) => ({ key, section: 'co', part: 'part-1', number: key.split(':').at(-1), pages: [1], items: numbers.map((number) => ({ number, type: 'choice', options: ['A', 'B', 'C'], text: 'Invented prompt' })) })
it('拆开紧凑字母、多选与开放参考答案，不把逗号多选切成新小题', () => {
  expect(parseAnswers('1. b – 2. a, c – 3. Un cube imaginaire.')).toMatchObject([
    { number: '1', type: 'choice', answer: 'B' }, { number: '2', type: 'multi', answer: 'A,C' }, { number: '3', type: 'open', answer: null },
  ])
})
it('按 Vrai/Faux/NSP 分组写法还原字母小题，保留未知判断选项', () => {
  expect(parseAnswers('Vrai : b, d – Faux : a – On ne sait pas : c')).toEqual([
    { number: 'b', reference: 'Vrai', answer: 'Vrai', type: 'judgement' }, { number: 'd', reference: 'Vrai', answer: 'Vrai', type: 'judgement' },
    { number: 'a', reference: 'Faux', answer: 'Faux', type: 'judgement' }, { number: 'c', reference: 'On ne sait pas', answer: 'On ne sait pas', type: 'judgement' },
  ])
})
it('手写标记、人工框选与水印行被排除，低置信度只标疑点，不假装已排除', () => {
  const page = ocrPage('answers', 1, '1. b\nannotation\nwww.fixture.invalid\nuncertain')
  page.lines[1].handwritten = true; page.lines[2].bbox.y = 10; page.lines[3].confidence = 0.2
  const clean = cleanPage(page)
  expect(clean.excluded.map((l) => l.reason)).toEqual(['handwriting', 'watermark'])
  expect(clean.lines.some((l) => l.text === 'annotation')).toBe(false)
  expect(clean.uncertain).toHaveLength(1); expect(clean.lines.find((l) => l.text === 'uncertain').uncertain).toBe(true)
  expect(cleanPage(page, { excludedLines: [{ id: page.lines[0].id, reason: 'handwriting-reviewed' }] }).excluded).toHaveLength(3)
})
it('部分、活动、小题三层配对：四种状态及重复编号保守降级', () => {
  const qs = [activity('co:part-1:1', ['1']), activity('co:part-1:2', ['1', '2']), activity('ce:part-1:1', ['1'])]
  const as = [activity('co:part-1:1', ['1']), activity('co:part-1:2', ['1']), activity('co:part-2:1', ['1'])]
  as.forEach((a) => { a.items.forEach((i) => { i.reference = 'B' }) })
  expect(pairActivities(qs, as).map((p) => p.status)).toEqual(['paired', 'count-mismatch', 'no-answer', 'no-exercise'])
  expect(pairActivities([qs[0], qs[0]], [as[0]])[0].status).toBe('count-mismatch')
})
it('题面单选但答案多个字母时改为 multi，不拿答案扩充选项', () => {
  const q = activity('co:part-1:1', ['1']), a = { ...activity(q.key, ['1']), items: [{ number: '1', type: 'multi', reference: 'a,c' }] }
  expect(pairActivities([q], [a])[0].items[0]).toMatchObject({ type: 'multi', answer: 'A,C', options: ['A', 'B', 'C'] })
})
it('自动切分跨页活动，方法章和口语章不会混入听读；保留原页判断选项', () => {
  const p1 = ocrPage('questions', 1, "Compréhension de l'oral\nA comme apprendre\nActivité 1\nD comme DELF\nI - Première partie\nActivité 2 Choisissez\n1. Le cube est bleu. Vrai / Faux")
  const p2 = ocrPage('questions', 2, '2. Le disque est vert. Vrai / Faux / On ne sait pas\nProduction orale\nActivité 3\nParlez.')
  const split = splitPages('abc-delf-b2', [p1, p2])
  expect(split.activities).toHaveLength(1); expect(split.activities[0].pages).toEqual([1, 2])
  expect(split.activities[0].items.map((i) => i.options)).toEqual([['Vrai', 'Faux'], ['Vrai', 'Faux', 'On ne sait pas']])
  expect(split.unresolved).toHaveLength(2)
})
it('音轨 P 是轨号；一个明确的原文和音轨可对应多个活动，Entraînez 不猜序号', () => {
  expect(trackIdentity('abc-delf-b2', 'DELFB2_CO_P29_activite07.MP3')).toMatchObject({ track: 29, part: 'part-2', activities: ['7'] })
  const pairs = ['1', '2'].map((n) => ({ ...activity(`co:part-1:${n}`, ['1']), question: { ...activity(`co:part-1:${n}`, ['1']), section: 'co', part: 'part-1' } }))
  const page = { ...ocrPage('answers', 1, 'Une histoire inventée.'), image: '/fixture/page.png' }
  const layout = { contexts: [{ keys: pairs.map((p) => p.key), role: 'answers', lineIds: [page.lines[0].id], track: 2, complete: true, evidence: 'test' }] }
  const links = bindContexts('entrainez-delf-b2', pairs, [], [page], { audio: [{ track: 2 }] }, layout)
  expect(links.mappings.every((m) => m.track.track === 2 && m.linked)).toBe(true)
  expect(bindContexts('entrainez-delf-b2', pairs, [], [page], { audio: [{ track: 2 }] }).unlinked).toHaveLength(2)
})
it('forceVision 重新识别已有 PDF 文字层缓存，后续复用 Vision 坐标置信度', async () => {
  const r = await root(), pdf = join(r, 'dummy.pdf'), to = join(r, 'work')
  await writeFile(pdf, 'authored source')
  const layer = ocrPage('questions', 1, 'Old layer')
  await renderBook({ book: 'entrainez-delf-b2', to, questions: pdf, answers: pdf,
    openPdf: async () => ({ count: 1, text: async () => layer, close: async () => {} }), renderPage: async (_input, _page, image) => { await writeFile(image, 'fixture-png'); return { width: 800, height: 1000 } } })
  const recognize = vi.fn(async () => ocrPage('questions', 1, 'Fresh fixture'))
  await recognizeBook({ book: 'entrainez-delf-b2', to, recognize }); expect(recognize).not.toHaveBeenCalled()
  await recognizeBook({ book: 'entrainez-delf-b2', to, recognize, forceVision: true }); expect(recognize).toHaveBeenCalledTimes(2)
  await recognizeBook({ book: 'entrainez-delf-b2', to, recognize, forceVision: true }); expect(recognize).toHaveBeenCalledTimes(2)
})
it('自编夹具全链路：只盲做 paired 封闭题，阅读/原文入请求但不泄漏答案和审核元数据', async () => {
  const r = await root(), { paired } = await writePrepFixture(r), data = await readPaired(paired), plan = planBlind(data)
  expect(data.pairs.map((p) => p.status)).toEqual(['paired', 'paired'])
  expect(plan.estimate).toMatchObject({ requests: 2, items: 3 })
  const request = blindRequest({ ...data.pairs[0], secretAnswer: 'NEVER' }, data.contexts[0], data.pairs[0].items.filter((i) => i.type !== 'open'))
  const payload = JSON.parse(request.messages[1].content)
  expect(Object.keys(payload)).toEqual(['instruction', 'context', 'items'])
  expect(payload.items.every((i) => !('answer' in i) && !('reference' in i))).toBe(true)
  const complete = vi.fn(fixtureCompletion)
  await blind({ from: paired, to: join(r, 'blind'), complete }); expect(complete).not.toHaveBeenCalled()
  await blind({ from: paired, to: join(r, 'blind'), run: true, complete }); expect(complete).toHaveBeenCalledTimes(2)
  await blind({ from: paired, to: join(r, 'blind'), run: true, complete }); expect(complete).toHaveBeenCalledTimes(2)
})
it('没有原文和未核对批注的封闭题不发盲做请求', async () => {
  const { paired } = await writePrepFixture(await root()), data = await readPaired(paired)
  data.contexts[0].text = ''; data.pairs[1].handwritingChecked = false
  const plan = planBlind(data); expect(plan.requests).toHaveLength(0)
  expect(plan.skipped.map((s) => s.reason)).toEqual(['missing-context', 'missing-context', 'handwriting-unchecked'])
})
it('中断 in-flight 不重复计费；复算不信保存的 agree 标签', async () => {
  const r = await root(), { paired } = await writePrepFixture(r), data = await readPaired(paired), plan = planBlind(data), to = join(r, 'blind')
  await writeJson(join(to, 'results.json'), { sourceFingerprint: data.fingerprint, fingerprint: plan.fingerprint, results: [{ key: plan.requests[0].key, items: plan.requests[0].items, status: 'in-flight' }] })
  const complete = vi.fn(fixtureCompletion); await blind({ from: paired, to, run: true, complete }); expect(complete).toHaveBeenCalledTimes(1)
  await review({ from: paired, results: to, to: join(r, 'review') })
  expect((await readJson(join(r, 'review/review.json'))).items).toHaveLength(2)
})
it('盲做格式缺题、重复或额外题、截断不能标 agree；多选必须全部一致', async () => {
  const { paired } = await writePrepFixture(await root()), data = await readPaired(paired), pair = data.pairs[0], request = planBlind(data).requests[0]
  const completion = fixtureCompletion(request.request)
  expect(classifyCompletion(pair, request.items, completion).map((c) => c.status)).toEqual(['agree', 'agree'])
  const wrong = structuredClone(completion), parsed = JSON.parse(wrong.choices[0].message.content); parsed.answers[0].answer = 'A'; wrong.choices[0].message.content = JSON.stringify(parsed)
  expect(classifyCompletion(pair, request.items, wrong)[0].status).toBe('disagree')
  completion.choices[0].finish_reason = 'length'; expect(classifyCompletion(pair, request.items, completion).every((c) => c.status === 'unclear')).toBe(true)
})
it('审核结论绑定内容和小题，修正后建库；不判出的题自评，omit 不入库', async () => {
  const r = await root(), { paired } = await writePrepFixture(r), data = await readPaired(paired)
  const pair = data.pairs[0], item = pair.items[0], decisions = { book: data.book, sourceFingerprint: data.fingerprint, decisions: [{ key: pair.key, number: item.number, itemFingerprint: itemFingerprint(data, pair, item), decision: 'correct', answer: 'A,C', reason: 'authored decision', evidence: 'fixture image' }] }
  const decisionPath = join(r, 'decisions.json'); await writeJson(decisionPath, decisions)
  const built = await buildBank({ from: paired, decisions: decisionPath, to: join(r, 'content') })
  expect(built.built[0]).toMatchObject({ items: 4, automatic: 1, self: 3 })
  const manifest = await examManifest(join(r, 'content'), fixtureExamId)
  expect(gradingItems(manifest, 'co')[0]).toMatchObject({ answer: 'A,C', reference: 'A,C', verification: 'reviewed' })
  decisions.sourceFingerprint = 'stale'; await writeJson(decisionPath, decisions)
  await expect(buildBank({ from: paired, decisions: decisionPath, to: join(r, 'rejected') })).rejects.toThrow('审核')
})
it('服务端多选排序落盘、漏选多选均零分，自评 0/0.5/1，重读记录可复算', async () => {
  const r = await root(), { content } = await buildPrepFixture(r), manifest = await examManifest(content, fixtureExamId), directory = join(r, 'learn')
  const store = createExamStore({ content, directory }), items = gradingItems(manifest, 'co')
  expect(items.map((i) => i.auto)).toEqual([true, true, false, true])
  for (const [n, response, score] of [['all', 'B,A', 1], ['missing', 'A', 0], ['extra', 'A,B,C', 0]]) {
    await store.start({ activityId: n, sessionId: 'test', sourceRef: manifest.sourceRef, section: 'co', timed: false })
    const result = await store.submit({ activityId: n, answers: { [items[0].itemId]: response } })
    expect(result.items[0].awarded).toBe(score)
    if (n === 'all') expect(result.items[0].response).toBe('A,B')
  }
  await expect(store.selfGrade({ activityId: 'all', itemId: items[2].itemId, points: 1.5 })).rejects.toThrow('自评分')
  await store.selfGrade({ activityId: 'all', itemId: items[2].itemId, points: 0.5 })
  expect(await createExamStore({ content, directory }).result('all')).toMatchObject({ score: 1.5, total: 4, complete: true })
  expect((await store.events()).find((e) => e.type === 'section-submitted').answers[items[0].itemId]).toBe('A,B')
})
it('拒绝非法或重复字母，未交卷不暴露原文和答案；共享音轨保留两个活动', async () => {
  const r = await root(), { content } = await buildPrepFixture(r), manifest = await examManifest(content, fixtureExamId), store = createExamStore({ content, directory: join(r, 'learn') })
  const item = gradingItems(manifest, 'co')[0], input = { activityId: 'one', sessionId: 'test', sourceRef: manifest.sourceRef, section: 'co', timed: false }
  expect(manifest.sections.co.audio).toHaveLength(1); expect(manifest.sections.co.audio[0].exercises).toEqual(['8', '9'])
  expect(publicExam(manifest).sections.co).not.toHaveProperty('transcripts'); expect(publicExam(manifest).sections.co.items[0]).not.toHaveProperty('answer')
  expect(await store.start(input)).not.toHaveProperty('transcripts')
  for (const value of ['A,A', 'Z', 'A,,B', 'A B', 'A,']) await expect(store.submit({ activityId: 'one', answers: { [item.itemId]: value } })).rejects.toThrow('作答')
  const result = await store.submit({ activityId: 'one', answers: {} }); expect(result.transcripts).toHaveLength(1); expect(result.answerPages.length).toBeGreaterThan(0)
})
it('备考书不能模拟考、不进关卡/Boss；分项成绩依旧在目录和我的所用接口可读', async () => {
  const r = await root(), { content } = await buildPrepFixture(r), manifest = await examManifest(content, fixtureExamId), store = createExamStore({ content, directory: join(r, 'learn') })
  // Even a fabricated complete four-section prep manifest must remain ineligible.
  for (const s of ['ce', 'pe', 'po']) manifest.sections[s] = structuredClone(manifest.sections.co)
  expect(mockEligibility(manifest).eligible).toBe(false)
  await expect(store.mockStart({ mockId: 'mock-test', sourceRef: manifest.sourceRef })).rejects.toThrow()
  await store.start({ activityId: 'attempt', sessionId: 'test', sourceRef: manifest.sourceRef, section: 'co', timed: false })
  await store.submit({ activityId: 'attempt', answers: {} })
  const real = await examManifest(content, fixtureExamId), manual = gradingItems(real, 'co').find((i) => !i.auto)
  await store.selfGrade({ activityId: 'attempt', itemId: manual.itemId, points: 1 })
  expect((await store.summaries([real]))[fixtureExamId].co.best.score).toBe(1)
  expect(await store.mockSummaries([real])).toEqual({ mocks: {}, levels: {} })
  expect(real.fingerprint).toBe(manifestFingerprint(real))
})
it('不写私有原件或仓库，输入改变拒绝建库，复制后回读与原件保持一致', async () => {
  const r = await root(), { content, paired, work } = await buildPrepFixture(r)
  await expect(privateOutput(process.cwd())).rejects.toThrow()
  await expect(privateOutput('/tmp/private-data/output')).rejects.toThrow()
  const before = await readFile(join(paired, 'paired.json'))
  const target = join(r, 'trial-content'); await installBank({ from: content, to: target })
  expect((await examCatalogue(target)).map((m) => m.id)).toEqual([fixtureExamId])
  expect(await readFile(join(paired, 'paired.json'))).toEqual(before)
  await expect(installBank({ from: content, to: target })).rejects.toThrow('已有')
  await writeJson(join(work, 'prep-inventory/abc-delf-b2.json'), {})
  await expect(buildBank({ from: paired, to: join(r, 'new-content') })).rejects.toThrow('来源已变化')
})
it('无音轨对应的活动不上线；只读数据不能靠改 stored fingerprint 外的状态冒充 agree', async () => {
  const r = await root(), { paired } = await writePrepFixture(r), data = await readPaired(paired)
  data.mappings.forEach((m) => { m.linked = false })
  const { fingerprint: _ignored, ...rest } = data; void _ignored
  data.fingerprint = digest(JSON.stringify(rest)); await writeJson(join(paired, 'paired.json'), data)
  const result = await buildBank({ from: paired, to: join(r, 'content') })
  expect(result.built).toHaveLength(0); expect(result.skipped).toHaveLength(2)
})
it('旧 OCR 输入不能进入离线切分', async () => {
  const r = await root(), source = await writePrepFixture(r), cache = join(source.work, 'books/.cache/abc-delf-b2')
  const file = join(cache, 'questions-1.text.json'), page = await readJson(file); page.origin = 'pdf-text-layer'; await writeJson(file, page)
  const recognized = await readJson(join(cache, 'recognized.json')); recognized.documents.questions.pages[0].textHash = digest(await readFile(file)); const { fingerprint: _old, ...body } = recognized; void _old; recognized.fingerprint = digest(JSON.stringify(body)); await writeJson(join(cache, 'recognized.json'), recognized)
  await expect(splitBook({ book: 'abc-delf-b2', fromWork: source.work, to: join(r, 'rejected') })).rejects.toThrow('必须重新 Vision')
})
it('Entraînez 阅读也走切分、正文盲做和考试建库；不借听力音轨或答案册原文', async () => {
  const r = await root(), { paired, content } = await buildPrepFixture(r, { book: 'entrainez-delf-b2', section: 'ce' })
  const data = await readPaired(paired), manifest = await examManifest(content, 'entrainez-delf-b2-ce-part-1')
  expect(data.contexts.every((c) => c.complete && c.pages.every((p) => p.role === 'questions'))).toBe(true)
  expect(manifest.sections.ce).toMatchObject({ practice: true, total: 4, autoPoints: 3, audio: [], transcriptPages: [] })
  expect(manifest.sections.co.practice).toBe(false)
  expect(planBlind(data).estimate.requests).toBe(2)
})
it('字母题号的判断表采用表头选项，分组答案能逐小题对齐', () => {
  const q = ocrPage('questions', 1, 'Activité 6\nVrai / Faux / On ne sait pas\na. Le cube roule.\nb. Le disque dort.'), a = ocrPage('answers', 1, 'Activité 6\nVrai : b – Faux : a')
  const split = splitPages('entrainez-delf-b2', [q, a], { ranges: ['questions', 'answers'].map((role) => ({ role, from: 1, to: 1, section: 'ce', part: 'part-1', mode: role === 'questions' ? 'exercises' : 'answers', locked: true })) })
  const pair = pairActivities(split.activities, split.answers)[0]
  expect(pair.status).toBe('paired')
  expect(pair.items.map((i) => [i.type, i.answer])).toEqual([['judgement', 'Faux'], ['judgement', 'Vrai']])
  expect(pair.items[0].options).toEqual(['Vrai', 'Faux', 'On ne sait pas'])
})
it('ABC 进入阅读先回到方法章状态；全书样题的听读保持 sample 分组', () => {
  const p = ocrPage('questions', 1, "Compréhension de l'oral\nD comme DELF\nActivité 2\n1. Notez un cube.\nCompréhension des écrits\nActivité 1\nD comme DELF\nActivité 3\n1. Notez une bille.\nÉpreuves types\nCompréhension de l'oral\nActivité 1\n1. Notez un rond.\nCompréhension des écrits\nActivité 1\n1. Notez un carré.")
  expect(splitPages('abc-delf-b2', [p]).activities.map((a) => a.key)).toEqual(['co:part-1:2', 'ce:part-1:3', 'co:sample:1', 'ce:sample:1'])
})
it('开放表格的一条字母提示不变成选择限制，仍允许文字作答', () => {
  const page = ocrPage('questions', 1, 'Activité 1 Complétez le tableau\n1. Notez une idée.\na. Indication inventée.')
  const split = splitPages('entrainez-delf-b2', [page], { ranges: [{ role: 'questions', from: 1, to: 1, section: 'ce', part: 'part-1', mode: 'exercises', locked: true }] })
  expect(split.activities[0].items[0]).toMatchObject({ type: 'open', options: [] })
})
it('边界明确且逐行清晰的原文可盲做；末段边界未知仍须审核', () => {
  const q = activity('co:part-1:1', ['1']), pair = { ...q, question: q }, page = { ...ocrPage('answers', 1, 'Une narration inventée complète.'), image: '/fixture.png' }
  const passage = { section: 'co', part: 'part-1', activities: ['1'], role: 'answers', pages: [1], lines: [page.lines[0]], boundary: 'next-document' }
  const source = { audio: [{ track: 1, part: 'part-1', activities: ['1'] }] }
  expect(bindContexts('abc-delf-b2', [pair], [passage], [page], source).contexts[0].complete).toBe(true)
  passage.boundary = 'document-end'
  expect(bindContexts('abc-delf-b2', [pair], [passage], [page], source).contexts[0].complete).toBe(false)
})
