import Anthropic from '@anthropic-ai/sdk'
import { transformJSONSchema } from '@anthropic-ai/sdk/lib/transform-json-schema'
import { READING_MODEL } from './readingProvider.mjs'
import { createProfileKeychain } from './profileKeychain.mjs'

export const CLAUDE_MODEL = 'claude-opus-5-5'
export const CLAUDE_KEYCHAIN_SERVICE = 'Parcours Claude API'
export const CLAUDE_KEYCHAIN_ACCOUNT = 'local-user'
export const CLAUDE_NO_KEY = '还没有 Claude 密钥，请在「设置 › AI 服务」粘贴密钥后再试。'
/** Thinking is always on for this model and counts toward max_tokens, so budgets tuned for DeepSeek without thinking get a floor. */
export const CLAUDE_DEFAULT_MAX_TOKENS = 16_000
export const CLAUDE_MIN_MAX_TOKENS = 8_000
const CLAUDE_MAX_OUTPUT = 128_000
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

export class ClaudeError extends Error {
  constructor(message, statusCode = 502) {
    super(message)
    this.service = 'claude'
    this.statusCode = statusCode
  }
}

/** Settings share one reasoning-effort choice; Claude has no `ultra`, so it runs at `max`. Nothing chosen: the model's default. */
export function claudeEffort(effort) {
  if (effort === 'ultra') return 'max'
  return CLAUDE_EFFORTS.has(effort) ? effort : undefined
}

/**
 * Fixed Chinese messages only: the SDK's own text can quote the request, so it is never shown.
 * The key never reaches these strings.
 */
export function friendlyClaudeError(error, model = CLAUDE_MODEL) {
  if (error instanceof ClaudeError) return error.message
  if (error instanceof Anthropic.APIConnectionTimeoutError) return '连接 Claude 超时，请稍后重试。'
  if (error instanceof Anthropic.APIConnectionError) return '无法连接 Claude，请检查网络后重试。'
  if (!(error instanceof Anthropic.APIError)) return 'Claude 暂时无法完成请求，请稍后重试。'
  const code = error.errorCode ?? ''
  // 402 / billing_error, the monthly spend caps (a 429 that retrying cannot clear), and the older "credit balance" 400.
  if (error.status === 402 || error.type === 'billing_error' || /spend_limit|billing/u.test(code)
    || error.status === 400 && /credit balance/iu.test(error.apiMessage ?? '')) return 'Claude 账户额度不足，请在 Anthropic 控制台充值或调整用量上限后重试。'
  if (error.status === 401) return 'Claude 密钥无效，请在设置中移除后重新粘贴。'
  if (error.status === 403) return 'Claude 密钥没有使用权限，请检查 Anthropic 控制台里的账户和工作区设置。'
  if (error.status === 404) return `当前 Claude 账户不能使用 ${model}。`
  if (error.status === 429) return 'Claude 请求过于频繁，请稍后重试。'
  if (error.status === 408 || error.status === 504) return '连接 Claude 超时，请稍后重试。'
  if (error.status === 413) return '这次发给 Claude 的内容太长，没有完成。'
  if (typeof error.status === 'number' && error.status >= 500) return 'Claude 服务暂时繁忙，请稍后重试。'
  if (error.status === 400) return 'Claude 没有接受这次请求，请稍后重试。'
  return 'Claude 暂时无法完成请求，请稍后重试。'
}

/** Characters an Anthropic key uses; anything else would break the quoted `security -i` command. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{20,512}$/u

/**
 * The key lives in the login Keychain, one item per profile (profileKeychain.mjs): the installed app and
 * the trial each read their own item first and fall back to the one saved before (account « local-user »,
 * shared by every profile); saving and removing only touch this profile's item. The Keychain is named by
 * the account's real home, so it is found when HOME points at an isolated profile (the trial build).
 * `run(args, stdin)` replaces /usr/bin/security in tests.
 */
