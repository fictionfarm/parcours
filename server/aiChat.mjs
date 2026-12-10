// AI 侧栏 (docs/ai-chat.md, docs/tasks/ai-sidebar-contract.md): talk with a model the learner picks.
//
// What is sent: a fixed system prompt, this chat's earlier messages and the new one; nothing else (no learning
// records, no page, no tools). Messages are not checked against Édito (用户 2026-12-06 定). Chats live in <learn>/ai-chats/<id>.json, so they ride in the backup.
//
// Services: DeepSeek, Claude, OpenAI and Gemini count as available when the Keychain has a key (presence only), Codex when this
// Mac is signed in. Model lists come from each service (DeepSeek GET /models, Claude models.list, Codex
// model/list); a list that cannot be fetched says why and nothing is guessed. Lists are kept MODELS_TTL_MS.
import { randomBytes } from 'node:crypto'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { claudeEffort, claudeKeyPresent, claudeRequestShape, friendlyClaudeError, listClaudeModels, readClaudeKey } from './claude.mjs'
import { askCodexChat, codexSignedIn, friendlyCodexError, listCodexModels } from './codex.mjs'
import { CODEX_DEFAULT_EFFORT } from './codexPreferences.mjs'
import { deepSeekFetch, listDeepSeekModels } from './deepseek.mjs'
import { CHECK_MODEL, OFFICIAL_APIS } from './generationProvider.mjs'
import { chosenEffort, GENERATION_SERVICE_NAMES, isGenerationService } from './generationPreferences.mjs'
import { friendlyReadingError, getReadingCredential } from './readingProvider.mjs'
import { readBodyText } from './requestBody.mjs'
import { ensureDirectory, readJsonTolerant, serialized, writeFileAtomic } from './safeFiles.mjs'

export const AI_CHATS_FOLDER = 'ai-chats'
export const CHAT_ID = /^[a-f0-9]{16,64}$/u
export const MESSAGE_MAX = 20_000
export const TITLE_LENGTH = 30
export const MODELS_TTL_MS = 5 * 60_000
/** One answer may take this long, from sending to the last word. */
export const CHAT_TIMEOUT_MS = 5 * 60_000
export const DEEPSEEK_CHAT_MAX_TOKENS = 8_000
export const CLAUDE_CHAT_MAX_TOKENS = 16_000
const BODY_LIMIT = 200_000
const SERVICE_ORDER = ['deepseek', 'claude', 'openai', 'gemini', 'codex']

export const CHAT_SYSTEM = [
  '你是 Parcours 里的法语学习助手，对话的人是中文母语的法语学习者。',
  '用中文解释词义、语法、用法和语气；法语例句照原样写出，不翻译成中文腔，也不改写成别的句子。',
  '不编造出处：不说某句话出自哪本书、哪篇文章或哪位作者，除非用户在对话里给出了来源；不确定时直说不确定。',
  '你不能调用工具、联网或读写文件，只根据这段对话回答。',
].join('\n')

export class AiChatError extends Error {
  constructor(message, statusCode = 400, code) { super(message); this.statusCode = statusCode; if (code) this.code = code }
}

const serviceName = (service) => GENERATION_SERVICE_NAMES[service] ?? 'AI'

// ---- Services and model lists ---------------------------------------------------------------------

/**
 * `deps` replace every transport in tests: deepseek { getCredential, listModels, fetch }, claude { keyPresent, readKey,
 * createClient }, codex { signedIn, listModels, ask }. `now()` for the cache.
 */
