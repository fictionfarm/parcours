// OpenAI through its official API (Responses API) with the learner's own key.
// Not the retired Codex path (codex.mjs), which used this Mac's Codex app and a ChatGPT subscription.
// Reference: https://developers.openai.com/api/reference/resources/responses/methods/create (read 2026-12-09).
import { createOfficialApi } from './officialApi.mjs'

/** The flagship text model on OpenAI's models page (2026-12-09). The learner's account must list it; 检查连接 says so. */
export const OPENAI_MODEL = 'gpt-6.2-astra'
export const OPENAI_KEYCHAIN_SERVICE = 'Parcours OpenAI API'

// /v1/models lists everything the key can call; the app only talks text.
const TEXT_MODEL = /^(?:gpt-|o\d|chatgpt-)/u
const NOT_TEXT = /image|realtime|transcribe|tts|audio|live|embedding|whisper|moderation|search|cyber|rosalind/u

export const openAi = createOfficialApi({
  id: 'openai', name: 'OpenAI', keychainService: OPENAI_KEYCHAIN_SERVICE, model: OPENAI_MODEL, consoleName: 'OpenAI 控制台',
  baseUrl: 'https://api.openai.com/v1',
  headers: (key) => ({ Authorization: `Bearer ${key}` }),
  // A 429 for an exhausted balance or a spend limit (organization, project or key) is not a rate limit: waiting does not clear it.
  quota: (status, body) => status === 429 && /insufficient_quota|billing|spend|budget|credit|hard_limit/iu.test(`${body?.error?.code ?? ''} ${body?.error?.type ?? ''}`),
  listPath: () => '/models',
  readList: (body) => ({ models: (Array.isArray(body.data) ? body.data : [])
    .filter((item) => typeof item?.id === 'string' && TEXT_MODEL.test(item.id) && !NOT_TEXT.test(item.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((item) => ({ id: item.id, label: item.id })) }),
  modelPath: (model) => `/models/${encodeURIComponent(model)}`,
  completion: ({ model, system, turns, json, effort, maxTokens }) => ({ path: '/responses', body: {
    model, store: false, max_output_tokens: maxTokens,
    // JSON mode needs the word JSON in the input itself, so the system text goes in as a developer message.
    input: [...(system ? [{ role: 'developer', content: system }] : []), ...turns],
    ...(json ? { text: { format: { type: 'json_object' } } } : {}),
    ...(effort ? { reasoning: { effort } } : {}),
  } }),
  readCompletion(body) {
    const parts = (Array.isArray(body.output) ? body.output : []).filter((item) => item?.type === 'message').flatMap((item) => Array.isArray(item.content) ? item.content : [])
    const text = parts.filter((part) => part?.type === 'output_text' && typeof part.text === 'string').map((part) => part.text).join('')
    return { text, truncated: body.status === 'incomplete' && body.incomplete_details?.reason === 'max_output_tokens',
      refused: !text && (parts.some((part) => part?.type === 'refusal') || body.incomplete_details?.reason === 'content_filter') }
  },
})
