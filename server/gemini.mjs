// Gemini through Google's official Gemini API (generateContent) with the learner's own key.
// Reference: https://ai.google.dev/api/generate-content and /api/models (read 2026-12-09).
import { createOfficialApi } from './officialApi.mjs'

/** The strongest reasoning model on Google's models page (2026-12-09). The learner's account must list it; 检查连接 says so. */
export const GEMINI_MODEL = 'gemini-4-carbon'
export const GEMINI_KEYCHAIN_SERVICE = 'Parcours Gemini API'

const NOT_TEXT = /image|banana|tts|live|transcribe|omni|embedding|genie|veo|imagen|aqa/u
/** Gemini's thinking has three levels; the shared setting's higher ones run as `high`. Nothing chosen: nothing sent. */
const thinkingLevel = (effort) => effort === 'low' || effort === 'medium' ? effort : effort ? 'high' : undefined

export const gemini = createOfficialApi({
  id: 'gemini', name: 'Gemini', keychainService: GEMINI_KEYCHAIN_SERVICE, model: GEMINI_MODEL, consoleName: 'Google AI Studio',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  // The key goes in a header, never in the URL.
  headers: (key) => ({ 'x-goog-api-key': key }),
  quota: (status, body) => status === 429 && /quota|billing/iu.test(String(body?.error?.message ?? '')),
  listPath: (pageToken) => `/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
  readList: (body) => ({ next: typeof body.nextPageToken === 'string' && body.nextPageToken ? body.nextPageToken : undefined,
    models: (Array.isArray(body.models) ? body.models : [])
      .filter((item) => typeof item?.name === 'string' && item.name.startsWith('models/gemini-') && !NOT_TEXT.test(item.name)
        && Array.isArray(item.supportedGenerationMethods) && item.supportedGenerationMethods.includes('generateContent'))
      .map((item) => ({ id: item.name.slice('models/'.length), label: typeof item.displayName === 'string' && item.displayName ? item.displayName : undefined })) }),
  modelPath: (model) => `/models/${encodeURIComponent(model)}`,
  completion: ({ model, system, turns, json, effort, maxTokens }) => ({ path: `/models/${encodeURIComponent(model)}:generateContent`, body: {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: turns.map((turn) => ({ role: turn.role === 'assistant' ? 'model' : 'user', parts: [{ text: turn.content }] })),
    generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}),
      ...(thinkingLevel(effort) ? { thinkingConfig: { thinkingLevel: thinkingLevel(effort) } } : {}) },
  } }),
  readCompletion(body) {
    const candidate = Array.isArray(body.candidates) ? body.candidates[0] : undefined
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
    // Thought summaries are marked `thought`; only the answer is kept.
    const text = parts.filter((part) => typeof part?.text === 'string' && !part.thought).map((part) => part.text).join('')
    const reason = candidate?.finishReason
    return { text, truncated: reason === 'MAX_TOKENS',
      refused: !text && (Boolean(body.promptFeedback?.blockReason) || ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(reason)) }
  },
})
