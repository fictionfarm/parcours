// @vitest-environment node
// Authored fixtures only, with no excerpts from the private books.
import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { completeOptions, requiresJustification, groupedReference, groupedPoints, answerCount, activityRange } from '../../scripts/content/books/prep/items.mjs'
import { buildBank, installBank, reviewedItems, reuseReviews } from '../../scripts/content/books/prep/bank.mjs'
import { buildPrepFixture, fixtureExamId } from '../../scripts/content/books/prep/fixture.mjs'
import { readPaired } from '../../scripts/content/books/prep/import.mjs'
import { readBlind } from '../../scripts/content/books/prep/blind.mjs'
import { readJson, writeJson, digest, fileHash } from '../../scripts/content/books/storage.mjs'
import { manifestFingerprint } from '../../scripts/content/exams/production-text.mjs'
import { prepAutomatic } from './prep-rules.mjs'
import { publicExam, gradingItems } from './content.mjs'
import { createExamStore } from './store.mjs'

const roots = []
async function root() {
  const path = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'prep-qa17-'))); roots.push(path); return path
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const path of roots.splice(0)) await fs.rm(path, { recursive: true, force: true })
})

it.each([
  ['choice', ['A', 'C'], 'A', ['A', 'B', 'C'], ['B']],
  ['choice', ['A', 'B'], 'C', ['A', 'B', 'C'], ['C']],
  ['multi', ['B', 'D'], 'A,D', ['A', 'B', 'C', 'D'], ['A', 'C']],
  ['multi', ['A', 'B'], 'B,D', ['A', 'B', 'C', 'D'], ['C', 'D']],
])('补全 %s 连续字母，保留原核对门槛（%j）', (type, options, answer, expected, added) => {
  const source = { type, options, answer, verification: 'self', optionText: options.map((value) => ({ value, text: `Objet ${value}` })) }
  const item = completeOptions(source)
  expect(item.options).toEqual(expected); expect(item.supplementedOptions).toEqual(added)
  expect(item.optionText).toEqual(source.optionText)
  expect(source.options).toEqual(options); expect(prepAutomatic(item)).toBe(false)
  expect(prepAutomatic({ ...item, verification: 'reviewed' })).toBe(true)
})
it('补全保留书上与人工修订答案的最大字母，判断题沿用已有选项', () => {
  expect(completeOptions({ type: 'choice', options: ['A', 'B'], answer: 'A' }, 'D').options).toEqual(['A', 'B', 'C', 'D'])
  const judgement = { type: 'judgement', options: ['Vrai', 'Faux'], answer: 'Vrai' }
  expect(completeOptions(judgement)).toBe(judgement)
})

it.each(['Justifiez votre choix.', 'Justification', 'Répondez en citant un passage.'])('判断指令要求理由（%s），即使核对一致也一起自评', (instruction) => {
  const item = { number: 'a', text: 'Le satellite est carré.', type: 'judgement', options: ['Vrai', 'Faux'], answer: 'Faux', verification: 'agree' }
  expect(requiresJustification({ instruction, items: [item] }, item)).toBe(true)
  expect(prepAutomatic({ ...item, requiresJustification: true })).toBe(false)
  expect(requiresJustification({ instruction, items: [item] }, { ...item, type: 'choice' })).toBe(false)
})
it('理由要求可来自前导指令、当前小题或嵌套父题，其他小题的要求不外溢', () => {
  const item = { number: '2.a', type: 'judgement', lineIds: ['row'], text: 'La lune roule.' }
  const question = { instruction: '', items: [item], lines: [{ id: 'parent', text: '2. Vrai ou faux ? Justifiez.' }, { id: 'row', text: item.text }] }
  expect(requiresJustification(question, item)).toBe(true)
  expect(requiresJustification({ instruction: '', items: [item], lines: [] }, { ...item, text: `${item.text}\nJustification` })).toBe(true)
  const other = { number: '1', type: 'open', lineIds: ['first'], text: 'Justifiez une idée.' }
  expect(requiresJustification({ instruction: '', items: [other, item], lines: [{ id: 'first', text: other.text }, { id: 'row', text: item.text }] }, { ...item, number: '2' })).toBe(false)
  expect(requiresJustification({ instruction: 'Vrai ou faux ?', items: [item] }, item)).toBe(false)
})

