// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { parseArguments, runSample, externalOutput } from '../scripts/listening-v2/sample.mjs'
import { transcript, fixtureInput, provider, guessProvider, retellConnection, retellText } from '../scripts/listening-v2/fixture.mjs'
import { createLearnStore } from './learn.mjs'
const roots = []
const root = async () => { const dir = await mkdtemp(join(tmpdir(), 'listening-sample-test-')); roots.push(dir); return dir }
afterEach(async () => { await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))) })
it('dry-run estimates two episodes in each programme without reading sources, settings or retell text', async () => {
  const fetchFeed = vi.fn(), fetchTranscript = vi.fn(), complete = vi.fn()
  const result = await runSample(parseArguments(['--rss', '2', '--dry-run']), { fetchFeed, fetchTranscript, provider: { complete } })
  expect(result).toMatchObject({ maximumEpisodes: 10, requests: { codexMaximum: 10, deepseekBlindMaximum: 10 } })
  expect(fetchFeed).not.toHaveBeenCalled(); expect(fetchTranscript).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled()
})
it('rejects repository output and misplaced retell selection', async () => {
  await expect(externalOutput(join(process.cwd(), 'review'))).rejects.toThrow('仓库之外')
  await expect(externalOutput(fileURLToPath(new URL('..', import.meta.url)))).rejects.toThrow('仓库之外')
  await expect(runSample({ selections: [], rss: 2, dryRun: true, retellFile: '/tmp/not-read' })).rejects.toThrow('只用于一条')
})
it('runs fake requests through the real engine, saves quote checks outside repo, and leaves settings source untouched', async () => {
  const dir = await root(), store = createLearnStore(join(dir, 'source-profile'))
  await store.saveSettings({ reasoningEffort: 'medium' })
  const settings = await readFile(join(store.directory, 'settings.json'), 'utf8')
  const retellFile = join(dir, 'retell.txt'); await writeFile(retellFile, retellText)
  const result = await runSample({ selections: [fixtureInput()], rss: 0, dryRun: false, settingsFrom: store.directory, output: join(dir, 'review'), retellFile },
    { fetchTranscript: async () => transcript, provider, guessProvider, connection: retellConnection })
  roots.push(result.directory.slice(0, -'/learn'.length))
  expect(result).toMatchObject({ attempted: 1, ready: 1, failed: 0 })
  const review = JSON.parse(await readFile(join(result.output, 'sample-1.json'), 'utf8'))
  expect(review.checks.questions.every((q) => q.matched)).toBe(true)
  expect(review.checks.points.every((p) => p.matched)).toBe(true)
  expect(JSON.parse(await readFile(join(result.output, 'retell-1.json'), 'utf8')).points.covered).toBe(2)
  expect(await readFile(join(store.directory, 'settings.json'), 'utf8')).toBe(settings)
  expect((await store.records()).listening).toEqual([])
})