export function createClaudeKeychain({ platform = process.platform, ...options } = {}) {
  const store = createProfileKeychain({ service: CLAUDE_KEYCHAIN_SERVICE, pattern: KEY_PATTERN, platform, invalid: (message, statusCode) => new ClaudeError(message, statusCode), ...options })
  return {
    label: store.label,
    account: store.account,
    async read() { return (await store.read())?.key ?? null },
    /** `{ profile, shared }`: whether this profile has its own item, and whether the shared one exists. */
    presence: () => store.presence(),
    async present() { const found = await store.presence(); return found.profile || found.shared },
    async save(rawKey) {
      const key = typeof rawKey === 'string' ? rawKey.trim() : ''
      if (!KEY_PATTERN.test(key)) throw new ClaudeError('这不像 Claude API 密钥，请从 Anthropic 控制台重新复制。', 400)
      if (platform !== 'darwin') throw new ClaudeError('只有 macOS 钥匙串可以保存 Claude 密钥。', 409)
      try { await store.save(key) } catch { throw new ClaudeError('没有把 Claude 密钥保存到钥匙串，请重试。', 500) }
    },
    /** This profile's item only. */
    remove: () => store.remove(),
  }
}

// Under the test runner the real Keychain is never touched: a test that forgets to inject one finds no key.
const testRun = async () => ({ code: 1, stdout: '' })
const defaultKeychain = createClaudeKeychain(process.env.VITEST ? { run: testRun } : {})
export const readClaudeKey = () => defaultKeychain.read()
/** Resolves `{ profile, shared }` (claudeStatus reads it); generationServicesStatus passes it straight on. */
export const claudeKeyPresent = () => defaultKeychain.presence()
export const saveClaudeKey = (key) => defaultKeychain.save(key)
export const removeClaudeKey = () => defaultKeychain.remove()

const defaultClient = (apiKey) => new Anthropic({ apiKey })

/** OpenAI-style messages → Claude's top-level `system` plus user/assistant turns. */
export function claudeMessages(messages = []) {
  const text = (content) => typeof content === 'string' ? content : JSON.stringify(content)
  const system = messages.filter((message) => message.role === 'system').map((message) => text(message.content)).join('\n\n')
  const turns = messages.filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({ role: message.role, content: text(message.content) }))
  return { system, turns }
}

/** Effort levels from lowest to highest, for stepping down to one a model accepts. */
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
// Per the claude-api skill (2026-11): adaptive thinking and output_config.effort are accepted by Opus 4.6 and later,
// Sonnet 4.6 and later, Haiku 5.5, Fable and Mythos; `xhigh` arrived with Opus 4.7 (Opus/Sonnet 4.6 stop at max
// without xhigh). Older models (Haiku 4.5, Sonnet 4.5, …) take neither. Used only when the Models API gave no capabilities.
const ADAPTIVE_MODELS = /^claude-(?:(?:opus|sonnet)-4-6|opus-4-[78]|(?:opus|sonnet)-5(?:-\d+)?|haiku-5-5|fable-\d|mythos-\d)(?:$|[-@])/u
const NO_XHIGH_MODELS = /^claude-(?:opus|sonnet)-4-6(?:$|[-@])/u

/**
 * What a request to `model` may carry: `{ thinking?, effort? }`. With the Models API's `capabilities` (from
 * models.list), adaptive thinking only when it says so, and the chosen effort or the nearest lower level it accepts;
 * without them, the skill's table above. A model that takes neither is sent neither, so it never answers 400 for them.
 */
export function claudeRequestShape(model, level, capabilities) {
  if (capabilities && typeof capabilities === 'object') {
    const adaptive = Boolean(capabilities.thinking?.supported && capabilities.thinking?.types?.adaptive?.supported)
    let effort
    if (level && capabilities.effort?.supported) {
      for (let index = EFFORT_ORDER.indexOf(level); index >= 0 && !effort; index--) if (capabilities.effort[EFFORT_ORDER[index]]?.supported) effort = EFFORT_ORDER[index]
    }
    return { ...(adaptive ? { thinking: { type: 'adaptive' } } : {}), ...(effort ? { effort } : {}) }
  }
  if (!ADAPTIVE_MODELS.test(String(model))) return {}
  const effort = level === 'xhigh' && NO_XHIGH_MODELS.test(String(model)) ? 'high' : level
  return { thinking: { type: 'adaptive' }, ...(effort ? { effort } : {}) }
}

