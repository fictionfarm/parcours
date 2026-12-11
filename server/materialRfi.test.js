import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { materialQuestions, materialQuestionsKey, prepareMaterial, readMaterial, submitMaterialAttempt, validateMaterialInput } from './materialQuestions.mjs'
import { createLearnStore } from './learn.mjs'
import { fetchRfiTranscript } from './listening.mjs'
import { fixtureCandidates, response } from '../tests/fixtures/materialQuestions.mjs'
import { loadPhase8bMaterial, rfiPageUrl, rfiText } from '../tests/fixtures/materialPrompts.mjs'
let directory
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'material-rfi-test-')) })
afterEach(async () => { vi.unstubAllGlobals(); await rm(directory, { recursive: true, force: true }) })
const input = { kind: 'rfi', pageUrl: rfiPageUrl }
it('derives identity from a normalized official page URL, refusing client text, title, id and settings', () => {
  expect(validateMaterialInput({ ...input, pageUrl: `${rfiPageUrl}?utm_source=example#text` })).toEqual({ ...input, refresh: false,
    id: `rfi-${createHash('sha256').update(rfiPageUrl).digest('hex').slice(0, 16)}` })
  for (const key of ['text', 'title', 'id', 'range', 'level', 'reasoningEffort']) expect(() => validateMaterialInput({ ...input, [key]: 'forbidden' })).toThrow('只接受')
})
it.each(['https://example.com/fr/test', 'http://francaisfacile.rfi.fr/fr/test', 'https://user@francaisfacile.rfi.fr/fr/test',
  'https://francaisfacile.rfi.fr:444/fr/test', 'https://francaisfacile.rfi.fr/', 'https://francaisfacile.rfi.fr/fr/podcasts/test/podcast', 'not-a-url'])('rejects non-programme URL %s', (pageUrl) => {
  expect(() => validateMaterialInput({ ...input, pageUrl })).toThrow()
})
it('loads title and official text server-side, refetches changed transcripts and falls back to the programme', async () => {
  const html = (title, suffix = '') => `<h1>${title}</h1><section class="m-transcription"><h2>Transcription</h2><p>${rfiText}${suffix}</p></section>`
  const fetch = vi.fn().mockResolvedValueOnce(new Response(html('Un atelier inventé')))
    .mockResolvedValueOnce(new Response(html('', ' Suite inventée.')))
  vi.stubGlobal('fetch', fetch)
  const first = await prepareMaterial(input)
  // Cache lookups and attempt submissions reuse the transcript already read in this process.
  expect((await prepareMaterial(input)).textHash).toBe(first.textHash)
  expect(fetch).toHaveBeenCalledTimes(1)
  const second = await prepareMaterial({ ...input, refresh: true })
  expect(first.title).toBe('Un atelier inventé')
  expect(second.title).toBe('Un mot, une histoire')
  expect(first.text.length).toBeLessThan(1200)
  expect(second.text).toContain('Suite inventée.')
  expect(materialQuestionsKey(first, 'A1')).not.toBe(materialQuestionsKey(second, 'A1'))
  expect(materialQuestionsKey(first, 'A1')).not.toBe(materialQuestionsKey(first, 'A2'))
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('keeps both short and long RFI transcripts intact without borrowing text', async () => {
  for (const text of [rfiText, rfiText.repeat(50)]) {
    const material = await prepareMaterial(input, { loadMaterial: async () => ({ title: 'Inventé', accuracy: 'original', text }) })
    expect(material.text).toBe(text.trimEnd())
    expect(material.material.range).toEqual({ unit: 'character', from: 0, to: text.trimEnd().length })
    expect(material.material.truncated).toBe(false)
  }
})
it('provides a retryable, source-free error when the official transcript is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private diagnostics')))
  await expect(readMaterial(validateMaterialInput({ ...input, refresh: true }))).rejects.toMatchObject({ statusCode: 503, message: 'RFI 的官方文稿暂时取不到，请重试读取原文。' })
})
it('does not impose the listening extractor length gate on material questions or weaken blind listening defaults', async () => {
  const pageUrl = rfiPageUrl.replace('atelier-invente', 'short-invente')
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('<section class="m-transcription"><p>Bonjour.</p></section>')))
  expect((await prepareMaterial({ kind: 'rfi', pageUrl })).text).toBe('Bonjour.')
  await expect(fetchRfiTranscript(pageUrl)).rejects.toThrow('过短')
})
it('uses v4 filtering unchanged, reuses cache and persists RFI attempts without mainline changes', async () => {
  const provider = { complete: vi.fn(async () => response(fixtureCandidates())) }
  const checkProvider = { complete: vi.fn(async ({ messages }) => {
    const data = JSON.parse(messages[1].content)
    return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
  }) }
  const setup = { directory, loadMaterial: loadPhase8bMaterial, provider, checkProvider }
  expect((await materialQuestions(input, { ...setup, cacheOnly: true })).status).toBe('empty')
  expect(provider.complete).not.toHaveBeenCalled()
  const result = await materialQuestions(input, setup)
  expect(result.promptVersion).toBe('material-questions-v4')
  expect(result.questions).toHaveLength(6)
  expect(provider.complete.mock.calls[0][0].messages[0].content).toContain('不考整期讲的是什么')
  expect((await materialQuestions(input, { ...setup, cacheOnly: true })).groupId).toBe(result.groupId)
  expect(provider.complete).toHaveBeenCalledTimes(1)
  const saved = await submitMaterialAttempt({ groupId: result.groupId, questionId: result.questions[0].id, sessionId: 'rfi-test', answer: '0' }, setup)
  expect(saved).toMatchObject({ material: { kind: 'rfi', id: result.material.id }, correct: true })
  const records = await createLearnStore(directory).records()
  expect(records.materialAttempts).toEqual([saved]); expect(records.mainline).toEqual([]); expect(records.attempts).toEqual([])
  checkProvider.complete.mockImplementation(async ({ messages }) => response({ answers: JSON.parse(messages[1].content).questions.map(() => 0) }))
  const failed = await materialQuestions({ ...input, refresh: true }, setup)
  // Every comprehension question is guessed (9). The 6 word-meaning questions are not guessed blind, so 2 of them and
  // the rewrite question are kept.
  expect(failed).toMatchObject({ status: 'ready', counts: { blindRejected: 9, retained: 3 } })
})