it.each([
  ['1. A – 2. C – 3. B', 3],
  ['a., b. et c. Une idée libre.', 3],
  ['1/c ; 2/a ; 3/b ; 4/d', 4],
  ['Vrai : a, c – Faux : b', 3],
  ['Une réponse libre sans numéro.', 0],
  ['', 0],
])('答案侧按明确小题结构计数（%s）', (reference, expected) => {
  expect(answerCount(reference)).toBe(expected)
  const pair = { question: { items: Array(7).fill({}) }, answer: { text: reference } }
  expect(groupedPoints(pair)).toBe(expected || 7)
})
it('整组先去掉活动标题行，再取答案数、题目数、最后一分', () => {
  const answer = { headingLineId: 'title', lines: [
    { id: 'title', text: '99 - note fictive', fromHeading: true },
    { id: 'body', text: '1. A – 2. B – 3. C' },
  ] }
  expect(groupedReference(answer)).toBe('1. A – 2. B – 3. C')
  expect(groupedPoints({ answer, question: { items: [{}, {}] } })).toBe(3)
  expect(groupedPoints({ answer: null, question: { items: [{}, {}] } })).toBe(2)
  expect(groupedPoints({ answer: null, question: { items: [] } })).toBe(1)
})
it.each([
  [['5', '7', '8', '9', '10'], '活动 5、7–10'],
  [['9', '7', '8', '7'], '活动 7–9'],
  [['2', '3', '5', '7', '8'], '活动 2–3、5、7–8'],
  [['5'], '活动 5'],
])('活动范围合并每段连续号（%j）', (numbers, expected) => {
  expect(activityRange(numbers)).toBe(expected)
})

it('旧审核仅在原小题、题目与上下文逐项一致时复用，改名可用、内容变化拒绝', async () => {
  const directory = await root(), fixture = await buildPrepFixture(directory)
  const previous = await readPaired(fixture.paired), state = await readBlind(previous, fixture.results)
  const reviewed = reviewedItems(previous, state), data = structuredClone(previous)
  data.partLabels = { 'co:part-1': '自编部分' }; data.fingerprint = 'new-split'
  expect(reuseReviews(data, previous, reviewed).get(data.pairs[0].key)[0].verification).toBe('agree')
  data.pairs[0].items[0].options.push('D')
  expect(() => reuseReviews(data, previous, reviewed)).toThrow('已变化')
  data.pairs = structuredClone(previous.pairs); data.contexts[0].text = 'Un autre contexte inventé.'
  expect(() => reuseReviews(data, previous, reviewed)).toThrow('已变化')
})

