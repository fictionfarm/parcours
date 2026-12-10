import { describe, expect, test, vi } from 'vitest'
import {
  AUDIO_ANALYSIS_RESPONSE_SCHEMA,
  AudioAnalysisError,
  MAX_AUDIO_SECONDS,
  analyzeRecording,
  audioAnalysisRoute,
  audioAnalysisStatus,
  prepareWaveAudio,
} from './audioAnalysis.mjs'
import { GEMINI_MODEL } from './gemini.mjs'

// Not a credential: a made-up value of the shape the Keychain accepts, built here so no scanner flags it.
const KEY = ['parcours', 'audio', 'test', 'k'.repeat(12)].join('-')
const FIXED_TIME = new Date('2026-12-09T12:00:00.000Z')

function makePcm16Wav(durationSeconds = 1, sampleRate = 16_000) {
  const samples = Math.round(durationSeconds * sampleRate)
  const dataBytes = samples * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(Math.round(Math.sin(i / 20) * 8000), 44 + i * 2)
  }
  return buf
}

function makeFloat32Wav(durationSeconds = 1, sampleRate = 16_000) {
  const samples = Math.round(durationSeconds * sampleRate)
  const dataBytes = samples * 4
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(3, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 4, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(32, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < samples; i += 1) {
    buf.writeFloatLE(Math.sin(i / 20) * 0.25, 44 + i * 4)
  }
  return buf
}

const sampleModelReply = () => ({
  transcript: 'Bonjour, euh, je suis allé au cinéma hier.',
  wordsPerMinute: 112.4,
  pauses: { count: 2, longestSeconds: 1.36, fillers: ['euh', 'Euh', 'bon'] },
  pronunciation: [
    { word: 'cinéma', heard: 'sinema', expected: 'si.ne.ma', noteZh: '重音保持在最后一个音节。' },
  ],
  referenceDiffs: [
    { kind: 'omitted', expected: 'soir', actual: '' },
    { kind: 'added', expected: '', actual: 'euh' },
    { kind: 'misread', expected: 'théâtre', actual: 'cinéma' },
  ],
  suggestionsZh: ['放慢词尾收音，注意重音落在节奏组末尾。', '重读一遍这一句，减少句中犹豫。'],
})

const jsonReply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const candidateReply = (content, extra = {}) => jsonReply({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'internal thought', thought: true }, { text: JSON.stringify(content) }] }, ...extra }],
})
const basePayload = (overrides = {}) => ({
  audioBase64: makePcm16Wav(1.5).toString('base64'),
  mimeType: 'audio/wav',
  mode: 'shadow',
  referenceText: 'Bonjour, je suis allé au théâtre hier soir.',
  ...overrides,
})
const deps = (fetch, overrides = {}) => ({
  readKey: async () => KEY,
  readSettings: async () => ({}),
  now: () => FIXED_TIME,
  fetch,
  ...overrides,
})

describe('audioAnalysisStatus', () => {
  test('reports local keychain presence without calling fetch or exposing any key', async () => {
    const present = await audioAnalysisStatus({ keyPresent: async () => ({ profile: true, shared: false }) })
    expect(present).toMatchObject({ configured: true, provider: 'gemini', model: GEMINI_MODEL, maxSeconds: MAX_AUDIO_SECONDS })
    expect(present.message).toContain('分析录音')

    const shared = await audioAnalysisStatus({ keyPresent: async () => ({ profile: false, shared: true }) })
    expect(shared.configured).toBe(true)

    const missing = await audioAnalysisStatus({ keyPresent: async () => ({ profile: false, shared: false }) })
    expect(missing).toMatchObject({ configured: false, provider: 'gemini', model: GEMINI_MODEL })
    expect(missing.message).toContain('还没有 Gemini 密钥')
  })
})

