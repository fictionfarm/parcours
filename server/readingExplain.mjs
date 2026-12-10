import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { ensureDirectory } from './safeFiles.mjs'
import { join } from 'node:path'
import { createReadingConnection, friendlyReadingError, READING_MODEL } from './readingProvider.mjs'
import { draftingConnection, friendlyGenerationError, generationServiceName, generationServiceOf, isGenerationService } from './generationProvider.mjs'
import { createLearnStore, learnDirectory } from './learn.mjs'

export class ReadingExplainError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.statusCode = statusCode
  }
}

export const EXPLANATION_VERSION = 'reading-explain-v3-deepseek'
export const CODEX_EXPLANATION_VERSION = 'reading-explain-v3-codex'
/** A redo has its own cache per service, so switching service never reads another service's redo. */
export const REDO_EXPLANATION_VERSIONS = { codex: CODEX_EXPLANATION_VERSION, deepseek: 'reading-explain-v3-redo-deepseek', claude: 'reading-explain-v3-redo-claude' }
export const explanationKey = (text, version = EXPLANATION_VERSION) => createHash('sha256').update(`${version}\u0000${text}`, 'utf8').digest('hex')

export function validateExplainInput(payload) {
  if (!payload || typeof payload.text !== 'string' || !payload.text.trim() || !/\p{L}/u.test(payload.text)) throw new ReadingExplainError('没有可讲解的法语段落。')
  if (payload.text.length > 3000) throw new ReadingExplainError('这一段超过 3000 字符，暂时无法讲解。可以划选其中的词句翻译。')
  if (payload.context !== undefined && (typeof payload.context !== 'string' || payload.context.length > 500)) throw new ReadingExplainError('作品或文章标题无效或超过 500 字符。')
  // Preserve the paragraph verbatim, including nonbreaking spaces, for exact quotes and cache keys.
  return { text: payload.text, context: payload.context ?? '' }
}

/** Index each normalized UTF-16 unit back to its full original span, including collapsed whitespace. */
function normalizedQuote(text) {
  let value = ''
  const spans = []
  for (const match of text.matchAll(/\s+|[^\s]/gu)) {
    const raw = match[0]
    const character = /^\s/u.test(raw) ? ' ' : /['ʼ]/u.test(raw) ? '’' : raw
    value += character
    for (let index = 0; index < character.length; index++) spans.push([match.index, match.index + raw.length])
  }
  return { value, spans }
}

export function cleanExplanation(raw, text, source = 'DeepSeek') {
  if (typeof raw?.meaningZh !== 'string' || !raw.meaningZh.trim()) throw new ReadingExplainError(`${source} 没有给出整段的中文意思，请重试。`, 502)
  const original = normalizedQuote(text)
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).flatMap((note) => {
    if (typeof note?.fr !== 'string' || !note.fr.trim() || typeof note.zh !== 'string' || !note.zh.trim()) return []
    const quote = normalizedQuote(note.fr).value
    const start = original.value.indexOf(quote)
    if (start < 0) return []
    return [{ fr: text.slice(original.spans[start][0], original.spans[start + quote.length - 1][1]), zh: note.zh.trim() }]
  }).slice(0, 3)
  return { meaningZh: raw.meaningZh.trim(), notes }
}

/** Read only local flags and settings; neither this status request nor an unflagged paragraph can open a model.
    A flagged paragraph is redone by the service chosen in 设置 (Codex unless changed). */