it('正常 bank → 公开题卡 → 交卷 → 自评 → 重读保留补全、理由和整组分值', async () => {
  const directory = await root(), fixture = await buildPrepFixture(directory), data = await readPaired(fixture.paired)
  const first = data.pairs[0], grouped = data.pairs[1]
  first.items[0].options = ['A', 'C']; first.items[0].answer = 'A,B'
  first.items[1].text += '\nJustification'
  grouped.status = 'count-mismatch'
  grouped.answer.lines = [{ id: 'authored-title', fromHeading: true, text: 'Activité 9 Note fictive' }, { id: 'authored-body', text: 'a., b. et c. Une réponse inventée.' }]
  const { fingerprint: _old, ...body } = data; void _old
  data.fingerprint = digest(JSON.stringify(body)); await writeJson(join(fixture.paired, 'paired.json'), data)
  const content = join(directory, 'repaired'), built = await buildBank({ from: fixture.paired, to: content })
  expect(built.built[0]).toMatchObject({ supplemented: 1, justification: 1, points: 6, automatic: 0, self: 4 })
  const manifest = await readJson(join(content, 'exams', fixtureExamId, 'manifest.json')), shown = publicExam(manifest).sections.co.items
  const rebuilt = join(directory, 'repeated-build'); await buildBank({ from: fixture.paired, to: rebuilt })
  expect((await readJson(join(rebuilt, 'exams', fixtureExamId, 'manifest.json'))).fingerprint).toBe(manifest.fingerprint)
  expect(manifest.files.map((file) => file.name)).toEqual(manifest.files.map((file) => file.name).sort((a, b) => a.localeCompare(b, 'en')))
  expect(shown[0].options).toEqual(['A', 'B', 'C']); expect(shown[1].requiresJustification).toBe(true)
  expect(shown[3]).toMatchObject({ number: '整组', points: 3, auto: false })
  expect(shown[3]).not.toHaveProperty('reference')
  const learn = join(directory, 'learn'), store = createExamStore({ content, directory: learn })
  await store.start({ activityId: 'qa17', sessionId: 'qa17', sourceRef: manifest.sourceRef, section: 'co', timed: false })
  const result = await store.submit({ activityId: 'qa17', answers: { [shown[0].itemId]: 'A,B', [shown[1].itemId]: 'Faux\nRaison inventée.' } })
  expect(result.items[1].response).toBe('Faux\nRaison inventée.'); expect(result.items[1].auto).toBe(false)
  expect(result.items[3].reference).toBe('a., b. et c. Une réponse inventée.')
  await store.selfGrade({ activityId: 'qa17', itemId: shown[1].itemId, points: 0.5 })
  await store.selfGrade({ activityId: 'qa17', itemId: shown[3].itemId, points: 2.5 })
  expect(await createExamStore({ content, directory: learn }).result('qa17')).toMatchObject({ score: 3, total: 6 })
  expect(gradingItems(manifest, 'co')[1].auto).toBe(false)
})

