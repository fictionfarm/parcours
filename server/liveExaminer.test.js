// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mockFixtureManifest } from '../scripts/content/exams/mock-fixture.mjs'
import { createExamStore } from './exams/store.mjs'
import { createLearnStore } from './learn.mjs'
import { ORAL_FEEDBACK_PROMPT } from './exams/ai.mjs'
import { cleanLiveTurns, createLiveExaminerToken, examinerInstruction, LIVE_NO_KEY_MESSAGE, LIVE_SILENCE_MS, LIVE_SOCKET_URL, liveExaminerSetup, liveTranscriptText } from './liveExaminer.mjs'
import { LIVE_EXAMINER_MODEL, oralExaminerServiceOf } from './voicePreferences.mjs'

// An invented key-shaped string; no real key is read and nothing here goes on the network.
const KEY = 'test-key-not-real-0123456789'
const NOW = Date.parse('2026-12-11T09:00:00.000Z')
const tokenReply = (name = 'auth_tokens/invented-token') => new Response(JSON.stringify({ name }), { status: 200 })

describe('the examiner instruction and session setup', () => {
  it('follows the oral of each level, in French, without praise, correction or marks', () => {
    expect(examinerInstruction('A2')).toMatch(/Entretien dirigé[\s\S]*Monologue suivi[\s\S]*Exercice en interaction/u)
    expect(examinerInstruction('B1')).toMatch(/Entretien dirigé[\s\S]*Exercice en interaction[\s\S]*Expression d'un point de vue/u)
    expect(examinerInstruction('B2')).toMatch(/défense d'un point de vue[\s\S]*Débat/u)
    expect(examinerInstruction('B2')).not.toContain('Entretien dirigé')
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', undefined]) {
      const text = examinerInstruction(level)
      expect(text).toContain('uniquement en français')
      expect(text).toContain('une ou deux phrases')
      expect(text).toContain('Tu ne félicites pas')
      expect(text).toContain("tu n'expliques ni la grammaire")
      expect(text).toContain('Tu ne donnes ni note')
    }
    expect(examinerInstruction('<script>')).toContain('Niveau non précisé')
  })

  it('fixes the model, French audio, a longer silence, both transcriptions and resumption', () => {
    const setup = liveExaminerSetup({ level: 'B1' })
    expect(setup).toMatchObject({
      model: `models/${LIVE_EXAMINER_MODEL}`,
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { languageCode: 'fr-FR' } },
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: LIVE_SILENCE_MS } },
      inputAudioTranscription: {}, outputAudioTranscription: {}, sessionResumption: {}, contextWindowCompression: { slidingWindow: {} },
    })
    expect(LIVE_SILENCE_MS).toBeGreaterThan(800)
    expect(setup.systemInstruction.parts[0].text).toBe(examinerInstruction('B1'))
    expect(liveExaminerSetup({ level: 'B1', handle: 'h-1' }).sessionResumption).toEqual({ handle: 'h-1' })
    expect(setup).not.toHaveProperty('proactivity')
  })
})

