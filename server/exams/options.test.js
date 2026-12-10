// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { candidateChoiceLetters, choiceOptions, validateSection } from '../../scripts/content/exams/parse.mjs'
import { applyOptionUpdate, optionPatch, planOptionUpdate } from '../../scripts/content/exams/update-options.mjs'
import { manifestFingerprint } from '../../scripts/content/exams/production-text.mjs'
import { fixtureId, writeFixtureSource } from '../../scripts/content/exams/fixture.mjs'
import { importExams } from '../../scripts/content/exams/import.mjs'

const choice = (answer, reference = `${answer}. Astre inventé.`) => ({ type: 'choice', answer, reference })
const binary = [choice('A', 'A. Vrai. 2 points'), choice('B', 'B. Faux. 2 points')]
let root
afterEach(async () => { if (root) { await rm(root, { recursive: true, force: true }); root = undefined } })
it('成对判断词给 A、B；缺乏完整证据保留至少 C，出现 D 保留 D', () => {
  expect(choiceOptions(binary)).toEqual(['A', 'B'])
  expect(choiceOptions([choice('B', 'B. Oui 1 point'), choice('A', 'A. Non 1 point')])).toEqual(['A', 'B'])
  expect(choiceOptions([binary[0], binary[0]])).toEqual(['A', 'B']) // A binary exercise can have only one letter in its answers.
  for (const items of [[choice('A'), choice('C')], [choice('A'), choice('B')], [binary[0], choice('B', 'B. Vrai 2 points')], [binary[0], choice('B', 'B. Non 2 points')], [binary[0], binary[1], choice('A', 'A. Faux 2 points')]]) expect(choiceOptions(items)).toEqual(['A', 'B', 'C'])
  expect(choiceOptions([...binary, choice('D')])).toEqual(['A', 'B', 'C', 'D'])
})
it('以当前题考生册的完整字母为准；残缺字母不误当两选项', () => {
  expect(choiceOptions(binary, 'A. Astre. B. Graine. C. Nuage. D. Cristal.')).toEqual(['A', 'B', 'C', 'D'])
  expect(choiceOptions([choice('D')], 'a) Nuage\nb) Lune')).toEqual(['A', 'B'])
  expect(candidateChoiceLetters('A [ ] Astre\nB [ ] Nuage\nC [ ] Lune')).toEqual(['A', 'B', 'C'])
  expect(choiceOptions(binary, 'A. Nuage C. Lune')).toEqual(['A', 'B'])
  expect(choiceOptions([choice('A'), choice('C')], 'A. Nuage C. Lune')).toEqual(['A', 'B', 'C'])
  expect(choiceOptions([choice('C')], 'a) Décrivez une planète imaginaire.\n___________\nb) Inventez un nom.\n___________')).toEqual(['A', 'B', 'C'])
})
it('新选项不改变自动判分资格，按题优先采用考生册', () => {
  const answerPages = [{ text: 'EXERCICE 9 4 points\n1 A. Vrai 2 points\n2 B. Faux 2 points', hasText: true }]
  const candidatePages = [{ text: 'EXERCICE 9 4 points\n1. Un satellite inventé ?\nA. Clair. B. Sombre. C. Rose.\n2. Un astre inventé ?', hasText: true }]
  const section = validateSection({ exam: fixtureId, section: 'co', answerPages, candidatePages, total: 4 })
  expect(section.autoCount).toBe(2); expect(section.autoPoints).toBe(4)
  expect(section.exercises[0].items.map((i) => i.options)).toEqual([['A', 'B', 'C'], ['A', 'B']])
})
it('原地补丁只改选项和指纹，保留写作口语补充；干跑不写，更新先备份且拒绝旧计划', async () => {
  root = await mkdtemp(join(tmpdir(), 'qa16-options-'))
  const source = join(root, 'source'), content = join(root, 'content'), backup = join(root, 'backup')
  await writeFixtureSource(source)
  const imported = await importExams({ from: source, to: content, report: join(root, 'import.md'), dryRun: true })
  const manifest = imported.manifests[0]
  manifest.dryRun = false
  manifest.sections.co.exercises = [{ number: '99', items: binary.map((item, i) => ({ ...item, itemId: `authored-${i}`, number: String(i + 1), options: ['A', 'B', 'C'], points: 2, auto: true })) }]
  for (const code of ['pe', 'po']) Object.assign(manifest.sections[code], { promptText: `Consigne ${code} entièrement inventée.`, rubricText: 'Barème inventé.', rubricSource: 'authored-donor', rubricSupplement: 'authored-supplement' })
  manifest.fingerprint = manifestFingerprint(manifest)
  const path = join(content, 'exams', manifest.id, 'manifest.json'), raw = JSON.stringify(manifest)
  await writeFile(path, raw)
  const untouched = structuredClone(manifest); untouched.id = 'delf-a1-qa16-untouched'
  untouched.sections.co.exercises = []; untouched.sections.ce.exercises = []; untouched.fingerprint = manifestFingerprint(untouched)
  const otherPath = join(content, 'exams', untouched.id, 'manifest.json'), otherRaw = JSON.stringify(untouched)
  await mkdir(join(content, 'exams', untouched.id)); await writeFile(otherPath, otherRaw)
  const plan = await planOptionUpdate({ content, source })
  expect(plan.report).toMatchObject({ checked: 2, changed: 1 })
  expect(plan.report.entries.filter((e) => e.beforeFingerprint !== e.afterFingerprint)).toHaveLength(1)
  expect(await readFile(path, 'utf8')).toBe(raw)
  expect(await readdir(root)).not.toContain('backup')
  expect(plan.report.entries.find((e) => e.id === manifest.id).changes).toHaveLength(2)
  const patched = optionPatch(manifest, {}).updated
  const withoutPatch = structuredClone(patched)
  withoutPatch.fingerprint = manifest.fingerprint
  withoutPatch.sections.co.exercises[0].items.forEach((i) => { i.options = ['A', 'B', 'C'] })
  expect(withoutPatch).toEqual(manifest)
  await expect(applyOptionUpdate(plan, { expected: { ...plan.report, changed: 99 }, backup })).rejects.toThrow('干跑结果已变化')
  expect(await readFile(path, 'utf8')).toBe(raw)
  await applyOptionUpdate(plan, { expected: plan.report, backup })
  expect(await readFile(join(backup, `${manifest.id}.json`), 'utf8')).toBe(raw)
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(patched)
  expect(await readFile(otherPath, 'utf8')).toBe(otherRaw)
  expect((await planOptionUpdate({ content, source })).report.changed).toBe(0)
})
