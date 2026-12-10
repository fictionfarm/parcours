// @vitest-environment node
// Authored fixtures only. No excerpts from the private books.
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writePrepFixture, fixtureCompletion, fixtureExamId, ocrPage } from '../../scripts/content/books/prep/fixture.mjs'
import { readPaired, bindContexts } from '../../scripts/content/books/prep/import.mjs'
import { blind, planBlind, review, readBlind, contextMetadata, itemFingerprint } from '../../scripts/content/books/prep/blind.mjs'
import { buildBank, planBank, reviewedItems } from '../../scripts/content/books/prep/bank.mjs'
import { documentHeader, entrainezAudioDocuments, suggestAudioAlignment, abcAudioAudit } from '../../scripts/content/books/prep/audio.mjs'
import { splitPages } from '../../scripts/content/books/prep/parse.mjs'
import { readJson, writeJson, digest } from '../../scripts/content/books/storage.mjs'
import { examManifest, gradingItems, publicExam } from './content.mjs'
import { createExamStore } from './store.mjs'

const roots = []
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'prep-review3-'))
  roots.push(root)
  const { paired } = await writePrepFixture(root)
  return { root, paired, data: await readPaired(paired) }
}
async function save(paired, data) {
  const { fingerprint: _old, ...body } = data
  void _old
  data.fingerprint = digest(JSON.stringify(body))
  await writeJson(join(paired, 'paired.json'), data)
}
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

it('低置信度候选原文参加盲做，计划、保存结果、离线复算和审核保留标注', async () => {
  const { root, paired, data } = await fixture()
  const page = ocrPage('answers', 2, 'Un satellite inventé observe une bille.')
  page.lines[0].confidence = 0.5; page.lines[0].uncertain = true
  const links = bindContexts(data.book, data.pairs, [], [page], data.inventory, { contexts: [{
    keys: data.pairs.map((p) => p.key), role: 'answers', lineIds: [page.lines[0].id], complete: false,
  }] })
  data.contexts = links.contexts
  await save(paired, data)
  const plan = planBlind(data)
  expect(plan.estimate).toMatchObject({ requests: 2, items: 3 })
  expect(plan.requests.every((r) => r.context.status === 'candidate' && r.context.confidence.minimum === 0.5)).toBe(true)
  const complete = vi.fn(fixtureCompletion), results = join(root, 'blind')
  await blind({ from: paired, to: results, run: true, complete })
  expect(complete).toHaveBeenCalledTimes(2)
  expect((await readJson(join(results, 'results.json'))).results[0].context).toMatchObject({ status: 'candidate', complete: false })
  expect((await readBlind(data, results)).results[0].context.confidence.lowLines).toEqual([{ lineId: page.lines[0].id, confidence: 0.5 }])
  await review({ from: paired, results, to: join(root, 'review') })
  const audit = await readJson(join(root, 'review/review.json'))
  expect(audit.items).toHaveLength(0)
  expect(audit.contextWarnings).toHaveLength(2)
  // Agreement still grants automatic grading. Candidate status alone does not.
  expect([...reviewedItems(data, await readBlind(data, results)).values()].flat().filter((i) => i.verification === 'agree')).toHaveLength(3)
  expect([...reviewedItems(data, { results: [] }).values()].flat().every((i) => i.verification === 'self')).toBe(true)
})

it('人工已核定原文与自动有界候选区分，低置信度只记审核提示', async () => {
  const { data } = await fixture(), page = ocrPage('answers', 2, 'Un cercle fictif brille.')
  page.lines[0].confidence = 0.5; page.lines[0].uncertain = true
  const keys = data.pairs.map((p) => p.key)
  const supplied = bindContexts(data.book, data.pairs, [], [page], data.inventory, { contexts: [{ keys, role: 'answers', lineIds: [page.lines[0].id], complete: true, evidence: 'authored verification' }] })
  expect(supplied.contexts[0]).toMatchObject({ complete: true, status: 'confirmed', confidence: { minimum: 0.5 } })
  const passage = { section: 'co', part: 'part-1', activities: ['8', '9'], role: 'answers', pages: [2], lines: [page.lines[0]], boundary: 'next-document' }
  const automatic = bindContexts(data.book, data.pairs, [passage], [page], data.inventory)
  expect(automatic.contexts[0]).toMatchObject({ complete: true, status: 'candidate' })
  expect(contextMetadata({ text: 'authored', complete: true, reason: 'bounded-ocr-segment' }).status).toBe('candidate')
})

