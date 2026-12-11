// Google (Gemini API) for the two voice choices in 设置 › 语音与朗读, used only when the learner picked Google there.
//
// Official docs read 2026-12-11 (ai.google.dev/gemini-api/docs/* now redirects to aistudio.google.com/docs/*):
// - Speech generation: POST /v1beta/interactions with `model`, `input` (a `user_input` with one text content whose
//   `speech_metadata` annotation carries a style), `response_format: { type: 'audio' }` and
//   `generation_config.speech_config: [{ voice }]`. A unary request answers a complete WAV (RIFF header, 24 kHz mono
//   16-bit) as base64 in `steps[].content[]` items of type `audio` (`data`). There is no speed parameter: pace is
//   asked for in the style, and the player's own speed (设置 › 朗读默认速度) still applies on playback.
// - Transcription: POST /v1beta/interactions with `model: gemini-transcribe-1`, an `audio` input item
//   (`data` base64 + `mime_type`, as on the file-input-methods page) and
//   `generation_config.transcription_config.language_codes`. The text is in `steps[].content[]` items of type `text`.
//   The changelog of 2026-12-10 calls it a drop-in upgrade from gemini-3.5-transcribe.
//
// Invariants (as server/audioAnalysis.mjs):
// - The key comes from server/gemini.mjs (Keychain `Parcours Gemini API`) and goes only in `x-goog-api-key`,
//   never in the URL, a log, an error message or a response.
// - Never falls back to the local engine: a failure is a fixed Chinese message; Google's own error text is not shown.
// - Callers decide what may be sent: only the learner's own recordings, and French they clicked to hear.
import { gemini } from './gemini.mjs'
import { parseFloat32Wave, PCM_SAMPLE_RATE } from './transcription.mjs'
import { GOOGLE_SPEECH_MODEL, GOOGLE_SPEECH_VOICE, GOOGLE_TRANSCRIBE_MODEL } from './voicePreferences.mjs'

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const SPEECH_TIMEOUT_MS = 60_000
const TRANSCRIBE_TIMEOUT_MS = 3 * 60_000
const REPLY_LIMIT = 40_000_000
const MAX_SPEECH_WAVE_BYTES = 16_000_000

export class GoogleVoiceError extends Error {
  /** `code`: missing_key | invalid_key | quota_exceeded | rate_limited | model_unavailable | timeout | network_error |
      service_busy | too_large | invalid_input | invalid_response | refused | other. */
  constructor(message, statusCode = 502, code = 'other') {
    super(message)
    this.name = 'GoogleVoiceError'
    this.statusCode = statusCode
    this.code = code
  }
}

const TASKS = {
  speech: { name: '朗读', setting: '法语朗读' },
  transcription: { name: '转写', setting: '语音转写' },
}
export const googleNoKeyMessage = (task) =>
  `还没有 Gemini 密钥。请在「设置 › AI 服务」粘贴 Gemini 密钥，或在「设置 › 语音与朗读」把${TASKS[task].setting}改回本机。`

function httpError(task, status, body, model) {
  const name = TASKS[task].name
  const raw = String(body?.error?.message ?? '')
  const details = Array.isArray(body?.error?.details) ? body.error.details : []
  if (status === 401 || status === 403 || (status === 400 && (/API_KEY_INVALID|API key not valid/iu.test(raw) || details.some((item) => item?.reason === 'API_KEY_INVALID')))) {
    return new GoogleVoiceError('Gemini 密钥无效或没有使用权限，请在「设置 › AI 服务」移除后重新粘贴。', 401, 'invalid_key')
  }
  if (status === 402 || (status === 429 && /quota|billing/iu.test(raw))) {
    return new GoogleVoiceError(`Gemini 账户额度不足或已达用量上限，Google ${name}没有完成。请在 Google AI Studio 检查额度。`, 429, 'quota_exceeded')
  }
  if (status === 429) return new GoogleVoiceError(`Google ${name}请求过于频繁，请稍后重试。`, 429, 'rate_limited')
  if (status === 404) return new GoogleVoiceError(`当前 Gemini 账户不能使用 ${model}，Google ${name}没有完成。`, 502, 'model_unavailable')
  if (status === 408 || status === 504) return new GoogleVoiceError(`连接 Google 超时，${name}没有完成，请稍后重试。`, 504, 'timeout')
  if (status === 413) return new GoogleVoiceError(`内容超出 Google 单次${name}的大小上限，请缩短后再试。`, 413, 'too_large')
  if (status >= 500) return new GoogleVoiceError(`Google ${name}服务暂时繁忙，请稍后重试。`, 502, 'service_busy')
  return new GoogleVoiceError(`Google 暂时无法完成${name}，请稍后重试。`, 502, 'other')
}