/**
 * The account's Claude models, every page (the SDK's list iterates them all), newest first: `[{ id, label, capabilities, maxTokens }]`.
 * `deps.readKey` / `deps.createClient` as for createClaudeConnection. Throws ClaudeError (no key) or the SDK's error.
 */
export async function listClaudeModels({ signal } = {}, deps = {}) {
  const key = await (deps.readKey ?? readClaudeKey)()
  if (!key) throw new ClaudeError(CLAUDE_NO_KEY, 503)
  const client = (deps.createClient ?? defaultClient)(key)
  const models = []
  for await (const info of client.models.list({ limit: 100 }, { signal, timeout: 20_000, maxRetries: 1 })) {
    if (typeof info?.id !== 'string' || !info.id || info.lifecycle === 'retired') continue
    models.push({ id: info.id, label: typeof info.display_name === 'string' && info.display_name ? info.display_name : info.id,
      capabilities: info.capabilities ?? null, ...(Number.isInteger(info.max_tokens) ? { maxTokens: info.max_tokens } : {}) })
    if (models.length >= 1000) break
  }
  return models
}

const finishReason = (stopReason) => stopReason === 'max_tokens' ? 'length' : 'stop'

/**
 * `deps.readKey` and `deps.createClient(apiKey)` replace the Keychain and the SDK client in tests.
 * The returned connection follows createCodexConnection: `complete(body, signal, schema)` answers
 * `{ choices: [{ message: { content }, finish_reason }] }` with the model's JSON text as content.
 */
/**
 * `model` (default CLAUDE_MODEL) is this connection's one model; `capabilities` are its Models API capabilities when
 * known (claudeRequestShape decides whether thinking and effort are sent).
 */