export function createAiModels(deps = {}, { now = () => Date.now() } = {}) {
  const deepseek = { getCredential: getReadingCredential, listModels: listDeepSeekModels, fetch: deepSeekFetch, ...deps.deepseek }
  const claude = { keyPresent: claudeKeyPresent, readKey: readClaudeKey, ...deps.claude }
  const codex = { signedIn: codexSignedIn, listModels: listCodexModels, ask: askCodexChat, ...deps.codex }
  // The official-API services (generationProvider's OFFICIAL_APIS): { keyPresent, readKey, fetch } each.
  const official = Object.fromEntries(Object.entries(OFFICIAL_APIS).map(([id, api]) => [id, { keyPresent: api.keyPresent, readKey: api.readKey, ...deps[id] }]))
  const cache = new Map()

  async function availability(service) {
    try {
      if (service === 'deepseek') return await deepseek.getCredential() ? { available: true } : { available: false, reason: '钥匙串里没有 DeepSeek 密钥。' }
      if (service === 'claude') {
        const found = await claude.keyPresent()
        const present = found && typeof found === 'object' ? Boolean(found.profile || found.shared) : Boolean(found)
        return present ? { available: true } : { available: false, reason: '钥匙串里没有 Claude 密钥，可以在「设置 › AI 服务」粘贴。' }
      }
      if (official[service]) {
        const found = await official[service].keyPresent()
        const present = found && typeof found === 'object' ? Boolean(found.profile || found.shared) : Boolean(found)
        return present ? { available: true } : { available: false, reason: `钥匙串里没有 ${serviceName(service)} 密钥，可以在「设置 › AI 服务」粘贴。` }
      }
      const status = await codex.signedIn()
      return status?.signedIn ? { available: true } : { available: false, reason: status?.message || '这台 Mac 上的 Codex 没有登录。' }
    } catch {
      return { available: false, reason: `没有查到 ${serviceName(service)} 的状态。` }
    }
  }

  /** `[{ id, label, ... }]` straight from the service; throws with the reason when it cannot be fetched. */
  async function fetchModels(service, signal) {
    if (service === 'deepseek') {
      const credential = await deepseek.getCredential()
      if (!credential) throw new AiChatError('钥匙串里没有 DeepSeek 密钥。', 409, 'auth')
      let ids
      try { ids = await deepseek.listModels(credential, signal) } catch (error) { throw new AiChatError(friendlyReadingError(error), 502, errorCode('deepseek', error)) }
      return (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && id).map((id) => ({ id, label: id }))
    }
    if (service === 'claude') {
      try { return await listClaudeModels({ signal }, { readKey: claude.readKey, createClient: claude.createClient }) } catch (error) {
        throw new AiChatError(friendlyClaudeError(error), error?.statusCode ?? 502, errorCode('claude', error))
      }
    }
    if (official[service]) {
      const api = OFFICIAL_APIS[service]
      try { return await api.listModels({ signal }, official[service]) } catch (error) {
        throw new AiChatError(api.friendlyError(error), error?.statusCode === 503 ? 409 : 502, api.errorCode(error))
      }
    }
    const status = await codex.signedIn()
    if (!status?.signedIn) throw new AiChatError(status?.message || '这台 Mac 上的 Codex 没有登录。', 409, 'auth')
    try { return await codex.listModels() } catch (error) { throw new AiChatError(friendlyCodexError(error), 502, errorCode('codex', error)) }
  }

  async function list(service, { signal, fresh = false } = {}) {
    const cached = cache.get(service)
    if (!fresh && cached && now() - cached.at < MODELS_TTL_MS) return cached.models
    const models = await fetchModels(service, signal)
    cache.set(service, { at: now(), models })
    return models
  }

  return {
    deps: { deepseek, claude, codex, official },
    /** GET /api/ai/models */
    async services() {
      const states = await Promise.all(SERVICE_ORDER.map(async (service) => ({ service, name: serviceName(service), ...await availability(service) })))
      return { services: states, checkModel: CHECK_MODEL }
    },
    /** GET /api/ai/models?service=: never throws for a list that cannot be fetched; says why instead. */
    async models(service, options) {
      if (!isGenerationService(service)) throw new AiChatError('AI 服务无效。', 400)
      try {
        return { service, models: (await list(service, options)).map(({ id, label }) => ({ id, label })) }
      } catch (error) {
        return { service, models: [], error: error instanceof AiChatError ? error.message : `没有取到 ${serviceName(service)} 的模型列表。` }
      }
    },
    /** The listed entry for `model`, or AiChatError: 400 when it is not in the list, the reason when there is no list. */
    async requireModel(service, model) {
      if (!isGenerationService(service)) throw new AiChatError('AI 服务无效。', 400)
      let models
      try { models = await list(service) } catch (error) {
        throw new AiChatError(`没有取到 ${serviceName(service)} 的模型列表：${String(error?.message ?? '').replace(/[。.]$/u, '')}。`, error instanceof AiChatError && error.code === 'auth' ? 409 : 502)
      }
      const entry = models.find((item) => item.id === model)
      if (!entry) throw new AiChatError(`${serviceName(service)} 现在的模型列表里没有 ${model}，请重新选择。`, 400)
      return entry
    },
    clear() { cache.clear() },
  }
}