describe('prepareWaveAudio', () => {
  test('accepts PCM16 WAV as-is and converts Float32 WAV to PCM16 WAV', () => {
    const pcm = makePcm16Wav(1)
    const preparedPcm = prepareWaveAudio(pcm)
    expect(preparedPcm).toMatchObject({ mimeType: 'audio/wav', durationSeconds: 1 })
    expect(preparedPcm.wavBuffer.readUInt16LE(20)).toBe(1)

    const f32 = makeFloat32Wav(1)
    const preparedF32 = prepareWaveAudio(f32)
    expect(preparedF32.durationSeconds).toBe(1)
    expect(preparedF32.wavBuffer.readUInt16LE(20)).toBe(1)
    expect(preparedF32.wavBuffer.readUInt16LE(34)).toBe(16)
    expect(preparedF32.wavBuffer.length).toBe(44 + 16_000 * 2)
  })

  test('rejects non-WAVE bytes, unsupported encodings, too-short and too-long audio', () => {
    expect(() => prepareWaveAudio(Buffer.from('not-a-wave-file-at-all-padding-padding-padding'))).toThrow(AudioAnalysisError)
    const badEncoding = makePcm16Wav(1)
    badEncoding.writeUInt16LE(6, 20)
    expect(() => prepareWaveAudio(badEncoding)).toThrow(/格式不支持/u)
    expect(() => prepareWaveAudio(makePcm16Wav(0.05))).toThrow(/录音太短/u)
    const headerTooLong = Buffer.alloc(44 + 8_000 * 2 * (MAX_AUDIO_SECONDS + 1))
    headerTooLong.write('RIFF', 0, 'ascii')
    headerTooLong.writeUInt32LE(headerTooLong.length - 8, 4)
    headerTooLong.write('WAVE', 8, 'ascii')
    headerTooLong.write('fmt ', 12, 'ascii')
    headerTooLong.writeUInt32LE(16, 16)
    headerTooLong.writeUInt16LE(1, 20)
    headerTooLong.writeUInt16LE(1, 22)
    headerTooLong.writeUInt32LE(8_000, 24)
    headerTooLong.writeUInt32LE(16_000, 28)
    headerTooLong.writeUInt16LE(2, 32)
    headerTooLong.writeUInt16LE(16, 34)
    headerTooLong.write('data', 36, 'ascii')
    headerTooLong.writeUInt32LE(headerTooLong.length - 44, 40)
    expect(() => prepareWaveAudio(headerTooLong)).toThrow(/超过 7 分钟/u)
  })
})

