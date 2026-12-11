// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeWave } from './speech.mjs'
import { googleNoKeyMessage, googleSynthesizeFrench, googleTranscribeWave } from './googleVoice.mjs'
import { readAloud } from './readAloud.mjs'
import { transcribeSpeech } from './speaking.mjs'
import { createEditoTranscriptStore } from './editoTranscripts.mjs'
import { createLearnStore } from './learn.mjs'
import { GOOGLE_SPEECH_MODEL, GOOGLE_SPEECH_VOICE, GOOGLE_TRANSCRIBE_MODEL } from './voicePreferences.mjs'

// An invented key-shaped string; no real key is read in tests (the Keychain is stubbed under VITEST).
const KEY = 'test-key-not-real-0123456789'
const UPSTREAM = 'upstream says: API key test-key-not-real-0123456789 is bad'
const folders = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
function learnFolder(settings) {
  const folder = mkdtempSync(join(tmpdir(), 'parcours-google-voice-'))
  folders.push(folder)
  if (settings) writeFileSync(join(folder, 'settings.json'), JSON.stringify(settings))
  return folder
}
const wave = () => encodeWave(new Float32Array(2400).fill(0.1), 24_000)
const speechReply = () => new Response(JSON.stringify({ id: 'x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'audio', data: wave().toString('base64') }] }] }), { status: 200 })
function float32Wave(seconds = 0.5) {
  const samples = new Float32Array(16_000 * seconds).fill(0.05)
  const data = Buffer.from(samples.buffer), out = Buffer.alloc(44 + data.length)
  out.write('RIFF', 0); out.writeUInt32LE(36 + data.length, 4); out.write('WAVE', 8); out.write('fmt ', 12)
  out.writeUInt32LE(16, 16); out.writeUInt16LE(3, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(16_000, 24)
  out.writeUInt32LE(64_000, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(32, 34); out.write('data', 36); out.writeUInt32LE(data.length, 40)
  data.copy(out, 44)
  return out
}
const transcriptReply = (text) => new Response(JSON.stringify({ id: 'y', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }), { status: 200 })

describe('Google read-aloud (gemini-3.8-flash-tts through the Interactions API)', () => {
  it('sends the text with the key only in the request header and returns the WAV', async () => {
    const fetch = vi.fn().mockResolvedValue(speechReply())
    const result = await googleSynthesizeFrench('Le chat dort sur la chaise.', 1, {}, { readKey: async () => KEY, fetch })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(url).not.toContain(KEY)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'x-goog-api-key': KEY, 'Content-Type': 'application/json' } })
    expect(init.body).not.toContain(KEY)
    expect(JSON.parse(init.body)).toEqual({
      model: GOOGLE_SPEECH_MODEL,
      input: [{ type: 'user_input', content: [{ type: 'text', text: 'Le chat dort sur la chaise.', annotations: [{ type: 'speech_metadata', style: 'clear standard French, natural pace' }] }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: GOOGLE_SPEECH_VOICE }] },
    })
    expect(result.buffer.toString('ascii', 0, 4)).toBe('RIFF')
    expect(result.voice.id).toContain(GOOGLE_SPEECH_MODEL)
  })

  it('asks for a slower or faster pace in the style, since there is no speed parameter', async () => {
    const fetch = vi.fn().mockImplementation(async () => speechReply())
    await googleSynthesizeFrench('Bonjour.', 0.75, {}, { readKey: async () => KEY, fetch })
    await googleSynthesizeFrench('Bonjour.', 1.25, {}, { readKey: async () => KEY, fetch })
    const styles = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).input[0].content[0].annotations[0].style)
    expect(styles[0]).toMatch(/slowly/u)
    expect(styles[1]).toMatch(/faster/u)
  })

  it('without a Gemini key says so and sends nothing', async () => {
    const fetch = vi.fn()
    await expect(googleSynthesizeFrench('Bonjour.', 1, {}, { readKey: async () => undefined, fetch })).rejects.toMatchObject({ code: 'missing_key', statusCode: 503, message: googleNoKeyMessage('speech') })
    expect(googleNoKeyMessage('speech')).toContain('还没有 Gemini 密钥')
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    [401, {}, 'invalid_key', /密钥无效/u],
    [400, { error: { message: 'API key not valid' } }, 'invalid_key', /密钥无效/u],
    [429, { error: { message: 'You exceeded your current quota' } }, 'quota_exceeded', /额度/u],
    [429, { error: { message: 'slow down' } }, 'rate_limited', /频繁/u],
    [404, {}, 'model_unavailable', new RegExp(GOOGLE_SPEECH_MODEL, 'u')],
    [503, {}, 'service_busy', /繁忙/u],
    [400, { error: { message: UPSTREAM } }, 'other', /暂时无法完成朗读/u],
  ])('HTTP %i gives a fixed message without Google’s text or the key', async (status, body, code, message) => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: UPSTREAM }, ...body }), { status }))
    const error = await googleSynthesizeFrench('Bonjour.', 1, {}, { readKey: async () => KEY, fetch }).catch((reason) => reason)
    expect(error).toMatchObject({ code })
    expect(error.message).toMatch(message)
    expect(error.message).not.toContain(KEY)
    expect(error.message).not.toContain('upstream')
  })

  it('reports no network and a timeout in fixed words', async () => {
    await expect(googleSynthesizeFrench('Bonjour.', 1, {}, { readKey: async () => KEY, fetch: vi.fn().mockRejectedValue(new TypeError('fetch failed')) }))
      .rejects.toMatchObject({ code: 'network_error', message: '无法连接 Google，朗读没有完成，请检查网络后重试。' })
    const hang = vi.fn((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))))
    await expect(googleSynthesizeFrench('Bonjour.', 1, {}, { readKey: async () => KEY, fetch: hang, timeoutMs: 20 }))
      .rejects.toMatchObject({ code: 'timeout', message: '连接 Google 超时，朗读没有完成，请稍后重试。' })
  })

  it('rejects a reply without audio', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'non' }] }] }), { status: 200 }))
    await expect(googleSynthesizeFrench('Bonjour.', 1, {}, { readKey: async () => KEY, fetch })).rejects.toMatchObject({ code: 'invalid_response' })
  })
})