describe('the single-use token', () => {
  it('sends the key only in the header and returns the token, the address and the setup', async () => {
    const fetch = vi.fn().mockResolvedValue(tokenReply())
    const ticket = await createLiveExaminerToken({ level: 'A2' }, { readKey: async () => KEY, fetch, now: () => NOW })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'x-goog-api-key': KEY, 'Content-Type': 'application/json' } })
    expect(url + init.body).not.toContain(KEY)
    expect(JSON.parse(init.body)).toEqual({ uses: 1, expireTime: '2026-12-11T09:30:00.000Z', newSessionExpireTime: '2026-12-11T09:01:00.000Z', bidiGenerateContentSetup: liveExaminerSetup({ level: 'A2' }) })
    expect(ticket).toEqual({ token: 'auth_tokens/invented-token', url: LIVE_SOCKET_URL, setup: liveExaminerSetup({ level: 'A2' }), model: LIVE_EXAMINER_MODEL, expiresAt: '2026-12-11T09:30:00.000Z' })
    expect(JSON.stringify(ticket)).not.toContain(KEY)
    expect(LIVE_SOCKET_URL).toMatch(/^wss:\/\/generativelanguage\.googleapis\.com\/.*v1beta.*BidiGenerateContentConstrained$/u)
  })

  it('a continuation carries the handle inside the token', async () => {
    const fetch = vi.fn().mockResolvedValue(tokenReply())
    await createLiveExaminerToken({ level: 'A2', handle: 'resume-7' }, { readKey: async () => KEY, fetch, now: () => NOW })
    expect(JSON.parse(fetch.mock.calls[0][1].body).bidiGenerateContentSetup.sessionResumption).toEqual({ handle: 'resume-7' })
    await expect(createLiveExaminerToken({ handle: 7 }, { readKey: async () => KEY, fetch })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('says why in fixed Chinese and never passes on the key or Google’s own text', async () => {
    const fetch = vi.fn()
    await expect(createLiveExaminerToken({}, { readKey: async () => undefined, fetch })).rejects.toMatchObject({ message: LIVE_NO_KEY_MESSAGE, code: 'missing_key' })
    await expect(createLiveExaminerToken({}, { readKey: async () => { throw new Error('keychain') }, fetch })).rejects.toMatchObject({ code: 'missing_key' })
    expect(fetch).not.toHaveBeenCalled()
    const failing = (status, message = `upstream says ${KEY}`) => ({ readKey: async () => KEY, fetch: async () => new Response(JSON.stringify({ error: { message } }), { status }) })
    const cases = [[403, 'invalid_key'], [429, 'rate_limited'], [404, 'model_unavailable'], [503, 'service_busy'], [400, 'other']]
    for (const [status, code] of cases) {
      const error = await createLiveExaminerToken({}, failing(status)).catch((reason) => reason)
      expect(error).toMatchObject({ name: 'LiveExaminerError', code })
      expect(error.message).toMatch(/考官没有接通/u)
      expect(error.message).not.toContain(KEY); expect(error.message).not.toContain('upstream')
    }
    await expect(createLiveExaminerToken({}, failing(429, 'quota exceeded'))).rejects.toMatchObject({ code: 'quota_exceeded' })
    await expect(createLiveExaminerToken({}, { readKey: async () => KEY, fetch: async () => { throw new TypeError('fetch failed') } })).rejects.toMatchObject({ code: 'network_error' })
    await expect(createLiveExaminerToken({}, { readKey: async () => KEY, fetch: async () => new Response('{}', { status: 200 }) })).rejects.toMatchObject({ code: 'invalid_response' })
    await expect(createLiveExaminerToken({}, { readKey: async () => KEY, fetch: async () => tokenReply(KEY) })).rejects.toMatchObject({ code: 'invalid_response' })
  })
})

describe('turns and the saved transcript', () => {
  it('keeps both sides, one line a turn', () => {
    const turns = cleanLiveTurns([{ role: 'examiner', text: ' Bonjour,  asseyez-vous. ' }, { role: 'candidate', text: 'Bonjour madame.' }, { role: 'candidate', text: '  ' }])
    expect(turns).toEqual([{ role: 'examiner', text: 'Bonjour, asseyez-vous.' }, { role: 'candidate', text: 'Bonjour madame.' }])
    expect(liveTranscriptText(turns)).toBe('Examinateur : Bonjour, asseyez-vous.\nCandidat : Bonjour madame.')
    expect(cleanLiveTurns([{ role: 'system', text: 'x' }])).toBeUndefined()
    expect(cleanLiveTurns('x')).toBeUndefined()
  })
  it('the review after the exam is told which lines are the examiner’s, and still never marks', () => {
    expect(ORAL_FEEDBACK_PROMPT).toContain('Examinateur :')
    expect(ORAL_FEEDBACK_PROMPT).toContain('绝不打分')
  })
})

describe('the oral of an exam', () => {
  let root, content, directory, manifest, liveToken, store
  const turns = [{ role: 'examiner', text: 'Bonjour. Présentez-vous, s’il vous plaît.' }, { role: 'candidate', text: 'Je m’appelle Lin, je travaille dans une librairie.' }]
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'parcours-live-examiner-')); content = join(root, 'content'); directory = join(root, 'learn')
    manifest = mockFixtureManifest(); await mkdir(join(content, 'exams', manifest.id), { recursive: true }); await mkdir(directory, { recursive: true })
    await writeFile(join(content, 'exams', manifest.id, 'manifest.json'), JSON.stringify(manifest))
    liveToken = vi.fn(async ({ level, handle }) => ({ token: 't', url: LIVE_SOCKET_URL, setup: liveExaminerSetup({ level, handle }), model: LIVE_EXAMINER_MODEL, expiresAt: 'x' }))
    store = createExamStore({ content, directory, now: () => new Date(NOW), liveToken })
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })
  const act = (action, section) => store.mockAction({ action, mockId: 'mock-live', activityId: `mock-live-${section}`, answers: action === 'submit' ? {} : undefined })
  async function reachOral({ exam = true } = {}) {
    await store.mockStart({ mockId: 'mock-live', sourceRef: manifest.sourceRef })
    for (const section of ['co', 'ce', 'pe']) { await act('submit', section); await act('next', section) }
    if (exam) await act('oral-exam', 'po')
  }
  const choose = (value) => createLearnStore(directory).saveSettings({ oralExaminerService: value })

  it('the setting is saved like the other voice choices and starts off', async () => {
    expect(oralExaminerServiceOf({})).toBe('local'); expect(oralExaminerServiceOf({ oralExaminerService: 'cloud' })).toBe('local')
    await choose('google')
    expect(oralExaminerServiceOf(await createLearnStore(directory).settings())).toBe('google')
    await expect(choose('openai')).rejects.toThrow('口语考官的服务无效')
  })

  it('gives a token only during the oral exam, only when Google was chosen, with the level of the paper', async () => {
    await reachOral({ exam: false })
    await choose('google')
    await expect(store.oralLiveToken({ activityId: 'mock-live-po' })).rejects.toThrow('请在口语考试段和考官对话。')
    await expect(store.oralLiveToken({ activityId: 'mock-live-pe' })).rejects.toThrow('请在口语考试段和考官对话。')
    await act('oral-exam', 'po')
    await choose('local')
    await expect(store.oralLiveToken({ activityId: 'mock-live-po' })).rejects.toMatchObject({ message: expect.stringContaining('实时口语考官没有开启'), statusCode: 409 })
    expect(liveToken).not.toHaveBeenCalled()
    await choose('google')
    const ticket = await store.oralLiveToken({ activityId: 'mock-live-po', handle: 'h-2' })
    expect(liveToken).toHaveBeenCalledWith({ level: manifest.level, handle: 'h-2' })
    expect(ticket.setup.systemInstruction.parts[0].text).toBe(examinerInstruction(manifest.level))
    // Nothing from the paper itself is in what goes to Google.
    for (const section of Object.values(manifest.sections)) if (section.promptText) expect(JSON.stringify(ticket)).not.toContain(section.promptText.slice(0, 40))
  })

  it('a failed token is a fixed reason, and nothing else is tried', async () => {
    await reachOral(); await choose('google')
    const { LiveExaminerError } = await import('./liveExaminer.mjs')
    liveToken.mockRejectedValueOnce(new LiveExaminerError(LIVE_NO_KEY_MESSAGE, 503, 'missing_key'))
    await expect(store.oralLiveToken({ activityId: 'mock-live-po' })).rejects.toMatchObject({ message: LIVE_NO_KEY_MESSAGE, statusCode: 503 })
    liveToken.mockRejectedValueOnce(new Error(`boom ${KEY}`))
    await expect(store.oralLiveToken({ activityId: 'mock-live-po' })).rejects.toMatchObject({ message: '考官没有接通，请稍后重试。', statusCode: 502 })
    expect(liveToken).toHaveBeenCalledTimes(2)
  })

  it('saves both sides as the oral’s transcript; a second conversation is added, a repeated save is not doubled', async () => {
    await reachOral()
    await expect(store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p1', turns: [] })).rejects.toThrow('考官对话内容无效')
    await expect(store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p 1', turns })).rejects.toThrow('考官对话内容无效')
    const first = await store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p1', turns })
    expect(first).toMatchObject({ type: 'oral-transcribed', source: 'live', model: LIVE_EXAMINER_MODEL, edited: false, mockId: 'mock-live', text: liveTranscriptText(turns) })
    await store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p1', turns })
    const more = [{ role: 'examiner', text: 'Passons à la suite.' }]
    const second = await store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p2', turns: more })
    expect(second.text).toBe(`${liveTranscriptText(turns)}\nExaminateur : Passons à la suite.`)
    await act('submit', 'po')
    const result = await store.result('mock-live-po')
    expect(result.transcription).toMatchObject({ source: 'live', text: second.text })
    // The learner's correction stays a live transcript and is not overwritten by a late save.
    const edited = await store.oralTranscript({ activityId: 'mock-live-po', text: `${second.text}\nCandidat : Merci.` })
    expect(edited).toMatchObject({ source: 'live', edited: true })
    await expect(store.oralLiveTranscript({ activityId: 'mock-live-po', partId: 'p3', turns })).rejects.toMatchObject({ statusCode: 409 })
    // No score, estimate or feedback was written by the conversation.
    expect((await store.events()).filter((e) => ['ai-estimated', 'oral-feedback', 'self-graded'].includes(e.type))).toEqual([])
  })
})