export async function explanationStatus(payload, options = {}) {
  const input = validateExplainInput(payload)
  const deepseekKey = explanationKey(input.text)
  const learn = createLearnStore(options.directory ?? learnDirectory())
  const redoKeys = Object.fromEntries(Object.entries(REDO_EXPLANATION_VERSIONS).map(([service, version]) => [service, explanationKey(input.text, version)]))
  const flagged = new Set([deepseekKey, ...Object.values(redoKeys)].map((key) => `explain:${key}`))
  const redo = (await learn.flags()).some((flag) => flagged.has(flag?.itemId))
  if (!redo) return { provider: 'deepseek', cacheKey: deepseekKey, redo: false }
  const service = generationServiceOf(await learn.settings())
  if (!isGenerationService(service)) throw new ReadingExplainError('出题服务无效，请在设置中重新选择。')
  return { provider: service, cacheKey: redoKeys[service], redo: true }
}

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['meaningZh', 'notes'],
  properties: {
    meaningZh: { type: 'string' },
    notes: { type: 'array', maxItems: 3, items: {
      type: 'object', additionalProperties: false, required: ['fr', 'zh'],
      properties: { fr: { type: 'string' }, zh: { type: 'string' } },
    } },
  },
}
const SYSTEM = `你是法语精读导师，读者是 B1–B2 的中文母语学习者。只讲解用户提供的这一段；context 只用来理解语境。
- meaningZh：整段忠实、自然的中文意思，不加评论，不解释。按语境译出实际意思：习语译出它的意思（不逐字硬译），评论里的评价性说法译出褒贬和语气；称呼和人称按语境判断（例如对一对夫妇说的 vous 是「你们」）。
- notes：挑这一段里对 B1–B2 学习者最值得讲的语法点——时态与语态、从句和关系代词、代词、否定、虚拟式、文学时态（简单过去时只要求认得，写出原形）、固定句式。每条的 fr 逐字摘自这一段，尽量短；zh 用一两句中文，先说形式，再说它在这句里的作用。只讲这句里看得到的形式和作用，不要引申出一般规则。不讲单词意思（划词翻译已经覆盖）。没有值得讲的就少写，不凑数。共 0–3 条。
- 时态判断看上下文：dit、finit、lit、mit 这类现在时和简单过去时写法相同的形式，在过去的叙事里是简单过去时。
写完后逐条核对，不合格的删掉：说某个词是什么形式，原文里这个词就必须真是这个形式；不要说原文省略了某个词，除非原文里确实没有；阴阳性、单复数、人称都要和原文一致；拿不准的点不写。`

export async function explainReading(payload, options = {}) {
  const input = validateExplainInput(payload)
  const learn = createLearnStore(options.directory ?? learnDirectory())
  const status = await explanationStatus(input, { directory: learn.directory })
  const source = generationServiceName(status.provider)
  const directory = join(learn.directory, 'explanations')
  const path = join(directory, `${status.cacheKey}.json`)
  try {
    return { ...cleanExplanation(JSON.parse(await readFile(path, 'utf8')), input.text, source), ...status }
  } catch (error) {
    // A missing or damaged cache can be regenerated by this explicit request.
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && !(error instanceof ReadingExplainError)) {
      throw new ReadingExplainError('本机讲解缓存读取失败，请稍后重试。', 500)
    }
  }
  let response
  try {
    // An ordinary explanation is DeepSeek flash; a redo uses the chosen service (DeepSeek redoes with its drafting model).
    const generation = status.redo
      ? await draftingConnection(options, { service: status.provider, effort: (await learn.settings()).reasoningEffort, signal: options.signal, thinking: 'enabled' })
      : { connection: options.provider ?? await createReadingConnection(options.signal, { thinking: 'enabled' }), model: READING_MODEL }
    response = await generation.connection.complete({ model: generation.model, messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: JSON.stringify(input) },
    ] }, options.signal, SCHEMA)
  } catch (error) {
    throw new ReadingExplainError(status.redo ? friendlyGenerationError(status.provider, error) : friendlyReadingError(error), error?.statusCode ?? 502)
  }
  let raw
  try { raw = JSON.parse(response.choices?.[0]?.message?.content ?? '') } catch {
    throw new ReadingExplainError(`${source} 返回的内容不是有效 JSON，请重试。`, 502)
  }
  const result = cleanExplanation(raw, input.text, source)
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await ensureDirectory(directory)
    await writeFile(temporary, JSON.stringify(result))
    await rename(temporary, path)
  } catch {
    throw new ReadingExplainError('讲解已生成，但没有保存到本机。请重试。', 500)
  } finally { await rm(temporary, { force: true }).catch(() => undefined) }
  return { ...result, ...status }
}
