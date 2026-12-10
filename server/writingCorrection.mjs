import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createReadingConnection, friendlyReadingError, READING_MODEL } from './readingProvider.mjs'
import { createCodexConnection } from './codex.mjs'
import { CODEX_MODEL } from './codexPreferences.mjs'
import { draftingConnection, friendlyGenerationError, generationServiceName, generationServiceOf, isGenerationService, redoEffort } from './generationProvider.mjs'
import { createLearnStore, learnDirectory } from './learn.mjs'
import { CORRECTION_TYPES, validStructure, correctionRanges, normalizeWriting } from './writingText.mjs'

export class WritingCorrectionError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
// Verbatim approved prompt; tested against the source file. Keep it inside the packaged server.
export const WRITING_SYSTEM = `你是法语写作老师，学生是 B1–B2 的中文母语成年人。批改这篇法语习作，consigne 是题目要求。
- corrections：逐处列出语言错误（语法、变位、配合、拼写、用词、语域），每处：
  - original：逐字摘自原文，尽量短，只包含出错的那几个词；
  - corrected：改后的写法；
  - type：grammaire、conjugaison、accord、orthographe、vocabulaire、registre 之一；
  - explanationZh：一两句中文，只讲这一处错在哪、为什么这样改，不要概括成一般规则（例如不要说某个语式「只用于」某个连词）。
  只改确实错误或明显不地道的地方，不要因为风格偏好改写正确的句子。同一个错误出现几次就列几次。
  语域（registre）只在明显不合适时才列出（例如正式信件里用了很口语的说法），解释里写明「这是建议，不是错误」；原句语法正确、只是不够书面的，不要列。
  不知道作者是男是女：je、tu、nous、vous 的过去分词和形容词，阴性、阳性两种写法都算对，不要改。
- structure：按法式论证结构检查：problematique（有没有提出问题，true/false）、arguments（论点个数）、exemples（有没有具体例子，true/false）、connecteurs（用了哪些衔接词，原样列出）、conclusion（有没有结论，true/false），再给一句中文建议 adviceZh。
- correctedText：只改正语言错误后的全文，不改结构和内容。
写完后自检：每个 original 都必须在原文里；把 corrected 放回原句后句子通顺正确；没有把正确的写法改错；不要漏掉同类错误。
`
export const WRITING_VERSION = `writing-v1-${createHash('sha256').update(WRITING_SYSTEM).digest('hex')}`
export const writingKey = ({ provider = 'deepseek', consigne, text }, version = WRITING_VERSION) => createHash('sha256').update(JSON.stringify([version, provider, consigne, text])).digest('hex')

export function validateWritingInput(payload) {
  if (!payload || typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 6000) throw new WritingCorrectionError('习作不能为空，最多 6000 字符。')
  if (typeof payload.consigne !== 'string' || !payload.consigne.trim() || payload.consigne.length > 6000) throw new WritingCorrectionError('题目要求无效，最多 6000 字符。')
  // The first correction is always DeepSeek flash; a second opinion (redo) uses the service chosen in 设置, never one named by the client.
  if (payload.provider !== undefined && payload.provider !== 'deepseek') throw new WritingCorrectionError('批改来源无效。')
  if (payload.redo !== undefined && typeof payload.redo !== 'boolean') throw new WritingCorrectionError('批改请求无效。')
  if (payload.reasoningEffort !== undefined && (typeof payload.reasoningEffort !== 'string' || payload.reasoningEffort.length > 20)) throw new WritingCorrectionError('推理强度无效。')
  return { text: payload.text, consigne: payload.consigne, provider: 'deepseek', redo: payload.redo === true, reasoningEffort: payload.reasoningEffort }
}

