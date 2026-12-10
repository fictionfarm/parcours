import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { ensureDirectory } from './safeFiles.mjs'
import { join } from 'node:path'
import { learnDirectory } from './learn.mjs'
import { createReadingConnection, friendlyReadingError, READING_MODEL } from './readingProvider.mjs'
import { normalizedQuote } from './writingText.mjs'
import { copyDebateStructure, validDebateStructure } from './speakingShape.mjs'

export class DebateError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
// Verbatim approved prompt; packaged as a constant, checked against the source file.
export const DEBATE_SYSTEM = `你是 DELF B1–B2 口语考官。学习者读了一段材料，就问题做了一段口头陈述。下面是本机语音识别出的文字：可能有识别错误，口语里也会有重复和停顿词（euh、bon、alors），这些都不算问题。你不纠正语言错误，也不评价发音。
- structure：
  - position：有没有明确表明立场（true/false）；positionFr：表明立场的那句原话（逐字摘自陈述，没有就写空字符串）；
  - arguments：每个论点一项：summaryZh（一句中文概括）、evidenceFr（逐字摘自陈述的关键半句）、hasExample（有没有具体例子）；
  - conclusion：有没有结论（true/false）；
  - connecteurs：用了哪些衔接词，原样列出；
  - adviceZh：一两句中文，结构上最该补的一点。
- followUps：2 个追问，法语，像考官会问的；用 B1 学习者听得懂的短句，每个不超过 20 词。针对他说过的内容：最薄弱的论点要他展开，或者要他举一个具体例子，或者提出一个反方观点让他回应。如果陈述里有前后矛盾的地方（例如既赞成禁止，又提出保留），优先追问这一点。每个附 whyZh：一句中文说明为什么问这个。
写完后自检：positionFr 和 evidenceFr 必须逐字出现在陈述里；两个追问都必须针对他实际说过的内容，不能是换个材料也能问的泛泛问题。
`
export const DEBATE_VERSION = `debate-v1-${createHash('sha256').update(DEBATE_SYSTEM).digest('hex')}`
export const debateKey = ({ document, question, transcript }, version = DEBATE_VERSION) => createHash('sha256').update(JSON.stringify([version, document, question, transcript])).digest('hex')

export function validateDebateInput(payload) {
  const result = {}
  for (const [key, label] of [['document', '材料'], ['question', '问题'], ['transcript', '陈述']]) {
    if (typeof payload?.[key] !== 'string' || !payload[key].trim() || payload[key].length > 6000) throw new DebateError(`${label}不能为空，最多 6000 字符。`)
    result[key] = payload[key]
  }
  return result
}
export function cleanDebate(raw, transcript) {
  if (!validDebateStructure(raw?.structure)) throw new DebateError('DeepSeek 返回的结构检查不完整，请重试。', 502)
  if (!Array.isArray(raw.followUps) || raw.followUps.length !== 2 || raw.followUps.some((item) =>
    typeof item?.questionFr !== 'string' || !item.questionFr.trim() || item.questionFr.length > 6000
    || item.questionFr.trim().split(/\s+/u).length > 25 || typeof item.whyZh !== 'string' || !item.whyZh.trim() || item.whyZh.length > 6000)) {
    throw new DebateError('DeepSeek 的追问需要正好两个，每个不超过 25 词，请重试。', 502)
  }
  const original = normalizedQuote(transcript)
  const restore = (quote) => {
    const normalized = normalizedQuote(quote.trim()).value
    const start = normalized ? original.value.indexOf(normalized) : -1
    return start < 0 ? '' : transcript.slice(original.spans[start][0], original.spans[start + normalized.length - 1][1])
  }
  const structure = copyDebateStructure(raw.structure)
  structure.positionFr = restore(structure.positionFr)
  structure.arguments = structure.arguments.map((entry) => ({ ...entry, evidenceFr: restore(entry.evidenceFr) }))
  return { structure, followUps: raw.followUps.map(({ questionFr, whyZh }) => ({ questionFr: questionFr.trim(), whyZh: whyZh.trim() })) }
}
const STRUCTURE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['position', 'positionFr', 'arguments', 'conclusion', 'connecteurs', 'adviceZh'],
  properties: {
    position: { type: 'boolean' }, positionFr: { type: 'string' }, conclusion: { type: 'boolean' }, adviceZh: { type: 'string' },
    connecteurs: { type: 'array', items: { type: 'string' } },
    arguments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['summaryZh', 'evidenceFr', 'hasExample'],
      properties: { summaryZh: { type: 'string' }, evidenceFr: { type: 'string' }, hasExample: { type: 'boolean' } } } },
  },
}
export const DEBATE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['structure', 'followUps'],
  properties: { structure: STRUCTURE_SCHEMA, followUps: { type: 'array', minItems: 2, maxItems: 2,
    items: { type: 'object', additionalProperties: false, required: ['questionFr', 'whyZh'], properties: { questionFr: { type: 'string' }, whyZh: { type: 'string' } } } } },
}
export async function speakingDebate(payload, options = {}) {
  const input = validateDebateInput(payload)
  const directory = join(options.directory ?? learnDirectory(), 'speaking-debate')
  const path = join(directory, `${debateKey(input)}.json`)
  try { return cleanDebate(JSON.parse(await readFile(path, 'utf8')), input.transcript) }
  catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && !(error instanceof DebateError)) throw new DebateError('本机答辩缓存读取失败，请重试。', 500)
  }
  let response
  try {
    options.signal?.throwIfAborted()
    const connection = options.connection ?? await createReadingConnection(options.signal, { thinking: 'enabled', maxTokens: 8000 })
    response = await connection.complete({ model: READING_MODEL, messages: [
      { role: 'system', content: DEBATE_SYSTEM }, { role: 'user', content: JSON.stringify(input) },
    ] }, options.signal, DEBATE_SCHEMA)
  } catch (error) { throw new DebateError(friendlyReadingError(error), error?.statusCode ?? 502) }
  if (response.choices?.[0]?.finish_reason === 'length') throw new DebateError('结构检查内容被截断了，请重试。', 502)
  let raw
  try { raw = JSON.parse(response.choices?.[0]?.message?.content ?? '') }
  catch { throw new DebateError('DeepSeek 返回的内容不是有效 JSON，请重试。', 502) }
  const result = cleanDebate(raw, input.transcript)
  options.signal?.throwIfAborted()
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await ensureDirectory(directory)
    await writeFile(temporary, JSON.stringify(result), { mode: 0o600 })
    await rename(temporary, path)
  } catch { throw new DebateError('结构检查已生成，但没有保存到本机。请重试。', 500) }
  finally { await rm(temporary, { force: true }).catch(() => undefined) }
  return result
}
