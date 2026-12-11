import { draftingConnection, friendlyGenerationError, generationServiceName, generationServiceOf } from './generationProvider.mjs'
import { createLearnStore, learnDirectory } from './learn.mjs'
import { acceptModelIssue, detectSpeakingErrors, SPEAKING_RULES, SPEAKING_RULE_IDS } from './speakingRules.mjs'
import { preferredInstalledModelId, TranscriptionNoSpeechError, transcribeWaveBuffer } from './transcription.mjs'
import { googleTranscribeWave } from './googleVoice.mjs'
import { transcriptionServiceOf } from './voicePreferences.mjs'

const MAX_SPEECH_SECONDS = 10 * 60
export const MAX_SPEECH_BYTES = 44 + 16_000 * 4 * MAX_SPEECH_SECONDS
const MAX_SEGMENTS = 80
const MAX_SEGMENT_CHARS = 600

export class SpeakingError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.statusCode = statusCode
  }
}

export async function readSpeechBody(request, limit = MAX_SPEECH_BYTES) {
  const type = String(request.headers['content-type'] ?? '')
  if (!type.startsWith('audio/wav')) throw new SpeakingError('录音格式不对：需要单声道 16 kHz WAVE。', 415)
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new SpeakingError('录音超过 10 分钟，请分段录。', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// Whisper invents subtitle credits over silence or noise at the edges (« Sous-titrage MFP. »,
// « Sous-titres réalisés par la communauté d'Amara.org »). A learner never says them, so a leading or
// trailing sentence that is only such a credit is dropped; text in the middle is never touched.
const creditWords = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''
const SUBTITLE_CREDIT = /^(?:sous titr(?:age|es?)(?: [a-z0-9 ]{0,48})?|(?:[a-z ]{0,48} )?amara org)$/u
export function stripSubtitleCredits(text) {
  let rest = String(text ?? '').trim(), changed = true
  while (changed && rest) {
    changed = false
    // A full stop inside a word (« Amara.org ») is not a sentence end.
    const head = /^(?:[^.!?]|[.!?](?=\S)){1,80}[.!?]*(?:\s+|$)/u.exec(rest)
    if (head && SUBTITLE_CREDIT.test(creditWords(head[0]))) { rest = rest.slice(head[0].length).trim(); changed = true; continue }
    const tail = /(?:^|[.!?]\s+)((?:[^.!?]|[.!?](?=\S)){1,80}[.!?]*)$/u.exec(rest)
    if (tail && SUBTITLE_CREDIT.test(creditWords(tail[1]))) { rest = rest.slice(0, rest.length - tail[1].length).trim(); changed = true }
  }
  return /[\p{L}\p{N}]/u.test(rest) ? rest : ''
}

/** The learner's own recording only: 设置 › 语音与朗读 › 语音转写 decides between this Mac and Google.
    `settingsDirectory`: the learn folder whose settings to read; `service` overrides it (tests). A Google failure is
    reported as is, never retried on this Mac. Textbook, Édito and library audio never comes through here. */
export async function transcribeSpeech(buffer, { service, settingsDirectory, google = googleTranscribeWave, ...options } = {}) {
  const chosen = service ?? transcriptionServiceOf(await createLearnStore(settingsDirectory ?? learnDirectory()).settings().catch(() => ({})))
  if (chosen === 'google') {
    const result = await google(buffer, { signal: options.signal })
    const text = stripSubtitleCredits(result.text)
    if (!text) return { text: '', segments: [], noSpeech: true, modelId: result.model, modelLabel: `Google ${result.model}`, truncated: false }
    return { text, segments: [], modelId: result.model, modelLabel: `Google ${result.model}`, audioSeconds: result.audioSeconds, truncated: false }
  }
  const modelId = options.modelId ?? preferredInstalledModelId()
  if (!modelId) throw new SpeakingError('还没有安装本机转写模型。请到 设置 → 语音转写 下载或导入。', 409)
  let result
  try { result = await transcribeWaveBuffer(buffer, modelId, options) } catch (error) {
    // Silence, noise or music: say so instead of showing text Whisper invented.
    if (error instanceof TranscriptionNoSpeechError) return { text: '', segments: [], noSpeech: true, modelId, truncated: false }
    throw error
  }
  return {
    text: stripSubtitleCredits(result.text),
    segments: result.segments.map((segment) => ({ ...segment, text: stripSubtitleCredits(segment.text) })).filter((segment) => segment.text),
    modelId: result.modelId,
    modelLabel: result.modelLabel,
    audioSeconds: result.audioSeconds,
    inferenceMs: result.inferenceMs,
    truncated: result.truncated,
  }
}

function boundedString(value, name, maximum) {
  if (typeof value !== 'string' || !value.trim()) throw new SpeakingError(`${name}为空。`)
  if (value.length > maximum) throw new SpeakingError(`${name}过长。`)
  return value.trim()
}

function confirmedSegments(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_SEGMENTS) throw new SpeakingError('没有可纠正的已确认文字。')
  return value.map((segment, index) => boundedString(segment, `第 ${index + 1} 段文字`, MAX_SEGMENT_CHARS))
}

function parseModelJson(content, name) {
  try { return JSON.parse(content) } catch { throw new SpeakingError(`${name} 返回的内容不是有效 JSON，请重试。`, 502) }
}

/** The service chosen in 设置 (Codex unless changed); a failure is reported, never retried elsewhere. */
async function runModel(system, user, schema, options) {
  const service = options.service ?? generationServiceOf(await createLearnStore(options.directory ?? learnDirectory()).settings())
  let response
  try {
    const generation = await draftingConnection(options, { service, effort: options.effort, signal: options.signal })
    response = await generation.connection.complete({
      model: generation.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }, options.signal, schema)
  } catch (error) {
    options.signal?.throwIfAborted()
    throw new SpeakingError(friendlyGenerationError(service, error), error?.statusCode ?? 502)
  }
  return { raw: parseModelJson(response.choices?.[0]?.message?.content ?? '', generationServiceName(service)), name: generationServiceName(service) }
}

const FEEDBACK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['naturalVersion', 'issues'],
  properties: {
    naturalVersion: { type: 'string' },
    issues: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['segmentIndex', 'original', 'revised', 'ruleId', 'kind', 'noteZh'],
        properties: {
          segmentIndex: { type: 'integer' },
          original: { type: 'string' },
          revised: { type: 'string' },
          ruleId: { type: ['string', 'null'] },
          kind: { type: 'string', enum: ['error', 'suggestion'] },
          noteZh: { type: 'string' },
        },
      },
    },
  },
}