async function installationFixture() {
  const directory = await root(), fixture = await buildPrepFixture(directory), target = join(directory, 'trial-content')
  const second = 'abc-delf-b2-co-part-2', source = join(fixture.content, 'exams', fixtureExamId)
  await fs.cp(source, join(fixture.content, 'exams', second), { recursive: true })
  const other = await readJson(join(source, 'manifest.json')); other.id = second
  await writeJson(join(fixture.content, 'exams', second, 'manifest.json'), other)
  await installBank({ from: fixture.content, to: target })
  // Extra files must travel with the complete old directory.
  await fs.writeFile(join(target, 'exams', fixtureExamId, 'old-marker.txt'), 'authored marker')
  const official = join(target, 'exams', 'delf-b2-sujet-1-tp')
  await fs.mkdir(official); await fs.writeFile(join(official, 'manifest.json'), 'authored official sentinel')
  const oldHash = await fileHash(join(target, 'exams', fixtureExamId, 'manifest.json'))
  const updated = await readJson(join(source, 'manifest.json')); updated.sections.co.note = '自编新版本'
  updated.fingerprint = manifestFingerprint(updated); await writeJson(join(source, 'manifest.json'), updated)
  return { directory, source: fixture.content, target, second, official, oldHash, backup: join(directory, 'backup') }
}
it('replace-prep 整目录备份、替换、回读，官方样题不受影响且重试不覆盖备份', async () => {
  const f = await installationFixture()
  await expect(installBank({ from: f.source, to: f.target })).rejects.toThrow('已有')
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/content/books/prep/run.mjs', 'install', '--from', f.source, '--to', f.target, '--replace-prep', '--backup', f.backup])
  const result = JSON.parse(stdout)
  expect(result).toMatchObject({ status: 'installed', replaced: [fixtureExamId, f.second] })
  expect(await fileHash(join(f.backup, fixtureExamId, 'manifest.json'))).toBe(f.oldHash)
  expect(await fs.readFile(join(f.backup, fixtureExamId, 'old-marker.txt'), 'utf8')).toBe('authored marker')
  expect(await fileHash(join(f.target, 'exams', fixtureExamId, 'manifest.json'))).toBe(await fileHash(join(f.source, 'exams', fixtureExamId, 'manifest.json')))
  expect(await fs.readFile(join(f.official, 'manifest.json'), 'utf8')).toBe('authored official sentinel')
  expect((await readJson(join(f.backup, 'install.json'))).status).toBe('installed')
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: f.backup })).rejects.toThrow('EEXIST')
  expect(await fileHash(join(f.backup, fixtureExamId, 'manifest.json'))).toBe(f.oldHash)
})
it('第二份替换中途失败时恢复整批，输出及备份日志明确记录恢复状态', async () => {
  const f = await installationFixture(), rename = fs.rename.bind(fs)
  vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
    if (from.includes('/.prep-') && from.endsWith(`/${f.second}`) && to === join(f.target, 'exams', f.second)) throw Object.assign(new Error('authored I/O failure'), { code: 'EIO' })
    return rename(from, to)
  })
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: f.backup })).rejects.toThrow('rolled-back')
  expect(await fileHash(join(f.target, 'exams', fixtureExamId, 'manifest.json'))).toBe(f.oldHash)
  expect(await fs.readFile(join(f.target, 'exams', fixtureExamId, 'old-marker.txt'), 'utf8')).toBe('authored marker')
  expect((await readJson(join(f.backup, 'install.json'))).restored.sort()).toEqual([fixtureExamId, f.second])
  expect(await fs.readFile(join(f.official, 'manifest.json'), 'utf8')).toBe('authored official sentinel')
  expect((await fs.readdir(join(f.target, 'exams'))).some((id) => id.startsWith('.prep'))).toBe(false)
})
it('恢复本身失败时保留备份并报告待恢复目录', async () => {
  const f = await installationFixture(), rename = fs.rename.bind(fs)
  const remove = fs.rm.bind(fs), cleanupWarning = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(fs, 'rm').mockImplementation(async (path, options) => {
    if (/\/\.prep-[^/]+$/u.test(path)) throw Object.assign(new Error('authored cleanup failure'), { code: 'EIO' })
    return remove(path, options)
  })
  vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
    if (from.endsWith(`/${f.second}`) && (from.includes('/.prep-') || from.startsWith(f.backup))) throw Object.assign(new Error('authored restore failure'), { code: 'EIO' })
    return rename(from, to)
  })
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: f.backup })).rejects.toThrow('recovery-needed')
  expect((await readJson(join(f.backup, 'install.json'))).recoveryErrors).toEqual([{ id: f.second, operation: 'restore-backup', code: 'EIO' }])
  expect(await fs.stat(join(f.backup, f.second, 'manifest.json'))).toBeTruthy()
  expect(await fileHash(join(f.target, 'exams', fixtureExamId, 'manifest.json'))).toBe(f.oldHash)
  expect(cleanupWarning).toHaveBeenCalledWith(expect.stringContaining('安装暂存清理失败'))
})
it('替换要求独立新备份、阻止并发，编号或官方分类伪装不能安装', async () => {
  const f = await installationFixture()
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true })).rejects.toThrow('--backup')
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: join(f.target, 'backup') })).rejects.toThrow('互不包含')
  const lock = join(f.target, 'exams', '.prep-install.lock'); await fs.mkdir(lock)
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: f.backup })).rejects.toThrow('安装锁')
  await fs.rmdir(lock)
  const path = join(f.source, 'exams', fixtureExamId, 'manifest.json'), manifest = await readJson(path)
  manifest.id = 'delf-b2-sujet-1-tp'; manifest.category = 'paper'; await writeJson(path, manifest)
  await expect(installBank({ from: f.source, to: f.target, 'replace-prep': true, backup: f.backup })).rejects.toThrow('备考书清单')
  expect(await fileHash(join(f.target, 'exams', fixtureExamId, 'manifest.json'))).toBe(f.oldHash)
})