describe('which service reads aloud', () => {
  const local = vi.fn(async () => ({ buffer: wave(), voice: { id: 'local' } }))
  const google = vi.fn(async () => ({ buffer: wave(), voice: { id: 'google' } }))
  afterEach(() => { local.mockClear(); google.mockClear() })

  it('uses Google only when it is chosen and the learner clicked to hear the text', async () => {
    const settings = async () => ({ speechService: 'google' })
    await readAloud({ text: 'Une phrase inventée.', speed: 1, onDemand: true }, { settings, local, google })
    expect(google).toHaveBeenCalledExactlyOnceWith('Une phrase inventée.', 1, { signal: undefined })
    expect(local).not.toHaveBeenCalled()
    // Automatic reading and prefetching carry no flag: this Mac.
    await readAloud({ text: 'Une phrase inventée.', speed: 1 }, { settings, local, google })
    expect(local).toHaveBeenCalledOnce()
    expect(google).toHaveBeenCalledOnce()
  })

  it('stays on this Mac when nothing is chosen, or the settings cannot be read', async () => {
    await readAloud({ text: 'Bonjour.', onDemand: true }, { settings: async () => ({}), local, google })
    await readAloud({ text: 'Bonjour.', onDemand: true }, { settings: async () => { throw new Error('unreadable') }, local, google })
    expect(local).toHaveBeenCalledTimes(2)
    expect(google).not.toHaveBeenCalled()
  })

  it('a Google failure is reported, never read on this Mac instead', async () => {
    const failing = vi.fn().mockRejectedValue(Object.assign(new Error('Google 朗读请求过于频繁，请稍后重试。'), { statusCode: 429 }))
    await expect(readAloud({ text: 'Bonjour.', onDemand: true }, { settings: async () => ({ speechService: 'google' }), local, google: failing })).rejects.toThrow('频繁')
    expect(local).not.toHaveBeenCalled()
  })

  it('checks the text the same way for both services before anything is sent', async () => {
    await expect(readAloud({ text: ' ', onDemand: true }, { settings: async () => ({ speechService: 'google' }), local, google })).rejects.toThrow(/不能为空/u)
    await expect(readAloud({ text: 'x'.repeat(501), onDemand: true }, { settings: async () => ({ speechService: 'google' }), local, google })).rejects.toThrow(/500/u)
    expect(google).not.toHaveBeenCalled()
  })
})

