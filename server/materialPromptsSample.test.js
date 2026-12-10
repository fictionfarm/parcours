// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseArguments, runSample, sampleMain, summarizeProgramme } from '../scripts/phase8b/sample.mjs'
import { BLIND_SOURCES } from './blindListening.mjs'
import { createLearnStore } from './learn.mjs'
import { response, fixtureCandidates } from '../tests/fixtures/materialQuestions.mjs'
import { loadPhase8bMaterial, promptFixture, rfiPageUrl } from '../tests/fixtures/materialPrompts.mjs'
let root
const runs = []
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'material-prompts-sampler-')) })
afterEach(async () => { await Promise.all([root, ...runs.splice(0)].map((path) => rm(path, { recursive: true, force: true }))) })
it('dry-runs references and RSS without reading private sources or any network/model calls', async () => {
  const fetchFeed = vi.fn(), provider = { complete: vi.fn() }, loadMaterial = vi.fn(), closeCodex = vi.fn()
  const result = await sampleMain(['--mode', 'prompts', '--rfi', rfiPageUrl, '--rss', '2', '--dry-run'], { fetchFeed, provider, loadMaterial, closeCodex })
  expect(result).toMatchObject({ maximumMaterials: 11, requests: { codexMaximum: 11, deepseekMaximum: 0 } })
  expect(fetchFeed).not.toHaveBeenCalled(); expect(loadMaterial).not.toHaveBeenCalled(); expect(provider.complete).not.toHaveBeenCalled(); expect(closeCodex).toHaveBeenCalledOnce()
})
it('rejects malformed CLI and unsafe output before fetching sources', async () => {
  for (const args of [['--rss', '-1'], ['--mode', 'other'], ['--level', 'C9'], ['--unknown', 'x']]) expect(() => parseArguments(args)).toThrow()
  const settings = join(root, 'settings')
  await createLearnStore(settings).saveSettings({ reasoningEffort: 'medium' })
  const fetchFeed = vi.fn()
  await expect(runSample({ ...parseArguments(['--rss', '1']), settingsFrom: settings, output: './private-review' }, { fetchFeed })).rejects.toThrow('仓库之外')
  expect(fetchFeed).not.toHaveBeenCalled()
})
it('selects newest episodes from exactly five approved feeds and writes prompt positions and reports outside the repo', async () => {
  const settings = join(root, 'settings')
  await createLearnStore(settings).saveSettings({ reasoningEffort: 'medium' })
  const fetchFeed = vi.fn(async (source) => [1, 3, 2].map((day) => ({ pageUrl: `${source.publisherUrl}2026110${day}-invented`, publishedAt: `2026-11-0${day}` })))
  const result = await runSample({ ...parseArguments(['--mode', 'prompts', '--rss', '1']), settingsFrom: settings, output: join(root, 'review') },
    { fetchFeed, loadMaterial: loadPhase8bMaterial, provider: { complete: async () => response(promptFixture()) } })
  runs.push(join(result.directory, '..'))
  expect(fetchFeed.mock.calls.map(([source]) => source.id)).toEqual(BLIND_SOURCES.map((source) => source.id))
  const selection = JSON.parse(await readFile(join(result.output, 'selection.json'), 'utf8'))
  expect(selection).toHaveLength(5); expect(selection.every((entry) => entry.pageUrl.endsWith('20261103-invented'))).toBe(true)
  const rows = (await readFile(join(result.output, 'prompts.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  expect(rows).toHaveLength(10)
  expect(rows.every((row) => row.positions.length && row.checks.evidence && row.explanationZh && row.anglesZh.length)).toBe(true)
  expect(result.byKind.rfi.completePairs).toBe(5)
  expect(await readFile(join(result.output, 'prompts.md'), 'utf8')).toContain('中文说明')
  expect((await createLearnStore(settings).records()).writing).toEqual([])
})
it('keeps insufficient and failed outcomes separate and continues through source failures', async () => {
  const settings = join(root, 'settings')
  await createLearnStore(settings).saveSettings({ reasoningEffort: 'low' })
  const inputs = [{ kind: 'rfi', pageUrl: rfiPageUrl }, { kind: 'cahiers', id: 'fails' }]
  await writeFile(join(root, 'selection.json'), JSON.stringify(inputs))
  const result = await runSample({ ...parseArguments(['--selection', join(root, 'selection.json')]), settingsFrom: settings, output: join(root, 'review') }, {
    loadMaterial: (input) => { if (input.id === 'fails') throw new Error('private source diagnostics'); return loadPhase8bMaterial(input) },
    provider: { complete: async () => response(fixtureCandidates()) },
    // The answer check disagrees with every key, so no choice question is left.
    checkProvider: { complete: async ({ messages }) => { const data = JSON.parse(messages[1].content); return response({ answers: data.questions.map(() => data.text ? 1 : 0) }) } },
  })
  runs.push(join(result.directory, '..'))
  expect(result.failed).toBe(1)
  const summary = await readFile(join(result.output, 'summary.json'), 'utf8')
  expect(summary).not.toContain('private source diagnostics')
  expect(JSON.parse(summary).byProgramme['rfi-un-mot']).toMatchObject({ insufficient: 1, failed: 0, insufficientRate: 1 })
  expect(summarizeProgramme([{ programme: 'rfi-un-mot', status: 'failed' }])['rfi-un-mot'].insufficientRate).toBeNull()
})