export const STRUCTURE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['problematique', 'arguments', 'exemples', 'connecteurs', 'conclusion', 'adviceZh'],
  properties: { problematique: { type: 'boolean' }, arguments: { type: 'integer', minimum: 0 }, exemples: { type: 'boolean' },
    connecteurs: { type: 'array', items: { type: 'string' } }, conclusion: { type: 'boolean' }, adviceZh: { type: 'string' } },
}
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['corrections', 'structure', 'correctedText'],
  properties: {
    corrections: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['original', 'corrected', 'type', 'explanationZh'],
      properties: { original: { type: 'string' }, corrected: { type: 'string' }, type: { type: 'string', enum: CORRECTION_TYPES }, explanationZh: { type: 'string' } } } },
    structure: STRUCTURE_SCHEMA, correctedText: { type: 'string' },
  },
}
export function cleanWritingCorrection(raw, text, source = 'DeepSeek') {
  if (!Array.isArray(raw?.corrections) || !validStructure(raw.structure) || typeof raw.correctedText !== 'string' || !raw.correctedText.trim()) {
    throw new WritingCorrectionError(`${source} 返回的批改不完整，请重试。`, 502)
  }
  const candidates = raw.corrections.filter((entry) => typeof entry?.original === 'string' && entry.original.trim()
    && typeof entry.corrected === 'string' && entry.corrected.trim()
    && normalizeWriting(entry.original) !== normalizeWriting(entry.corrected)
    && typeof entry.explanationZh === 'string' && entry.explanationZh.trim())
  const corrections = correctionRanges(text, candidates).map(({ index, start, end }) => {
    const entry = candidates[index]
    return { original: text.slice(start, end), corrected: entry.corrected.trim(),
      type: CORRECTION_TYPES.includes(entry.type) ? entry.type : 'grammaire', explanationZh: entry.explanationZh.trim() }
  })
  return { corrections, structure: raw.structure, correctedText: raw.correctedText }
}

export async function correctWriting(payload, options = {}) {
  const input = validateWritingInput(payload)
  const learn = createLearnStore(options.directory ?? learnDirectory())
  const settings = input.redo ? await learn.settings() : undefined
  const provider = input.redo ? generationServiceOf(settings) : 'deepseek'
  if (!isGenerationService(provider)) throw new WritingCorrectionError('AI 服务无效，请在设置中重新选择。')
  const codex = provider === 'codex'
  const source = generationServiceName(provider)
  // A DeepSeek (or Claude) redo drafts with the chosen service's drafting model and never falls back to flash;
  // an injected `connection` stands in only for flash and Codex.
  let drafting
  // The effort saved in 设置 (not one sent by the client), as actually sent: see redoEffort.
  const effort = input.redo && !codex ? redoEffort(provider, settings.reasoningEffort) : undefined
  if (input.redo && !codex) {
    try {
      drafting = await draftingConnection({ generationDeps: options.generationDeps },
        { service: provider, effort: effort.send, signal: options.signal, thinking: 'enabled', maxTokens: 12000 })
    } catch (error) { throw new WritingCorrectionError(friendlyGenerationError(provider, error), error?.statusCode ?? 502) }
  }
  const directory = join(learn.directory, 'writing-corrections')
  // Codex keeps its historic key ('codex'); a DeepSeek redo is keyed by its drafting model, apart from the flash correction;
  // a Claude redo also by the effort it was sent (none for 「默认」, which keeps the key it had before effort was sent).
  const sentEffort = provider !== 'deepseek' && provider !== 'codex' && effort?.record !== 'default' ? `:${effort.record}` : ''
  const cacheKey = writingKey({ ...input, provider: drafting ? `${provider}-redo:${drafting.model}${sentEffort}` : provider })
  const path = join(directory, `${cacheKey}.json`)
  try {
    return { ...cleanWritingCorrection(JSON.parse(await readFile(path, 'utf8')), input.text, source), provider }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && !(error instanceof WritingCorrectionError)) throw new WritingCorrectionError('本机批改缓存读取失败，请稍后重试。', 500)
  }
  let response
  try {
    const connection = drafting?.connection ?? options.connection ?? (codex
      ? await createCodexConnection(input.reasoningEffort ?? settings.reasoningEffort, options.signal)
      : await createReadingConnection(options.signal, { thinking: 'enabled', maxTokens: 12000 }))
    response = await connection.complete({ model: drafting?.model ?? (codex ? CODEX_MODEL : READING_MODEL), messages: [
      { role: 'system', content: WRITING_SYSTEM }, { role: 'user', content: JSON.stringify({ consigne: input.consigne, text: input.text }) },
    ] }, options.signal, SCHEMA)
  } catch (error) {
    throw new WritingCorrectionError(input.redo ? friendlyGenerationError(provider, error) : friendlyReadingError(error), error?.statusCode ?? 502)
  }
  if (response.choices?.[0]?.finish_reason === 'length') throw new WritingCorrectionError('批改内容太长被截断了，请重试；习作很长时可以分两次交。', 502)
  let raw
  try { raw = JSON.parse(response.choices?.[0]?.message?.content ?? '') }
  catch { throw new WritingCorrectionError(`${source} 返回的内容不是有效 JSON，请重试。`, 502) }
  const result = cleanWritingCorrection(raw, input.text, source)
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(temporary, JSON.stringify(result))
    await rename(temporary, path)
  } catch { throw new WritingCorrectionError('批改已生成，但没有保存到本机。请重试。', 500) }
  finally { await rm(temporary, { force: true }).catch(() => undefined) }
  return { ...result, provider }
}