describe('Google transcription of the learner’s own recording (gemini-transcribe-1)', () => {
  it('sends 16-bit WAV with French as the language and reads the text back', async () => {
    const fetch = vi.fn().mockResolvedValue(transcriptReply(' Je voudrais un café, s’il vous plaît. '))
    const result = await googleTranscribeWave(float32Wave(0.5), {}, { readKey: async () => KEY, fetch })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(init.headers['x-goog-api-key']).toBe(KEY)
    expect(init.body).not.toContain(KEY)
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ model: GOOGLE_TRANSCRIBE_MODEL, generation_config: { transcription_config: { language_codes: ['fr-FR'] } } })
    expect(body.input).toHaveLength(1)
    expect(body.input[0]).toMatchObject({ type: 'audio', mime_type: 'audio/wav' })
    const sent = Buffer.from(body.input[0].data, 'base64')
    expect(sent.toString('ascii', 0, 4)).toBe('RIFF')
    expect(sent.readUInt16LE(20)).toBe(1) // PCM
    expect(sent.readUInt32LE(24)).toBe(16_000)
    expect(sent.readUInt16LE(34)).toBe(16)
    expect(result).toEqual({ text: 'Je voudrais un café, s’il vous plaît.', model: GOOGLE_TRANSCRIBE_MODEL, audioSeconds: 0.5 })
  })

  it('without a key says so and sends nothing', async () => {
    const fetch = vi.fn()
    await expect(googleTranscribeWave(float32Wave(), {}, { readKey: async () => '', fetch })).rejects.toMatchObject({ code: 'missing_key', message: googleNoKeyMessage('transcription') })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('语音转写 setting for /api/speaking/transcribe', () => {
  it('sends the learner’s recording to Google when chosen, and never retries on this Mac', async () => {
    const directory = learnFolder({ transcriptionService: 'google' })
    const google = vi.fn().mockResolvedValue({ text: 'Bonjour à tous.', model: GOOGLE_TRANSCRIBE_MODEL, audioSeconds: 1 })
    await expect(transcribeSpeech(float32Wave(), { settingsDirectory: directory, google })).resolves.toMatchObject({ text: 'Bonjour à tous.', modelId: GOOGLE_TRANSCRIBE_MODEL, truncated: false })
    expect(google).toHaveBeenCalledOnce()
    const failing = vi.fn().mockRejectedValue(Object.assign(new Error('无法连接 Google，转写没有完成，请检查网络后重试。'), { statusCode: 502 }))
    // A local model id is given: were there a fallback, it would run Whisper on it.
    await expect(transcribeSpeech(float32Wave(), { settingsDirectory: directory, google: failing, modelId: 'whisper-large-v3-turbo-q5' })).rejects.toThrow('无法连接 Google')
  })

  it('an empty Google transcript is « no speech »', async () => {
    const directory = learnFolder({ transcriptionService: 'google' })
    const google = vi.fn().mockResolvedValue({ text: '', model: GOOGLE_TRANSCRIBE_MODEL, audioSeconds: 1 })
    await expect(transcribeSpeech(float32Wave(), { settingsDirectory: directory, google })).resolves.toMatchObject({ text: '', noSpeech: true })
  })

  it('stays on this Mac when nothing was chosen', async () => {
    const directory = learnFolder()
    const google = vi.fn()
    // An unknown local model id stops the local path before any work: it is the path taken, and Google is not asked.
    await expect(transcribeSpeech(float32Wave(), { settingsDirectory: directory, google, modelId: 'no-such-model' })).rejects.toThrow('未知的本地转录模型')
    expect(google).not.toHaveBeenCalled()
  })

  it('saves and checks both choices in the learner’s settings', async () => {
    const store = createLearnStore(learnFolder())
    await store.saveSettings({ transcriptionService: 'google', speechService: 'local' })
    expect(await store.settings()).toMatchObject({ transcriptionService: 'google', speechService: 'local' })
    await expect(store.saveSettings({ speechService: 'cloud' })).rejects.toThrow('法语朗读的服务无效')
    await expect(store.saveSettings({ transcriptionService: 'openai' })).rejects.toThrow('语音转写的服务无效')
  })
})

describe('textbook, Édito and library audio never follow the setting', () => {
  it('Édito transcription runs the local engine even when Google is chosen', async () => {
    const directory = learnFolder({ transcriptionService: 'google', speechService: 'google' })
    const fetch = vi.spyOn(globalThis, 'fetch')
    const local = vi.fn().mockResolvedValue({ text: 'Une phrase inventée.', modelId: 'whisper-large-v3-turbo-q5' })
    const store = createEditoTranscriptStore({ directory: () => directory, transcribe: local, preferredModel: () => 'whisper-large-v3-turbo-q5' })
    await expect(store.transcribe('workbook', 2)).resolves.toMatchObject({ transcript: 'Une phrase inventée.', modelId: 'whisper-large-v3-turbo-q5' })
    expect(local).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockRestore()
  })

  it('no module that transcribes textbook, Édito or library audio can reach Google', () => {
    const root = new URL('../', import.meta.url)
    for (const file of ['server/editoTranscripts.mjs', 'server/listeningMaterials.mjs', 'server/transcription.mjs',
      'scripts/phase5/transcribe.mjs', 'scripts/content/textbooks/excerpts.mjs', 'scripts/content/textbooks/scans.mjs',
      'scripts/content/textbooks/review-round4.mjs', 'scripts/content/textbooks/review-round6.mjs', 'scripts/content/textbooks/recheck-scan-audio.mjs']) {
      const source = readFileSync(new URL(file, root), 'utf8')
      expect(source, file).not.toMatch(/googleVoice|transcribeSpeech|voicePreferences|gemini\.mjs/u)
    }
  })
})
