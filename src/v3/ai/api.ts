import { ApiError, fetchJson } from '../api'

/* AI (docs/tasks/ai-sidebar-contract.md): which services and models can be used, the chats kept on
   this Mac, and one chat turn read as NDJSON. Only what the learner types here is sent. */

export type AiService = 'deepseek' | 'claude' | 'openai' | 'gemini' | 'codex'
export interface AiServiceStatus { service: AiService; name: string; available: boolean; reason?: string }
export interface AiCatalog { services: AiServiceStatus[]; checkModel: string }
export interface AiModel { id: string; label: string }
export interface AiModelList { service: AiService; models: AiModel[]; error?: string }
export interface AiChoice { service: AiService; model: string }
export interface AiChatMessage { role: 'user' | 'assistant'; text: string; service?: AiService; model?: string; at?: string; stopped?: boolean }
export interface AiChatSummary { id: string; title: string; updatedAt: string; messageCount: number }
export interface AiChat { id: string; title: string; createdAt: string; updatedAt: string; messages: AiChatMessage[] }
export type AiErrorCode = 'network' | 'auth' | 'quota' | 'aborted' | 'other'
export type AiChatEvent = { type: 'start'; chatId: string; title: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: AiChatMessage }
  | { type: 'error'; message: string; code?: AiErrorCode }

export const SERVICE_NAMES: Record<AiService, string> = { deepseek: 'DeepSeek', claude: 'Claude', openai: 'OpenAI', gemini: 'Gemini', codex: 'Codex' }

/** Refused before anything was sent (400/409): the service's reason, and its code when it gives one. */
export class AiRefusal extends ApiError {
  readonly code?: string
  constructor(message: string, status: number, code?: string) { super(message, status); this.code = code }
}

const enc = encodeURIComponent
export const aiApi = {
  catalog: (signal?: AbortSignal) => fetchJson<AiCatalog>('/api/ai/models', { signal }),
  models: (service: AiService, signal?: AbortSignal) => fetchJson<AiModelList>(`/api/ai/models?service=${enc(service)}`, { signal }),
  chats: () => fetchJson<{ chats: AiChatSummary[] }>('/api/ai/chats').then((result) => result.chats),
  chat: (chatId: string, signal?: AbortSignal) => fetchJson<AiChat>(`/api/ai/chats/${enc(chatId)}`, { signal }),
  remove: (chatId: string) => fetchJson<{ deleted: true }>(`/api/ai/chats/${enc(chatId)}`, { method: 'DELETE' }),
  send: (body: { chatId?: string; service: AiService; model: string; message: string }, onEvent: (event: AiChatEvent) => void, signal?: AbortSignal) =>
    streamChat(body, onEvent, signal),
}

/**
 * Reads an NDJSON body line by line. Aborting `signal` stops reading at once and cancels the body,
 * so a stopped request is let go even when the response did not come from the network.
 */
export async function readNdjson<T>(response: Response, onEvent: (event: T) => void, signal?: AbortSignal) {
  if (!response.body) return
  const reader = response.body.getReader(), decoder = new TextDecoder()
  const stop = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', stop, { once: true })
  let buffered = ''
  const take = (line: string) => {
    if (!line.trim() || signal?.aborted) return
    let event: T
    try { event = JSON.parse(line) as T } catch { return }
    onEvent(event)
  }
  try {
    for (;;) {
      if (signal?.aborted) return
      const { done, value } = await reader.read()
      if (signal?.aborted) return
      buffered += decoder.decode(value, { stream: !done })
      const lines = buffered.split('\n')
      buffered = lines.pop() ?? ''
      lines.forEach(take)
      if (done) break
    }
    take(buffered)
  } catch (error) {
    if (signal?.aborted) return
    throw error
  } finally { signal?.removeEventListener('abort', stop) }
}

/** POST /api/ai/chat. Resolves when the stream ends; a refusal before sending throws AiRefusal. Closing it (abort) cancels the turn. */
async function streamChat(body: { chatId?: string; service: AiService; model: string; message: string }, onEvent: (event: AiChatEvent) => void, signal?: AbortSignal) {
  let response: Response
  try {
    response = await fetch('/api/ai/chat', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('本机服务没有响应，请稍后再试。', { cause: error })
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string; code?: string }
    throw new AiRefusal(payload.error ?? `没有发送（${response.status}）。`, response.status, payload.code)
  }
  await readNdjson(response, onEvent, signal)
}