export async function createClaudeConnection({ effort, signal, maxTokens = CLAUDE_DEFAULT_MAX_TOKENS, timeoutMs, model = CLAUDE_MODEL, capabilities } = {}, deps = {}) {
  signal?.throwIfAborted()
  const key = await (deps.readKey ?? readClaudeKey)()
  signal?.throwIfAborted()
  if (!key) throw new ClaudeError(CLAUDE_NO_KEY, 503)
  const client = (deps.createClient ?? defaultClient)(key)
  const shape = claudeRequestShape(model, claudeEffort(effort), capabilities)
  return {
    // The exercise pipeline (deepseek.mjs) drafts with `model` and reviews with `reviewModel`; as with Codex, Claude does both.
    model, reviewModel: model,
    async complete(body, requestSignal, schema) {
      if (body?.model !== model) throw new ClaudeError(`这次 Claude 只使用 ${model}，本次已停止。`)
      const { system, turns } = claudeMessages(body.messages)
      if (!turns.length) throw new ClaudeError('发给 Claude 的请求没有正文，本次已停止。')
      let format
      try { format = schema ? { type: 'json_schema', schema: transformJSONSchema(schema) } : undefined }
      catch { throw new ClaudeError('题目格式无法交给 Claude，本次已停止。') }
      const requested = Number.isInteger(body.max_tokens) && body.max_tokens > 0 ? body.max_tokens : maxTokens
      const outputConfig = { ...(shape.effort ? { effort: shape.effort } : {}), ...(format ? { format } : {}) }
      const params = {
        model,
        max_tokens: Math.min(CLAUDE_MAX_OUTPUT, Math.max(CLAUDE_MIN_MAX_TOKENS, requested)),
        ...(shape.thinking ? { thinking: shape.thinking } : {}),
        ...(system ? { system } : {}),
        messages: turns,
        ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
      }
      let message
      try {
        // Streamed so long drafts are not cut by the SDK's non-streaming limit; only the final message is used.
        const stream = client.messages.stream(params, { signal: requestSignal ?? undefined, ...(timeoutMs ? { timeout: timeoutMs } : {}) })
        message = await stream.finalMessage()
      } catch (error) {
        requestSignal?.throwIfAborted()
        throw new ClaudeError(friendlyClaudeError(error, model), error?.status === 429 ? 429 : 502)
      }
      if (message?.stop_reason === 'refusal') throw new ClaudeError('Claude 拒绝了这次请求，本次没有结果。')
      const content = (message?.content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join('')
      return { model: message?.model ?? model, choices: [{ message: { content }, finish_reason: finishReason(message?.stop_reason) }] }
    },
  }
}

/**
 * Sent only when the learner clicks 检查连接: retrieving the model's record is free and shows that
 * the key is accepted and the model is available. Credit is only known on the first real request.
 */
export async function checkClaudeConnection({ signal } = {}, deps = {}) {
  const key = await (deps.readKey ?? readClaudeKey)()
  if (!key) return { ok: false, model: CLAUDE_MODEL, message: CLAUDE_NO_KEY }
  try {
    await (deps.createClient ?? defaultClient)(key).models.retrieve(CLAUDE_MODEL, { signal, timeout: 20_000, maxRetries: 1 })
    return { ok: true, model: CLAUDE_MODEL, message: `连接正常 · 密钥可用，能使用 ${CLAUDE_MODEL}；额度要到第一次出题时才能确认。` }
  } catch (error) {
    signal?.throwIfAborted()
    return { ok: false, model: CLAUDE_MODEL, message: friendlyClaudeError(error) }
  }
}

/**
 * What 设置 shows for Claude; presence only, no request. `found` is `{ profile, shared }` (or a plain
 * boolean, read as this profile's own key). `scope`: whose key is used, this profile's or the shared one.
 */
export function claudeStatus(found, profile = defaultKeychain.label) {
  const presence = found && typeof found === 'object' ? found : { profile: Boolean(found), shared: false }
  const configured = Boolean(presence.profile || presence.shared)
  const scope = presence.profile ? 'profile' : presence.shared ? 'shared' : undefined
  return { configured, ...(scope ? { scope } : {}), profile, model: CLAUDE_MODEL, checkModel: READING_MODEL,
    message: configured ? `已找到密钥 · 起草用 ${CLAUDE_MODEL}，核对用 DeepSeek flash` : '还没有 Claude 密钥' }
}

/**
 * /api/ai/claude/key (POST saves, DELETE removes) and /api/ai/claude/check (POST, a single free request).
 * Answers `{ status, payload }`, or undefined for any other path. No response carries the key.
 * `contentType` must be application/json (415 otherwise, before the Keychain or the body is touched).
 */
export async function claudeRoute({ pathname, method, body, contentType }, deps = {}) {
  const keychain = deps.keychain ?? defaultKeychain
  const state = async () => claudeStatus(keychain.presence ? await keychain.presence() : await keychain.present(), keychain.label)
  const known = pathname === '/api/ai/claude/key' && (method === 'POST' || method === 'DELETE') || pathname === '/api/ai/claude/check' && method === 'POST'
  // Another page can post a text/plain form here without a preflight; a JSON type needs one, which this server never grants.
  if (known && !/^application\/json(?:\s*;|\s*$)/iu.test(String(contentType ?? ''))) {
    return { status: 415, payload: { error: '请求格式不对：这里只接受 JSON 请求，本次没有处理。' } }
  }
  try {
    if (pathname === '/api/ai/claude/key' && method === 'POST') {
      const input = await body()
      await keychain.save(input?.key)
      return { status: 200, payload: await state() }
    }
    if (pathname === '/api/ai/claude/key' && method === 'DELETE') {
      // Only this profile's item; a shared key saved before stays (Keychain Access can remove it).
      await keychain.remove()
      const current = await state()
      if (current.scope === 'profile') throw new ClaudeError('钥匙串里的 Claude 密钥没有移除，请重试。', 500)
      return { status: 200, payload: current }
    }
    if (pathname === '/api/ai/claude/check' && method === 'POST') {
      return { status: 200, payload: await checkClaudeConnection({ signal: deps.signal }, { readKey: () => keychain.read(), createClient: deps.createClient }) }
    }
  } catch (error) {
    if (error instanceof ClaudeError) return { status: error.statusCode, payload: { error: error.message } }
    throw error
  }
  return undefined
}
