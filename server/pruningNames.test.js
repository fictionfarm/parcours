// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pruningDisplayNames } from './pruningNames.mjs'
import { materialName, objectKey, utilitySourceName } from '../src/learn/pruning.mjs'
import { createUtilityService } from './pruning.mjs'
import { createPruningFixture, pruningChunkId } from '../scripts/phase9c/fixture.mjs'
import { authoredChunks } from '../scripts/phase9b/fixture.mjs'

const roots = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
it('resolves chunks, grammar/source/question number and material titles, with an explicit missing-item fallback', () => {
  const ref = { kind: 'textbook', id: 'invented-book', unit: '2', label: 'Livre inventé' }
  const objects = [{ kind: 'chunk', id: 'invented-chunk', source: { kind: 'textbook', bookId: ref.id, unit: ref.unit } },
    { kind: 'grammar', id: 'invented-question-7', sourceRef: ref }, { kind: 'magazine', id: 'invented-article' }, { kind: 'grammar', id: 'missing-id' }]
  const overview = { decisions: objects.map((object) => ({ object })), latest: { candidates: [], sources: [{ source: ref }] } }
  const before = structuredClone(overview)
  const names = pruningDisplayNames(overview, { chunks: [{ ...objects[0], fr: 'En silence', zh: '安静地' }],
    items: [{ id: objects[1].id, grammarTopic: 'negation', sourceRef: ref }],
    materials: [{ kind: 'textbook', id: ref.id, title: 'Livre inventé' }, { kind: 'magazine', id: objects[2].id, title: 'Une page inventée' }] })
  expect(materialName(objects[0], names.objects)).toBe('En silence · 安静地')
  expect(materialName(objects[1], names.objects)).toBe('否定 · Livre inventé · 单元 2 · 第 7 题')
  expect(materialName(objects[2], names.objects)).toBe('Une page inventée')
  expect(materialName(objects[3], names.objects)).toBe('已不在题库里的题 · missing-id')
  expect(utilitySourceName(ref, names.sources)).toBe('Livre inventé · 单元 2')
  expect(overview).toEqual(before)
  expect(materialName(objects[0])).toBe('语块 · invented-chunk') // list/CLI stays ID-only
  expect(utilitySourceName({ kind: 'book', id: 'missing-source' }, names.sources)).toBe('练习书')
})

it('gives each free source group its own name in the source stats (QA 24 saw three rows called 自编题库)', () => {
  const groups = ['grammar-bank', 'original', 'literature', 'writing-corrections'].map((id) => ({ kind: 'free', id }))
  const overview = { decisions: [], latest: { candidates: [], sources: groups.map((source) => ({ source })) } }
  const names = pruningDisplayNames(overview, { records: { attempts: [{ sourceRef: { kind: 'free', id: 'grammar-bank', label: 'Parcours 语法题库' } }] } })
  const shown = groups.map((source) => utilitySourceName(source, names.sources))
  expect(shown).toEqual(['Parcours 语法题库 · 已排进单元', 'Parcours 语法题库 · 自编句子 · 未排进单元', 'Parcours 语法题库 · 文学原句 · 未排进单元', '习作改错句'])
  expect(new Set(shown).size).toBe(groups.length)
})

it('uses actual book exercise numbers and mapped unit names without hashed IDs or question text', () => {
  const object = { kind: 'grammar', id: 'bk-authored' }, origin = { id: 'book:invented:p12:e3:2:1' }
  const item = { id: object.id, origin, source: 'books', sourceRef: { kind: 'book', id: 'invented', page: 12, label: 'Livre inventé' }, prompt: 'NEVER DISPLAY PROMPT' }
  const display = pruningDisplayNames({ decisions: [{ object }] }, { items: [item], bookQuestions: [{ id: origin.id, chapter: { number: 4, title: 'Les questions' } }] })
  expect(materialName(object, display.objects)).toBe('Les questions · Livre inventé · 第 4 章 · 第 12 页 · 练习 3 · 第 2 题 · 第 1 空')
  expect(JSON.stringify(display)).not.toContain('NEVER DISPLAY PROMPT')
  const siteItem = { id: 'af-invented', grammarTopic: 'negation', source: 'acfle', sourceRef: { kind: 'acfle', id: 'invented', label: 'Exercice inventé' }, origin: { id: 'acfle:invented:3', blankIndex: 2 } }
  const siteObject = { kind: 'grammar', id: siteItem.id }
  const siteNames = pruningDisplayNames({ decisions: [{ object: siteObject }] }, { items: [siteItem] })
  expect(materialName(siteObject, siteNames.objects)).toBe('否定 · Exercice inventé · 第 3 题 · 第 2 空')
})

it('reads display names from an isolated authored library and keeps all saved artifacts ID-only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'parcours-fix2-names-')); roots.push(root)
  const content = join(root, 'content'), directory = join(root, 'learn')
  await createPruningFixture(content, directory)
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network in this test'))
  const service = createUtilityService({ directory, content, bank: [] })
  const { list } = await service.generate()
  const candidate = list.candidates.find((row) => row.object.id === pruningChunkId)
  await service.decide(list.id, [{ candidateId: candidate.id, action: 'retire', reason: '自编检查' }], { apply: true })
  const paths = [`pruning/lists/${list.id}.json`, `pruning/lists/${list.id}.md`, 'pruning/decisions.jsonl']
  const before = await Promise.all(paths.map((path) => readFile(join(directory, path), 'utf8')))
  const overview = await service.overview()
  expect(overview.error).toBeUndefined()
  expect(overview.display.objects[objectKey(candidate.object)]).toBe(`${authoredChunks[0].fr} · ${authoredChunks[0].zh}`)
  expect(utilitySourceName(candidate.object.source, overview.display.sources)).toBe('Livre inventé · 单元 0')
  const after = await Promise.all(paths.map((path) => readFile(join(directory, path), 'utf8')))
  expect(after).toEqual(before)
  for (const raw of after) {
    expect(raw).not.toContain(authoredChunks[0].fr)
    expect(raw).not.toContain(authoredChunks[0].zh)
    expect(raw).not.toContain('Livre inventé')
    expect(raw).not.toContain('display')
  }
  expect(network).not.toHaveBeenCalled()
})