// ---- Errors ----------------------------------------------------------------------------------------

/** network | auth | quota | other, from each service's own error shape. */
export function errorCode(service, error) {
  if (error instanceof AiChatError && error.code) return error.code
  if (service === 'deepseek') {
    if (error?.code === 'DEEPSEEK_NETWORK' || error?.code === 'DEEPSEEK_TIMEOUT') return 'network'
    if (error?.statusCode === 401 || error?.statusCode === 403) return 'auth'
    if (error?.statusCode === 402) return 'quota'
    return 'other'
  }
  if (service === 'claude') {
    if (error instanceof Anthropic.APIConnectionError) return 'network'
    if (!(error instanceof Anthropic.APIError)) return error?.statusCode === 503 ? 'auth' : 'other'
    if (error.status === 402 || error.type === 'billing_error' || /spend_limit|billing/u.test(error.errorCode ?? '')
      || error.status === 400 && /credit balance/iu.test(error.apiMessage ?? '')) return 'quota'
    if (error.status === 401 || error.status === 403) return 'auth'
    if (error.status === 408 || error.status === 504) return 'network'
    return 'other'
  }
  if (OFFICIAL_APIS[service]) return OFFICIAL_APIS[service].errorCode(error)
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (/usage limit|额度/iu.test(message)) return 'quota'
  if (/登录|sign/iu.test(message)) return 'auth'
  return 'other'
}

function friendly(service, error, model) {
  if (error instanceof AiChatError) return error.message
  if (service === 'deepseek') return friendlyReadingError(error)
  if (service === 'claude') return friendlyClaudeError(error, model)
  if (OFFICIAL_APIS[service]) return OFFICIAL_APIS[service].friendlyError(error, model)
  return friendlyCodexError(error)
}

// ---- Streaming one answer ------------------------------------------------------------------------

/** DeepSeek chat/completions with stream: true; only `content` is passed on, never `reasoning_content`. */
async function streamDeepSeek({ fetch, credential, model, messages, signal, onText }) {
  const response = await fetch('/chat/completions', credential, {
    method: 'POST', signal, timeoutMs: CHAT_TIMEOUT_MS + 5_000, retries: false,
    body: JSON.stringify({ model, messages, stream: true, max_tokens: DEEPSEEK_CHAT_MAX_TOKENS }),
  })
  if (!response.body) throw Object.assign(new Error('DeepSeek 没有返回内容。'), { code: 'DEEPSEEK_NETWORK' })
  const decoder = new TextDecoder()
  let buffer = '', finish
  const line = (raw) => {
    const text = raw.trim()
    if (!text.startsWith('data:')) return
    const data = text.slice(5).trim()
    if (!data || data === '[DONE]') return
    let event
    try { event = JSON.parse(data) } catch { return }
    const choice = event?.choices?.[0]
    const content = choice?.delta?.content
    if (typeof content === 'string' && content) onText(content)
    if (choice?.finish_reason) finish = choice.finish_reason
  }
  try {
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true })
      let index
      while ((index = buffer.indexOf('\n')) >= 0) { line(buffer.slice(0, index)); buffer = buffer.slice(index + 1) }
    }
    buffer += decoder.decode()
    if (buffer) line(buffer)
  } catch (error) {
    signal?.throwIfAborted()
    throw Object.assign(new Error('DeepSeek 的回复没有收完，连接中断了。'), { code: 'DEEPSEEK_NETWORK', cause: error })
  }
  return { truncated: finish === 'length' }
}