describe('analyzeRecording', () => {
  test('sends inlineData audio and structured schema to Gemini with key in header only, and cleans the reply', async () => {
    const fetch = vi.fn(async () => candidateReply(sampleModelReply()))
    const result = await analyzeRecording(basePayload(), {}, deps(fetch, { readSettings: async () => ({ reasoningEffort: 'xhigh' }) }))

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`)
    expect(url).not.toContain(KEY)
    expect(init.headers['x-goog-api-key']).toBe(KEY)
    expect(init.redirect).toBe('error')

    const body = JSON.parse(init.body)
    expect(body.systemInstruction.parts[0].text).toContain('绝不编造')
    expect(body.contents[0].role).toBe('user')
    expect(body.contents[0].parts[0].inlineData).toMatchObject({ mimeType: 'audio/wav', data: expect.any(String) })
    expect(body.contents[0].parts[1].text).toContain('Bonjour, je suis allé au théâtre hier soir.')
    expect(body.generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      responseSchema: AUDIO_ANALYSIS_RESPONSE_SCHEMA,
      thinkingConfig: { thinkingLevel: 'high' },
    })
    // Gemini v1beta Schema uses nullable: true and omits additionalProperties.
    expect(JSON.stringify(body.generationConfig.responseSchema)).not.toContain('additionalProperties')

    expect(result).toEqual({
      transcript: 'Bonjour, euh, je suis allé au cinéma hier.',
      wordsPerMinute: 112,
      pauses: { count: 2, longestSeconds: 1.4, fillers: ['euh', 'bon'] },
      pronunciation: [{ word: 'cinéma', heard: 'sinema', expected: 'si.ne.ma', noteZh: '重音保持在最后一个音节。' }],
      referenceDiffs: [
        { kind: 'omitted', expected: 'soir', actual: '' },
        { kind: 'added', expected: '', actual: 'euh' },
        { kind: 'misread', expected: 'théâtre', actual: 'cinéma' },
      ],
      suggestionsZh: ['放慢词尾收音，注意重音落在节奏组末尾。', '重读一遍这一句，减少句中犹豫。'],
      model: GEMINI_MODEL,
      analyzedAt: FIXED_TIME.toISOString(),
    })
  })

  test('allows nullable/empty uncertain fields and drops referenceDiffs for retell and speaking modes', async () => {
    const uncertain = {
      transcript: null,
      wordsPerMinute: null,
      pauses: null,
      pronunciation: [],
      referenceDiffs: [{ kind: 'omitted', expected: 'should be ignored', actual: '' }],
      suggestionsZh: [],
    }
    const fetch = vi.fn(async () => candidateReply(uncertain))
    const result = await analyzeRecording(basePayload({ mode: 'speaking', referenceText: undefined, prompt: 'Êtes-vous pour ?' }), {}, deps(fetch))
    expect(result).toEqual({
      transcript: null,
      wordsPerMinute: null,
      pauses: null,
      pronunciation: [],
      referenceDiffs: null,
      suggestionsZh: [],
      model: GEMINI_MODEL,
      analyzedAt: FIXED_TIME.toISOString(),
    })
    const sentBody = JSON.parse(fetch.mock.calls[0][1].body)
    expect(sentBody.generationConfig.thinkingConfig).toBeUndefined()
  })

  test('caps pronunciation issues at 12 and suggestions at 3', async () => {
    const reply = {
      ...sampleModelReply(),
      pronunciation: Array.from({ length: 15 }, (_, i) => ({ word: `mot-${i}`, heard: 'a', expected: 'b', noteZh: '' })),
      suggestionsZh: ['一', '二', '三', '四'],
    }
    const fetch = vi.fn(async () => candidateReply(reply))
    const result = await analyzeRecording(basePayload(), {}, deps(fetch))
    expect(result.pronunciation).toHaveLength(12)
    expect(result.suggestionsZh).toEqual(['一', '二', '三'])
  })

  test('refuses without a key before touching fetch', async () => {
    const fetch = vi.fn()
    const error = await analyzeRecording(basePayload(), {}, deps(fetch, { readKey: async () => null })).catch((reason) => reason)
    expect(error).toBeInstanceOf(AudioAnalysisError)
    expect(error).toMatchObject({ statusCode: 503, code: 'missing_key' })
    expect(error.message).toContain('还没有 Gemini 密钥')
    expect(fetch).not.toHaveBeenCalled()
  })

  test('distinguishes invalid key, quota, rate limit, size, network, refusal and malformed replies without leaking secrets', async () => {
    const httpCases = [
      [401, { error: { message: `bad ${KEY}` } }, 401, 'invalid_key', '密钥无效'],
      [403, { error: { message: 'forbidden' } }, 401, 'invalid_key', '密钥无效'],
      [400, { error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }, 401, 'invalid_key', '密钥无效'],
      [429, { error: { message: `Quota exceeded ${KEY}` } }, 429, 'quota_exceeded', '额度不足'],
      [402, {}, 429, 'quota_exceeded', '额度不足'],
      [429, { error: { message: 'Too many requests' } }, 429, 'rate_limited', '过于频繁'],
      [413, {}, 413, 'audio_too_long', '20 MB'],
      [400, { error: { message: 'Unsupported audio mime type' } }, 415, 'unsupported_format', '不支持'],
      [404, {}, 502, 'model_unavailable', GEMINI_MODEL],
      [503, {}, 502, 'service_busy', '暂时繁忙'],
    ]
    for (const [status, body, expectedStatus, expectedCode, text] of httpCases) {
      const fetch = vi.fn(async () => jsonReply(body, status))
      const error = await analyzeRecording(basePayload(), {}, deps(fetch)).catch((reason) => reason)
      expect(error).toBeInstanceOf(AudioAnalysisError)
      expect(error.statusCode).toBe(expectedStatus)
      expect(error.code).toBe(expectedCode)
      expect(error.message).toContain(text)
      expect(error.message).not.toContain(KEY)
    }

    const offline = vi.fn(async () => { throw new TypeError(`fetch failed ${KEY}`) })
    const networkError = await analyzeRecording(basePayload(), {}, deps(offline)).catch((reason) => reason)
    expect(networkError).toMatchObject({ statusCode: 502, code: 'network_error' })
    expect(networkError.message).not.toContain(KEY)

    const refused = vi.fn(async () => jsonReply({ promptFeedback: { blockReason: 'SAFETY' } }))
    await expect(analyzeRecording(basePayload(), {}, deps(refused))).rejects.toMatchObject({ statusCode: 502, code: 'refused' })

    const truncated = vi.fn(async () => jsonReply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"transcript":"ab' }] } }] }))
    await expect(analyzeRecording(basePayload(), {}, deps(truncated))).rejects.toMatchObject({ statusCode: 502, code: 'invalid_response' })

    const notJson = vi.fn(async () => jsonReply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not json' }] } }] }))
    await expect(analyzeRecording(basePayload(), {}, deps(notJson))).rejects.toMatchObject({ statusCode: 502, code: 'invalid_response' })

    const wrongShape = vi.fn(async () => candidateReply({ transcript: 123, pronunciation: 'bad', suggestionsZh: [] }))
    await expect(analyzeRecording(basePayload(), {}, deps(wrongShape))).rejects.toMatchObject({ statusCode: 502, code: 'invalid_response' })
  })
})

describe('audioAnalysisRoute', () => {
  const rawBodyOf = (obj) => async () => Buffer.from(JSON.stringify(obj), 'utf8')

  test('serves status, validates content type and body size, and forwards analysis errors with codes', async () => {
    const statusRes = await audioAnalysisRoute({ pathname: '/api/audio/status', method: 'GET' }, { keyPresent: async () => false })
    expect(statusRes).toMatchObject({ status: 200, payload: { configured: false, provider: 'gemini' } })

    const nonJson = await audioAnalysisRoute({
      pathname: '/api/audio/analyze', method: 'POST', contentType: 'text/plain', readRawBody: rawBodyOf({}),
    })
    expect(nonJson).toMatchObject({ status: 415, payload: { code: 'unsupported_format' } })

    const tooLarge = await audioAnalysisRoute({
      pathname: '/api/audio/analyze', method: 'POST', contentType: 'application/json',
      readRawBody: async (_limit, tooLargeError) => { throw tooLargeError() },
    })
    expect(tooLarge).toMatchObject({ status: 413, payload: { code: 'audio_too_long' } })

    const unsupportedMime = await audioAnalysisRoute({
      pathname: '/api/audio/analyze', method: 'POST', contentType: 'application/json',
      readRawBody: rawBodyOf(basePayload({ mimeType: 'audio/mp3' })),
    }, { readKey: async () => KEY })
    expect(unsupportedMime).toMatchObject({ status: 415, payload: { code: 'unsupported_format' } })

    const missingKey = await audioAnalysisRoute({
      pathname: '/api/audio/analyze', method: 'POST', contentType: 'application/json',
      readRawBody: rawBodyOf(basePayload()),
    }, { readKey: async () => null })
    expect(missingKey).toMatchObject({ status: 503, payload: { code: 'missing_key' } })

    const ok = await audioAnalysisRoute({
      pathname: '/api/audio/analyze', method: 'POST', contentType: 'application/json',
      readRawBody: rawBodyOf(basePayload()),
    }, deps(vi.fn(async () => candidateReply(sampleModelReply()))))
    expect(ok.status).toBe(200)
    expect(ok.payload).toMatchObject({ transcript: 'Bonjour, euh, je suis allé au cinéma hier.', model: GEMINI_MODEL })

    expect(await audioAnalysisRoute({ pathname: '/api/other', method: 'GET' })).toBeUndefined()
  })
})
