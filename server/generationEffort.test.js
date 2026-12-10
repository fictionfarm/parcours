// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chosenEffort } from './generationPreferences.mjs'
import { createGenerationConnection } from './generationProvider.mjs'
import { validateCodexEffort } from './codexPreferences.mjs'
import { createLearnStore } from './learn.mjs'
import { listeningQuestions } from './listeningQuestions.mjs'
import { transcript, fixtureInput, provider, guessProvider } from '../scripts/listening-v2/fixture.mjs'

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })

/** A Claude SDK stand-in: records every request's params and answers with the listening fixture's draft. No network, no key. */
function fakeClaude() {
  const sent = []
  const client = { messages: { stream: (params) => {
    sent.push(params)
    return { finalMessage: async () => {
      const reply = await provider.complete({ messages: [] })
      return { model: params.model, stop_reason: 'end_turn', content: [{ type: 'text', text: reply.choices[0].message.content }] }
    } }
  } } }
  return { sent, deps: { claude: { readKey: async () => 'test-key-not-real', createClient: () => client } } }
}

describe('「默认」reasoning effort', () => {
  it('is not turned into a level', () => {
    expect(chosenEffort({ reasoningEffort: '' })).toBeUndefined()
    expect(chosenEffort({})).toBeUndefined()
    expect(chosenEffort(undefined)).toBeUndefined()
    expect(chosenEffort({ reasoningEffort: 'high' })).toBe('high')
    expect(() => chosenEffort({ reasoningEffort: 'turbo' })).toThrow('推理强度无效')
    // Codex keeps its documented default when nothing is chosen.
    expect(validateCodexEffort(undefined)).toBe('low')
  })

  it('sends Claude no effort for 默认, and the chosen one otherwise', async () => {
    for (const [effort, expected] of [[undefined, undefined], ['medium', 'medium'], ['ultra', 'max']]) {
      const { sent, deps } = fakeClaude()
      const generation = await createGenerationConnection({ service: 'claude', effort }, deps)
      await generation.connection.complete({ model: generation.model, messages: [{ role: 'user', content: 'Bonjour' }] })
      expect(sent[0].output_config?.effort).toBe(expected)
    }
  })

  it('passes nothing to Codex for 默认, which then runs at its own default', async () => {
    const createCodexConnection = vi.fn(async () => ({ complete: vi.fn() }))
    await createGenerationConnection({ service: 'codex', effort: undefined }, { createCodexConnection })
    expect(createCodexConnection.mock.calls[0][0]).toBeUndefined()
  })

  it('listening questions with Claude and 默认 send no effort (they used to send low)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'generation-effort-test-')); roots.push(dir)
    await createLearnStore(dir).saveSettings({ generationService: 'claude', reasoningEffort: '' })
    const { sent, deps } = fakeClaude()
    const progress = []
    const result = await listeningQuestions(fixtureInput(), { directory: dir, generationDeps: deps, guessProvider,
      fetchTranscript: async () => transcript, onProgress: (event) => progress.push(event) })
    expect(result.drafter.service).toBe('claude')
    expect(sent).toHaveLength(1)
    expect(sent[0].output_config).not.toHaveProperty('effort')
    // The estimate shown while waiting still uses a concrete level.
    expect(progress.every((event) => event.reasoningEffort === 'low')).toBe(true)
  })
})