it.each(['', '  \n '])('没有原文段时跳过且记录原因（%j）', async (text) => {
  const { data } = await fixture()
  data.contexts.forEach((c) => { c.text = text })
  expect(planBlind(data).requests).toHaveLength(0)
  expect(planBlind(data).skipped.map((s) => s.reason)).toEqual(Array(3).fill('missing-context'))
})

it('候选原文保留配对和答案选项限制，识别疑点只标注', async () => {
  const { data } = await fixture()
  data.contexts.forEach((c) => { c.status = 'candidate'; c.complete = false })
  data.pairs[0].status = 'count-mismatch'
  data.pairs[1].items[0].uncertain = true
  data.pairs[1].answer.uncertain = true
  const plan = planBlind(data)
  expect(plan.skipped.map((s) => s.reason)).toEqual(['count-mismatch', 'count-mismatch'])
  expect(plan.requests[0].warnings).toEqual({ uncertainItems: ['1'], answerUncertain: true })
  data.pairs[1].items[0].options = []
  expect(planBlind(data).skipped.at(-1).reason).toBe('unclear-question-or-answer')
})

it('整组自评建库、公开题卡、交卷与重读保留分值、完整参考及答案页，两种状态分别统计', async () => {
  const { root, paired, data } = await fixture(), [mismatch, missing] = data.pairs
  mismatch.status = 'count-mismatch'
  mismatch.answer.text = '1. Une planète imaginaire.\n2. Un dragon géométrique.\n3. Un cercle inventé.'
  mismatch.answer.lines = [{ id: 'authored-reference', text: mismatch.answer.text }]
  missing.status = 'no-answer'; missing.answer = null; missing.answerPages = []
  await save(paired, data)
  const content = join(root, 'content'), built = await buildBank({ from: paired, to: content })
  expect(built.built[0]).toMatchObject({ activities: 2, items: 2, points: 4, automatic: 0, self: 2, groupedSelf: { 'count-mismatch': 1, 'no-answer': 1 } })
  const manifest = await examManifest(content, fixtureExamId), items = gradingItems(manifest, 'co')
  expect(manifest.sections.co.total).toBe(4)
  expect(manifest.sections.co.exercises.map((e) => e.total)).toEqual([3, 1])
  expect(items.map((i) => [i.number, i.points, i.auto, i.answer])).toEqual([['整组', 3, false, null], ['整组', 1, false, null]])
  const shown = publicExam(manifest).sections.co.items
  expect(shown[0].points).toBe(3); expect(shown[0]).not.toHaveProperty('reference')
  const directory = join(root, 'learn'), store = createExamStore({ content, directory })
  await store.start({ activityId: 'group', sessionId: 'test', sourceRef: manifest.sourceRef, section: 'co', timed: false })
  const result = await store.submit({ activityId: 'group', answers: {} })
  expect(result.items[0].reference).toBe(mismatch.answer.text)
  expect(result.items[1].reference).toContain('原页')
  expect(result.answerPages).toHaveLength(1)
  await store.selfGrade({ activityId: 'group', itemId: items[0].itemId, points: 2.5 })
  await store.selfGrade({ activityId: 'group', itemId: items[1].itemId, points: 1 })
  expect(await createExamStore({ content, directory }).result('group')).toMatchObject({ score: 3.5, total: 4, complete: true })
})

it.each(['count-mismatch', 'no-answer'])('零题目小题的 %s 活动优先采用答案数，缺答案时保留一分', async (status) => {
  const { data } = await fixture(), pair = data.pairs[0]
  pair.status = status; pair.question.items = []; pair.items = []
  if (status === 'no-answer') pair.answer = null
  expect(planBank(data).groups.get('co-part-1')[0].items[0]).toMatchObject({ number: '整组', points: status === 'no-answer' ? 1 : 3, groupedFrom: status, verification: 'self' })
})

it.each(['count-mismatch', 'no-answer'])('缺音轨的 %s 听力活动不进入建库计划', async (status) => {
  const { data } = await fixture()
  data.pairs.forEach((p) => { p.status = status })
  data.mappings.forEach((m) => { m.track = null })
  expect(planBank(data).groups.size).toBe(0)
  expect(planBank(data).skipped.map((s) => s.reason)).toEqual(Array(2).fill('unlinked-audio-or-transcript'))
})