const FEEDBACK_SYSTEM = `你是一位法语口语老师，学习者是 B1 到 B2 之间的中文母语成年人。
你收到的是她口头回答的本机转写，并且每一段都经过她本人确认「我就是这么说的」。
任务：
1. naturalVersion：把她的整段话改写成自然、地道的法语口语，保留她的观点、例子和顺序，长度不超过原文的 1.3 倍，不要加入新论点。
2. issues：最多 4 条，只挑最影响理解或最典型的问题。
   - original 必须逐字复制自对应 segmentIndex 的段落，越短越好（通常 1–5 个词）；revised 是最小修改。
   - kind 为 error 时，ruleId 必须是规则表里的编号；不在规则表里的问题一律 kind=suggestion、ruleId=null，并用 noteZh 写一句不超过 30 字的中文说明。
   - kind 为 error 时 noteZh 写空字符串，解释由应用的规则模板提供。
   - 不要报告只在书写上不同、读音相同的差异（如 sorti/sortie、parlé/parler、a/à、单复数的哑音词尾），口语里听不出来。
   - 合法的口语表达（如省略 ne、on 代替 nous、口语语序）不算错误。
   - 没有问题就返回空数组，不要为了凑数而挑错。`

export async function speakingFeedback(payload, options = {}) {
  const prompt = boundedString(payload?.prompt, '口语题目', 600)
  const segments = confirmedSegments(payload?.segments)
  const ruleTable = SPEAKING_RULE_IDS.map((id) => `- ${id}：${SPEAKING_RULES[id].label}。${SPEAKING_RULES[id].zh}`).join('\n')
  const user = `题目：${prompt}\n\n规则表：\n${ruleTable}\n\n她确认过的段落：\n${segments.map((segment, index) => `[${index}] ${segment}`).join('\n')}`
  const { raw, name } = await runModel(FEEDBACK_SYSTEM, user, FEEDBACK_SCHEMA, options)
  const naturalVersion = typeof raw?.naturalVersion === 'string' ? raw.naturalVersion.trim().slice(0, 4000) : ''
  if (!naturalVersion) throw new SpeakingError(`${name} 没有给出自然说法，请重试。`, 502)
  const issues = (Array.isArray(raw.issues) ? raw.issues : [])
    .map((issue) => acceptModelIssue(issue, segments))
    .filter(Boolean)
  return { naturalVersion, issues, rejectedCount: (Array.isArray(raw.issues) ? raw.issues.length : 0) - issues.length }
}

/** Deterministic findings over confirmed segments, anchored per segment. */
export function localSpeakingFindings(segments) {
  return segments.flatMap((segment, segmentIndex) => detectSpeakingErrors(segment)
    .map(({ start: _start, ...finding }) => ({ ...finding, segmentIndex })))
}

const FOLLOW_UP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'intentZh'],
  properties: { question: { type: 'string' }, intentZh: { type: 'string' } },
}

const FOLLOW_UP_SYSTEM = `你是 DELF B2 口试的考官，用法语追问。
根据题目和学习者刚才的回答，提出一个追问：必须直接回应她刚才说的某个具体内容（引用她的观点或例子），可以要求澄清、举反例、请她让步或比较。
问题用法语，不超过 25 个词，以问号结尾；不要评价她的语言，不要一次问两个问题。intentZh 用不超过 20 字的中文说明这个追问在练什么。`

export async function speakingFollowUp(payload, options = {}) {
  const prompt = boundedString(payload?.prompt, '口语题目', 600)
  const answer = boundedString(payload?.answer, '刚才的回答', 6000)
  const previous = Array.isArray(payload?.previous) ? payload.previous.slice(-2) : []
  const history = previous
    .filter((item) => typeof item?.question === 'string' && typeof item?.answer === 'string')
    .map((item) => `追问：${item.question.slice(0, 300)}\n回答：${item.answer.slice(0, 2000)}`).join('\n\n')
  const user = `题目：${prompt}\n\n${history ? `${history}\n\n` : ''}她刚才的回答：${answer}`
  const { raw, name } = await runModel(FOLLOW_UP_SYSTEM, user, FOLLOW_UP_SCHEMA, options)
  const question = typeof raw?.question === 'string' ? raw.question.trim() : ''
  if (!question || question.length > 220 || !/[?？]\s*$/u.test(question)) throw new SpeakingError(`${name} 的追问格式不对，请重试。`, 502)
  return { question, intentZh: typeof raw.intentZh === 'string' ? raw.intentZh.trim().slice(0, 40) : '' }
}
