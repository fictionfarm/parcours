import { createHash } from 'node:crypto'
import { createReadingConnection, friendlyReadingError, READING_MODEL } from './readingProvider.mjs'

export class TranslateError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.statusCode = statusCode
  }
}

const MAX_SELECTION = 800
const MAX_CONTEXT = 1_800
const CACHE_LIMIT = 300
const cache = new Map()

/** Up to four words is looked up as a word or expression; anything longer is translated. */
export function selectionKind(selection) {
  return selection.split(/[\s’']+/u).filter(Boolean).length <= 4 && !/[.!?;:]\s*\S/u.test(selection) ? 'lexical' : 'sentence'
}

export function validateTranslateInput(payload = {}) {
  const selection = typeof payload.selection === 'string' ? payload.selection.replace(/\s+/gu, ' ').trim() : ''
  const context = typeof payload.context === 'string' ? payload.context.replace(/\s+/gu, ' ').trim() : ''
  if (!selection || !/\p{L}/u.test(selection)) throw new TranslateError('没有划选到法语文字。')
  if (selection.length > MAX_SELECTION) throw new TranslateError(`划选内容超过 ${MAX_SELECTION} 字，请分段翻译。`)
  if (payload.mode !== undefined && payload.mode !== 'sentence') throw new TranslateError('翻译模式无效。')
  return { selection, context: context.slice(0, MAX_CONTEXT), ...(payload.mode ? { mode: payload.mode } : {}) }
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lemma', 'partOfSpeech', 'gender', 'meaningZh', 'translationZh', 'noteZh'],
  properties: {
    lemma: { type: 'string' },
    partOfSpeech: { type: 'string' },
    gender: { type: 'string', enum: ['m', 'f', 'm/f', ''] },
    meaningZh: { type: 'string' },
    translationZh: { type: 'string' },
    noteZh: { type: 'string' },
  },
}

const SYSTEM = `你是法汉翻译，读者是 B1 到 B2 之间的中文母语成年人，正在读法语原文。只解释划选内容在这个上下文里的意思，不扩写，不评论文章。
- 划选是单词或短语时：
  - lemma 写原形（动词不定式、名词单数、形容词阳性单数；固定短语写词典形式，如 être fait de quel bois → de quel bois être fait）；
  - partOfSpeech 用中文写词性（如「动词」「阴性名词」「副词短语」「固定短语」）；
  - gender 只对名词填 m / f / m/f，其余为空字符串；
  - meaningZh 先写它在这句里的实际意思，再视需要补一个常用义，最多两个，用「；」分隔；固定搭配按整体意思解释，不拆开逐词译；
  - translationZh 写空字符串。
- 划选是句子或长片段时：lemma、partOfSpeech、gender、meaningZh 都写空字符串；translationZh 写忠实、自然的中文，按语境译出实际意思，评论里的评价性说法要译出褒贬和语气。
- noteZh：只在真正容易误解时写一句不超过 40 字的提示（固定搭配、假朋友、反讽、时态或语气的含义；这句里与常见义不同的用法），否则写空字符串。`

function cacheKey(input, kind) {
  return createHash('sha1').update(`selection-v2-deepseek\u0000${kind}\u0000${input.selection}\u0000${input.context}`, 'utf8').digest('hex')
}

function clean(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

export async function translateSelection(payload, options = {}) {
  const input = validateTranslateInput(payload)
  const kind = input.mode === 'sentence' ? 'sentence' : selectionKind(input.selection)
  const key = cacheKey(input, kind)
  const cached = cache.get(key)
  if (cached) return { ...cached, cached: true }

  let response
  try {
    const provider = options.provider ?? await createReadingConnection(options.signal)
    response = await provider.complete({
      model: READING_MODEL,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `划选（${kind === 'lexical' ? '单词或短语' : '句子或片段'}）：${input.selection}\n\n上下文：${input.context || input.selection}` },
      ],
    }, options.signal, SCHEMA)
  } catch (error) { throw new TranslateError(friendlyReadingError(error), error?.statusCode ?? 502) }
  let raw
  try { raw = JSON.parse(response.choices?.[0]?.message?.content ?? '') } catch { throw new TranslateError('DeepSeek 返回的内容不是有效 JSON，请重试。', 502) }

  const result = kind === 'lexical'
    ? { kind, selection: input.selection, lemma: clean(raw?.lemma, 80), partOfSpeech: clean(raw?.partOfSpeech, 20), gender: ['m', 'f', 'm/f'].includes(raw?.gender) ? raw.gender : '', meaningZh: clean(raw?.meaningZh, 120), translationZh: '', noteZh: clean(raw?.noteZh, 80) }
    : { kind, selection: input.selection, lemma: '', partOfSpeech: '', gender: '', meaningZh: '', translationZh: clean(raw?.translationZh, 2_000), noteZh: clean(raw?.noteZh, 80) }
  // A lexical answer needs a meaning; a sentence answer needs a translation.
  if (kind === 'lexical' ? !result.meaningZh : !result.translationZh) throw new TranslateError('DeepSeek 没有给出译文，请重试。', 502)

  cache.set(key, result)
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value)
  return { ...result, cached: false }
}

export function clearTranslateCache() {
  cache.clear()
}