/** One request to the Interactions API; the key only in the header, Google's error text never passed on. */
async function interact(task, model, payload, { signal, timeoutMs }, deps) {
  const key = await (deps.readKey ?? gemini.readKey)().catch(() => undefined)
  if (!key) throw new GoogleVoiceError(googleNoKeyMessage(task), 503, 'missing_key')
  signal?.throwIfAborted()
  const deadline = AbortSignal.timeout(timeoutMs)
  const both = signal ? AbortSignal.any([signal, deadline]) : deadline
  let response
  let text
  try {
    response = await (deps.fetch ?? fetch)(INTERACTIONS_URL, {
      method: 'POST', signal: both, redirect: 'error',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, ...payload }),
    })
    text = await response.text()
  } catch {
    signal?.throwIfAborted()
    if (deadline.aborted) throw new GoogleVoiceError(`连接 Google 超时，${TASKS[task].name}没有完成，请稍后重试。`, 504, 'timeout')
    throw new GoogleVoiceError(`无法连接 Google，${TASKS[task].name}没有完成，请检查网络后重试。`, 502, 'network_error')
  }
  let body
  if (typeof text === 'string' && text.length <= REPLY_LIMIT) {
    try { body = JSON.parse(text) } catch { body = undefined }
  }
  if (!response.ok) throw httpError(task, response.status, body, model)
  if (!body || typeof body !== 'object') throw new GoogleVoiceError(`Google 返回的${TASKS[task].name}结果格式不对，请重试。`, 502, 'invalid_response')
  return body
}

/** The content items of the model's output steps. */
const outputContents = (body) => (Array.isArray(body?.steps) ? body.steps : [])
  .filter((step) => step && (step.type === undefined || step.type === 'model_output'))
  .flatMap((step) => Array.isArray(step.content) ? step.content : [])

/** Pace is asked for in words; the docs give « speaking slowly » and « speaking rapidly » as styles. */
export function speechStyle(speed) {
  if (speed < 0.95) return 'clear standard French, speaking slowly'
  if (speed > 1.05) return 'clear standard French, speaking a little faster than usual'
  return 'clear standard French, natural pace'
}

export function googleSpeechRequest(text, speed) {
  return {
    input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: speechStyle(speed) }] }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice: GOOGLE_SPEECH_VOICE }] },
  }
}

const isWave = (buffer) => buffer.length > 44 && buffer.length <= MAX_SPEECH_WAVE_BYTES
  && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE'

/** French text (already checked by the caller: 1–500 characters, speed 0.7–1.3) → a WAV from Google. */
export async function googleSynthesizeFrench(text, speed = 1, { signal } = {}, deps = {}) {
  const model = deps.model ?? GOOGLE_SPEECH_MODEL
  const body = await interact('speech', model, googleSpeechRequest(text, speed), { signal, timeoutMs: deps.timeoutMs ?? SPEECH_TIMEOUT_MS }, deps)
  const audio = outputContents(body).filter((item) => item?.type === 'audio' && typeof item.data === 'string').at(-1)
  if (!audio) throw new GoogleVoiceError('Google 没有返回朗读音频，请重试。', 502, 'invalid_response')
  const encoded = audio.data.replace(/\s+/gu, '')
  const buffer = /^[A-Za-z0-9+/]+={0,2}$/u.test(encoded) ? Buffer.from(encoded, 'base64') : Buffer.alloc(0)
  if (!isWave(buffer)) throw new GoogleVoiceError('Google 返回的朗读音频不完整，本次没有播放。', 502, 'invalid_response')
  return { buffer, voice: { id: `google-${model}-${GOOGLE_SPEECH_VOICE}`, name: `Google ${model}` } }
}

/** Float samples (-1…1) → mono 16-bit PCM WAV. Kept here so this module does not load the local voice (speech.mjs). */
export function pcm16Wave(samples, sampleRate) {
  const out = Buffer.alloc(44 + samples.length * 2)
  out.write('RIFF', 0, 'ascii'); out.writeUInt32LE(out.length - 8, 4); out.write('WAVE', 8, 'ascii'); out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(sampleRate, 24)
  out.writeUInt32LE(sampleRate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36, 'ascii')
  out.writeUInt32LE(samples.length * 2, 40)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    out.writeInt16LE(Math.round(sample * (sample < 0 ? 32_768 : 32_767)), 44 + index * 2)
  }
  return out
}

export function googleTranscriptionRequest(wave) {
  return {
    input: [{ type: 'audio', data: wave.toString('base64'), mime_type: 'audio/wav' }],
    generation_config: { transcription_config: { language_codes: ['fr-FR'] } },
  }
}

/** A mono 16 kHz Float32 WAVE recorded by the interface → { text, audioSeconds }, sent as 16-bit PCM WAV. */
export async function googleTranscribeWave(buffer, { signal } = {}, deps = {}) {
  let pcm
  try { pcm = parseFloat32Wave(buffer) } catch { throw new GoogleVoiceError('录音格式不对：需要单声道 16 kHz WAVE。', 415, 'invalid_input') }
  const model = deps.model ?? GOOGLE_TRANSCRIBE_MODEL
  const body = await interact('transcription', model, googleTranscriptionRequest(pcm16Wave(pcm, PCM_SAMPLE_RATE)),
    { signal, timeoutMs: deps.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS }, deps)
  const parts = outputContents(body).filter((item) => item?.type === 'text' && typeof item.text === 'string').map((item) => item.text)
  const text = (parts.length ? parts.join(' ') : typeof body.output_text === 'string' ? body.output_text : '').replace(/\s+/gu, ' ').trim()
  if (!parts.length && typeof body.output_text !== 'string' && body.status !== 'completed') {
    throw new GoogleVoiceError('Google 返回的转写结果格式不对，请重试。', 502, 'invalid_response')
  }
  return { text, model, audioSeconds: Math.round(pcm.length / PCM_SAMPLE_RATE * 10) / 10 }
}

