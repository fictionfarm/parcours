// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { parseSampleArguments, runSample } from '../scripts/phase8a/sample.mjs'
import { fixtureCandidates, loadFixtureMaterial, response } from '../tests/fixtures/materialQuestions.mjs'
import { createLearnStore } from './learn.mjs'
const temporary = []
afterEach(async () => { await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
it('dry-run lists only bounded request/token estimates and never invokes providers', async () => {
  const provider = { complete: vi.fn() }, checkProvider = { complete: vi.fn() }
  const config = parseSampleArguments(['--dry-run', '--literature', 'fixture-material-literature:1:2', '--cahiers', 'article-aaaaaaaaaaaaaa', '--level', 'A1'])
  const result = await runSample(config, { loadMaterial: loadFixtureMaterial, provider, checkProvider })
  expect(result.requests).toEqual({ codex: 2, deepseek: 4, totalMaximum: 6 })
  expect(result.estimatedInputTokens).toBeGreaterThan(0)
  expect(result).not.toHaveProperty('text')
  expect(provider.complete).not.toHaveBeenCalled(); expect(checkProvider.complete).not.toHaveBeenCalled()
})
it('uses the production flow with fake providers and writes review rows only outside the repository', async () => {
  const root = await mkdtemp(join(tmpdir(), 'material-sample-test-')); temporary.push(root)
  const source = join(root, 'settings-source'); await createLearnStore(source).saveSettings({ reasoningEffort: 'medium' })
  const result = await runSample({ selections: [{ kind: 'literature', id: 'fixture-material-literature', range: { from: 1, to: 2 } }], level: 'A1', settingsFrom: source, output: join(root, 'review') }, {
    loadMaterial: loadFixtureMaterial, provider: { complete: vi.fn(async () => response(fixtureCandidates())) },
    checkProvider: { complete: vi.fn(async ({ messages }) => { const data = JSON.parse(messages[1].content); return response({ answers: data.questions.map(() => data.text ? 0 : 1) }) }) },
  })
  temporary.push(join(result.directory, '..'))
  expect(result.retained).toBe(6)
  const lines = (await readFile(join(result.output, 'questions.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  expect(lines).toHaveLength(6)
  expect(lines[0]).toMatchObject({ material: { id: 'fixture-material-literature' }, position: { paragraph: 1 }, grading: 'auto', checks: { evidence: true, answer: 'passed', blind: 'passed' } })
  const candidates = (await readFile(join(result.output, 'candidates.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  expect(candidates).toHaveLength(18)
  expect(candidates[0]).toMatchObject({ raw: fixtureCandidates().questions[0], answers: { answer: 0, blind: 1 }, checks: { blind: 'passed', selected: true } })
  // Word-meaning questions are not guessed blind; every comprehension question is.
  expect(candidates.filter((row) => row.question?.kind === 'comprehension').every((row) => row.answers.blind === 1)).toBe(true)
  expect(candidates.filter((row) => row.question?.kind === 'vocabulary').every((row) => row.answers.blind === undefined && row.checks.blind === 'skipped')).toBe(true)
  expect(candidates.filter((row) => !row.checks.selected)).toHaveLength(12)
  expect(await readFile(join(result.output, 'questions.md'), 'utf8')).toContain('阶段 8a 抽查')
  expect((await createLearnStore(source).records()).materialAttempts).toEqual([])
})

it('writes rejected candidates with raw data and every completed check', async () => {
  const root = await mkdtemp(join(tmpdir(), 'material-sample-rejected-')); temporary.push(root)
  const source = join(root, 'settings'); await createLearnStore(source).saveSettings({ reasoningEffort: 'high' })
  const drafted = fixtureCandidates()
  drafted.questions[0] = null
  drafted.questions[1].evidence = 'Une phrase absente.'
  drafted.questions[9].term = 'absent'
  const result = await runSample({ selections: [{ kind: 'literature', id: 'fixture-material-literature', range: { from: 1, to: 2 } }], level: 'A1', settingsFrom: source, output: join(root, 'review') }, {
    loadMaterial: loadFixtureMaterial, provider: { complete: async () => response(drafted) },
    checkProvider: { complete: async ({ messages }) => {
      const data = JSON.parse(messages[1].content)
      return response({ answers: data.questions.map((_, index) => data.text ? index === 0 ? -1 : 0 : index === 0 ? 0 : 1) })
    } },
  })
  temporary.push(join(result.directory, '..'))
  const candidates = (await readFile(join(result.output, 'candidates.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  expect(candidates).toHaveLength(18)
  expect(candidates[0]).toMatchObject({ raw: null, checks: { format: false, answer: 'skipped' } })
  expect(candidates[1]).toMatchObject({ raw: drafted.questions[1], checks: { evidence: false } })
  expect(candidates[9].checks.anchor).toBe(false)
  expect(candidates[2]).toMatchObject({ answers: { answer: -1 }, checks: { answer: 'rejected', blind: 'skipped' } })
  expect(candidates[3]).toMatchObject({ answers: { answer: 0, blind: 0 }, checks: { blind: 'rejected', selected: false } })
})

it.each(['review', '..review'])('refuses repository output %s before contacting providers', async (name) => {
  const source = await mkdtemp(join(tmpdir(), 'material-sample-settings-')); temporary.push(source)
  await createLearnStore(source).saveSettings({ reasoningEffort: 'high' })
  const provider = { complete: vi.fn() }
  await expect(runSample({ selections: [{ kind: 'literature', id: 'fixture-material-literature', range: { from: 1, to: 2 } }], level: 'A1', settingsFrom: source, output: resolve(name) }, {
    loadMaterial: loadFixtureMaterial, provider,
  })).rejects.toThrow('仓库之外')
  expect(provider.complete).not.toHaveBeenCalled()
})

it.each([false, true])('closes the model handle after saving review files and the subprocess exits (failure=%s)', async (fail) => {
  const root = await mkdtemp(join(tmpdir(), 'material-sample-exit-')); temporary.push(root)
  const source = join(root, 'settings'); await createLearnStore(source).saveSettings({ reasoningEffort: 'medium' })
  const output = join(root, 'review')
  const url = (path) => JSON.stringify(pathToFileURL(resolve(path)).href)
  // A referenced timer stands in for the long-lived Codex connection. Without the
  // CLI finally/close, this real Node child cannot exit and the timeout fails the test.
  const script = `
import { sampleMain } from ${url('scripts/phase8a/sample.mjs')}
import { fixtureCandidates, loadFixtureMaterial, response } from ${url('tests/fixtures/materialQuestions.mjs')}
import { readFile } from 'node:fs/promises'
const keepAlive = setInterval(() => {}, 1000)
let closed = false
try {
  const result = await sampleMain(${JSON.stringify(['--literature', 'fixture-material-literature:1:2', '--level', 'A1', '--settings-from', source, '--output', output])}, {
    loadMaterial: loadFixtureMaterial,
    provider: { complete: async () => response(fixtureCandidates()) },
    checkProvider: { complete: async ({ messages }) => {
      if (${fail}) throw new Error('fixture failure')
      const data = JSON.parse(messages[1].content)
      return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
    } },
    closeCodex: async () => {
      await readFile(${JSON.stringify(join(output, 'summary.json'))}, 'utf8')
      await readFile(${JSON.stringify(join(output, 'candidates.jsonl'))}, 'utf8')
      clearInterval(keepAlive)
      closed = true
    },
  })
  console.log(JSON.stringify({ closed, directory: result.directory }))
} catch {
  if (!${fail} || !closed) process.exitCode = 1
  else console.log(JSON.stringify({ closed }))
}
`
  const path = join(root, 'child.mjs'); await writeFile(path, script)
  const { stdout } = await promisify(execFile)(process.execPath, [path], { timeout: 5000 })
  const result = JSON.parse(stdout)
  expect(result.closed).toBe(true)
  if (result.directory) temporary.push(join(result.directory, '..'))
  const candidates = (await readFile(join(output, 'candidates.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  expect(candidates).toHaveLength(18)
  expect(candidates[0]).toMatchObject({ status: fail ? 'failed' : 'ready', checks: { answer: fail ? 'failed' : 'passed' } })
}, 10_000)