it('阅读整组自评不依赖音轨，已有 omit 继续排除整个未配对活动', async () => {
  const { data } = await fixture(), pair = data.pairs[0]
  pair.question.section = 'ce'; pair.status = 'count-mismatch'; data.mappings = []
  expect(planBank(data).groups.get('ce-part-1')[0].items[0].points).toBe(3)
  const item = pair.items[0], decisions = { book: data.book, sourceFingerprint: data.fingerprint, decisions: [{ key: pair.key, number: item.number,
    itemFingerprint: itemFingerprint(data, pair, item), decision: 'omit', reason: 'authored exclusion', evidence: 'fixture' }] }
  expect(planBank(data, reviewedItems(data, { results: [] }, decisions)).skipped).toContainEqual({ key: pair.key, reason: 'omitted' })
})

it('旧备考书普通小题仍按一分，整组采用正整数分值', async () => {
  const { data } = await fixture()
  const items = [
    { ...data.pairs[0].items[0], itemId: 'old', points: 5 },
    { itemId: 'group', number: '整组', type: 'open', points: 4, options: [] },
    { itemId: 'missing', number: '整组', type: 'open', options: [] },
  ]
  expect(gradingItems({ category: 'prep-book', sections: { co: { exercises: [{ number: '1', items }] } } }, 'co').map((i) => i.points)).toEqual([1, 4, 1])
})

it('原文范围支持 et，正常切分同时绑定两个活动', () => {
  expect(documentHeader('Document sonore n° 8 page 32 (activités 6 et 7)')).toMatchObject({ document: 8, questionPage: 32, activities: ['6', '7'] })
  const page = ocrPage('answers', 2, 'Document sonore n° 8 page 32 (activités 6 et 7)\nUne étoile artificielle chante.')
  const split = splitPages('entrainez-delf-b2', [page], { ranges: [{ role: 'answers', from: 2, to: 2, section: 'co', mode: 'transcript', locked: true }] })
  expect(split.passages[0].activities).toEqual(['6', '7'])
})

it('音轨原文统计按出现顺序，口语按活动细分并排除，输出只含元数据', () => {
  const pages = [
    ocrPage('answers', 2, 'Document sonore n° 8 page 32 (activités 6 et 7)\nDeux lunes dansent.'),
    ocrPage('answers', 11, 'Documents sonores n° 1 page 140\nActivité 201\nUne sphère chante.\nPage 141\nActivité 202\nUn triangle écoute.'),
  ]
  const documents = entrainezAudioDocuments(pages)
  expect(documents.map((d) => [d.section, d.document, d.activities, d.wordCount])).toEqual([
    ['co', 8, ['6', '7'], 3], ['po', 1, ['201'], 3], ['po', 1, ['202'], 3],
  ])
  expect(documents[2].questionPage).toBe(141)
  expect(JSON.stringify(documents)).not.toContain('sphère')
  const rows = suggestAudioAlignment(documents, [3, 1, 2].map((track) => ({ track, durationSeconds: 5 })))
  expect(rows.map((r) => r.suggestedTrack)).toEqual([1, 2, 3])
  expect(rows.map((r) => r.excluded)).toEqual([false, true, true])
})

it('音轨建议用时长与词数标记异常，文档号重复或重排不决定轨号', () => {
  const documents = [9, 2, 9].map((document, i) => ({ document, section: 'co', wordCount: i === 2 ? 900 : 100 }))
  const rows = suggestAudioAlignment(documents, [4, 5, 6].map((track) => ({ track, durationSeconds: 60 })))
  expect(rows.map((r) => r.suggestedTrack)).toEqual([4, 5, 6])
  expect(rows.map((r) => r.lengthCheck)).toEqual(['within-series-range', 'within-series-range', 'outlier'])
  expect(rows[2].wordsPerMinute).toBe(900)
  expect(suggestAudioAlignment(documents, [{ track: 9, durationSeconds: 60 }]).every((r) => r.suggestedTrack === null)).toBe(true)
  expect(suggestAudioAlignment(documents, [1, 1, 2].map((track) => ({ track, durationSeconds: 60 }))).every((r) => r.suggestedTrack === null)).toBe(true)
})

it('ABC 核对表保留未使用轨、共享原文计数一次且不输出原文', async () => {
  const { data } = await fixture()
  const rows = abcAudioAudit(data, [{ ...data.inventory.audio[0], durationSeconds: 42 }, { track: 20, file: 'fixture-unused.mp3', part: 'part-1', activities: ['30'], durationSeconds: 10 }])
  expect(rows[0]).toMatchObject({ track: 7, linked: true, keys: ['co:part-1:8', 'co:part-1:9'], durationSeconds: 42 })
  expect(rows[1]).toMatchObject({ linked: false, keys: [], wordCount: 0 })
  expect(rows[0]).not.toHaveProperty('text')
})