/** Claude through the SDK's messages.stream; text deltas are passed on as they come. */
async function streamClaude({ createClient, readKey, model, capabilities, maxTokens, effort, history, signal, onText }) {
  const key = await readKey()
  if (!key) throw new AiChatError('钥匙串里没有 Claude 密钥。', 409, 'auth')
  const client = (createClient ?? ((apiKey) => new Anthropic({ apiKey })))(key)
  const shape = claudeRequestShape(model, claudeEffort(effort), capabilities)
  const params = {
    model,
    max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, CLAUDE_CHAT_MAX_TOKENS) : CLAUDE_CHAT_MAX_TOKENS,
    system: CHAT_SYSTEM,
    messages: history.map((message) => ({ role: message.role, content: message.text })),
    ...(shape.thinking ? { thinking: shape.thinking } : {}),
    ...(shape.effort ? { output_config: { effort: shape.effort } } : {}),
  }
  // No automatic retry (maxRetries 0): a failure is shown, not quietly sent again.
  const stream = client.messages.stream(params, { signal, timeout: CHAT_TIMEOUT_MS, maxRetries: 0 })
  stream.on('text', (delta) => { if (delta) onText(delta) })
  const message = await stream.finalMessage()
  if (message?.stop_reason === 'refusal') throw new AiChatError('Claude 拒绝回答这条消息。', 502, 'other')
  return { truncated: message?.stop_reason === 'max_tokens' }
}

/** Codex answers whole: the chat so far as one text, sent to an ephemeral, tool-less thread. */
async function askCodex({ ask, model, effort, history, signal, onText }) {
  const text = history.map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.text}`).join('\n\n')
  const answer = await ask({ model, effort, instructions: `${CHAT_SYSTEM}\n下面是这段对话，请回答最后一条用户消息。`, text, signal, answerTimeoutMs: CHAT_TIMEOUT_MS })
  if (answer) onText(String(answer))
  return { truncated: false }
}

// ---- Stored chats --------------------------------------------------------------------------------

const newId = () => randomBytes(16).toString('hex')
const titleOf = (message) => Array.from(message.replace(/\s+/gu, ' ').trim()).slice(0, TITLE_LENGTH).join('')

export function createChatStore(directory) {
  const folder = () => join(directory(), AI_CHATS_FOLDER)
  const pathOf = (id) => {
    if (!CHAT_ID.test(String(id))) throw new AiChatError('没有找到这段对话。', 404)
    return join(folder(), `${id}.json`)
  }
  const valid = (chat) => chat && typeof chat === 'object' && CHAT_ID.test(String(chat.id)) && Array.isArray(chat.messages)
  async function read(id) {
    const path = pathOf(id)
    const chat = await readJsonTolerant(path, undefined)
    if (!valid(chat) || chat.id !== id) throw new AiChatError('没有找到这段对话。', 404)
    return chat
  }
  /** One read-change-write per chat at a time, written under a temporary name and renamed (atomic). */
  function update(id, change) {
    const path = pathOf(id)
    return serialized(`ai-chat\0${path}`, async () => {
      const current = await readJsonTolerant(path, undefined, { valid, forWrite: true })
      const next = change(valid(current) ? current : undefined)
      if (!next) return current
      await ensureDirectory(folder())
      await writeFileAtomic(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
      return next
    })
  }
  return {
    newId,
    read,
    update,
    async list() {
      let names
      try { names = await readdir(folder()) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
      const chats = []
      for (const name of names) {
        const id = name.replace(/\.json$/u, '')
        if (id === name || !CHAT_ID.test(id)) continue
        let chat
        try { chat = JSON.parse(await readFile(join(folder(), name), 'utf8')) } catch { continue /* a damaged chat is left out, not fatal */ }
        if (!valid(chat) || chat.id !== id) continue
        chats.push({ id, title: String(chat.title ?? ''), updatedAt: String(chat.updatedAt ?? chat.createdAt ?? ''), messageCount: chat.messages.length })
      }
      return chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async remove(id) {
      const path = pathOf(id)
      return serialized(`ai-chat\0${path}`, async () => {
        const chat = await readJsonTolerant(path, undefined)
        if (!valid(chat)) throw new AiChatError('没有找到这段对话。', 404)
        await rm(path, { force: true })
        return { deleted: true }
      })
    },
  }
}

// ---- Sending one message -------------------------------------------------------------------------

/** The request body, checked: { chatId?, service, model, message }. */
export function validateChatInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AiChatError('请求格式不对。', 400)
  const { chatId, service, model, message } = input
  if (chatId !== undefined && chatId !== null && !CHAT_ID.test(String(chatId))) throw new AiChatError('对话编号无效。', 400)
  if (!isGenerationService(service)) throw new AiChatError('AI 服务无效，请重新选择。', 400)
  if (typeof model !== 'string' || !model.trim() || model.length > 200) throw new AiChatError('模型无效，请重新选择。', 400)
  if (typeof message !== 'string' || !message.trim()) throw new AiChatError('消息是空的。', 400)
  if (message.length > MESSAGE_MAX) throw new AiChatError(`消息太长，最多 ${MESSAGE_MAX} 字。`, 400)
  return { chatId: chatId ?? undefined, service, model, message }
}

/**
 * `learnDirectory()`, `settings()` (the learn store's),
 * `models` (createAiModels). `now()` for timestamps, `timeoutMs` for tests.
 */
export function createAiChat({ learnDirectory, settings, models = createAiModels(), now = () => new Date(), timeoutMs = CHAT_TIMEOUT_MS } = {}) {
  const store = createChatStore(learnDirectory)
  const { deepseek, claude, codex, official = {} } = models.deps

  /**
   * Checks everything before anything is sent (JSON errors: 400/404/409), then answers NDJSON: start (new chat),
   * delta…, then done or error. Closing the connection cancels. Saved: the learner's message always (before the
   * call); the answer when done; on a cancel or an error after some text arrived, that text with `stopped: true`;
   * nothing for the assistant when no text arrived.
   */
  async function send(input, { request, response }) {
    const { chatId, service, model, message } = validateChatInput(input)
    const existing = chatId ? await store.read(chatId) : undefined
    const entry = await models.requireModel(service, model)
    const learnerSettings = await settings()
    const effort = chosenEffort(learnerSettings)
    let codexEffort
    if (service === 'codex') {
      codexEffort = effort ?? CODEX_DEFAULT_EFFORT
      if (Array.isArray(entry.efforts) && entry.efforts.length && !entry.efforts.includes(codexEffort)) throw new AiChatError(`${model} 不支持「设置」里选的推理强度（${codexEffort}），请换一个强度或模型。`, 400)
    }
    let credential
    if (service === 'deepseek') {
      credential = await deepseek.getCredential()
      if (!credential) throw new AiChatError('钥匙串里没有 DeepSeek 密钥。', 409)
    }

    // The learner's message is kept whatever happens next.
    const at = () => now().toISOString()
    const id = existing?.id ?? store.newId()
    const userMessage = { role: 'user', text: message, at: at() }
    const saved = await store.update(id, (current) => current
      ? { ...current, updatedAt: userMessage.at, messages: [...current.messages, userMessage] }
      : { id, title: titleOf(message), createdAt: userMessage.at, updatedAt: userMessage.at, messages: [userMessage] })
    const history = saved.messages.filter((item) => (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text)

    const controller = new AbortController()
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = AbortSignal.any([controller.signal, deadline])
    const onClose = () => { if (!response.writableEnded) controller.abort() }
    response.on('close', onClose)
    request?.on?.('aborted', onClose)
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    const write = (event) => { if (!controller.signal.aborted && !response.writableEnded) response.write(`${JSON.stringify(event)}\n`) }
    if (!existing) write({ type: 'start', chatId: id, title: saved.title })

    let text = ''
    const onText = (delta) => { text += delta; write({ type: 'delta', text: delta }) }
    const keepStopped = async () => {
      if (!text) return
      await store.update(id, (current) => current && { ...current, updatedAt: at(), messages: [...current.messages, { role: 'assistant', text, service, model, at: at(), stopped: true }] }).catch(() => undefined)
    }
    try {
      if (service === 'deepseek') {
        await streamDeepSeek({ fetch: deepseek.fetch, credential, model, signal, onText,
          messages: [{ role: 'system', content: CHAT_SYSTEM }, ...history.map((item) => ({ role: item.role, content: item.text }))] })
      } else if (service === 'claude') {
        await streamClaude({ createClient: claude.createClient, readKey: claude.readKey, model, capabilities: entry.capabilities, maxTokens: entry.maxTokens, effort, history, signal, onText })
      } else if (OFFICIAL_APIS[service]) {
        // One whole answer, shown when it arrives (these two are not streamed).
        const answer = await OFFICIAL_APIS[service].ask({ model, system: CHAT_SYSTEM, history: history.map((item) => ({ role: item.role, text: item.text })), effort, maxTokens: CLAUDE_CHAT_MAX_TOKENS, signal, timeoutMs: timeoutMs + 5_000 }, official[service])
        if (answer.text) onText(answer.truncated ? `${answer.text}\n\n（回答到了长度上限，在这里被截断。）` : answer.text)
      } else {
        await askCodex({ ask: codex.ask, model, effort: codexEffort, history, signal, onText })
      }
      if (controller.signal.aborted) { await keepStopped(); return }
      if (deadline.aborted) throw new AiChatError(`${serviceName(service)} 等了 ${Math.round(timeoutMs / 60_000) || 1} 分钟还没答完，已停止。`, 504, 'network')
      if (!text) throw new AiChatError(`${serviceName(service)} 没有返回可显示的回答。`, 502, 'other')
      const reply = { role: 'assistant', text, service, model, at: at() }
      await store.update(id, (current) => current && { ...current, updatedAt: reply.at, messages: [...current.messages, reply] })
      write({ type: 'done', message: reply })
    } catch (error) {
      await keepStopped()
      if (controller.signal.aborted) return
      if (deadline.aborted) write({ type: 'error', message: `${serviceName(service)} 等了 ${Math.round(timeoutMs / 60_000) || 1} 分钟还没答完，已停止。`, code: 'network' })
      else write({ type: 'error', message: friendly(service, error, model), code: errorCode(service, error) })
    } finally {
      response.off('close', onClose)
      request?.off?.('aborted', onClose)
      if (!response.writableEnded) response.end()
    }
  }

  return { store, models, send }
}

const sendJson = (response, status, payload) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(payload))
}

/**
 * GET /api/ai/models[?service=], POST /api/ai/chat, GET /api/ai/chats, GET|DELETE /api/ai/chats/:id.
 * Resolves true when it answered. POST needs a JSON Content-Type (a form on another page cannot send one without
 * a preflight, which this server never grants).
 */
export function createAiChatRoutes(chat) {
  return async (request, url, response) => {
    const { pathname } = url
    if (pathname !== '/api/ai/models' && pathname !== '/api/ai/chat' && pathname !== '/api/ai/chats' && !pathname.startsWith('/api/ai/chats/')) return false
    try {
      if (pathname === '/api/ai/models' && request.method === 'GET') {
        const service = url.searchParams.get('service')
        sendJson(response, 200, service === null ? await chat.models.services() : await chat.models.models(service)); return true
      }
      if (pathname === '/api/ai/chat' && request.method === 'POST') {
        if (!/^application\/json(?:\s*;|\s*$)/iu.test(String(request.headers['content-type'] ?? ''))) throw new AiChatError('请求格式不对：这里只接受 JSON 请求。', 415)
        let input
        try { input = JSON.parse(await readBodyText(request, BODY_LIMIT, () => new AiChatError('消息太长。', 413))) } catch (error) {
          if (error instanceof AiChatError) throw error
          throw new AiChatError('请求不是有效 JSON。', 400)
        }
        await chat.send(input, { request, response }); return true
      }
      if (pathname === '/api/ai/chats' && request.method === 'GET') { sendJson(response, 200, { chats: await chat.store.list() }); return true }
      const id = pathname.slice('/api/ai/chats/'.length)
      if (pathname.startsWith('/api/ai/chats/') && !id.includes('/')) {
        if (request.method === 'GET') { sendJson(response, 200, await chat.store.read(id)); return true }
        if (request.method === 'DELETE') { sendJson(response, 200, await chat.store.remove(id)); return true }
      }
      sendJson(response, 405, { error: '这个操作不支持。' }); return true
    } catch (error) {
      if (response.headersSent || response.destroyed) { if (!response.writableEnded) response.end(); return true }
      if (error instanceof AiChatError) sendJson(response, error.statusCode, { error: error.message })
      else if (['EDAMAGED', 'ESYMLINK'].includes(error?.code)) sendJson(response, 500, { error: error.message })
      else if (error?.statusCode === 503) sendJson(response, 503, { error: error.message }) // read during an export or a restore (safeFiles.mjs)
      else sendJson(response, 500, { error: 'AI 对话没有完成，请重试。' })
      return true
    }
  }
}

