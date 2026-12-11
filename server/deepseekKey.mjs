// DeepSeek's key, pasted in 设置 › AI 服务 or the guide: /api/ai/deepseek/key (POST saves, DELETE removes this
// profile's item) and /api/ai/deepseek/check (POST: one free request, the account's model list).
// The same shape as claudeRoute; no response carries the key.
import { deepSeekKeyPresence, deepSeekProfileLabel, deleteDeepSeekKey, listDeepSeekModels, saveDeepSeekKey } from './deepseek.mjs'
import { friendlyReadingError, getReadingCredential } from './readingProvider.mjs'

const KEY_PATTERN = /^[A-Za-z0-9_.-]{20,512}$/u

const FIXED = { 'dsh-keychain': '钥匙串项「Parcours DSH DeepSeek API」', environment: '环境变量 DEEPSEEK_API_KEY' }

/**
 * What 设置 shows next to DeepSeek's key; presence only. `source`: where the key in use comes from
 * (getReadingCredential). A key pasted here for this profile comes before every other source (12-11), so the row
 * always offers the field; while the DSH item or the environment variable is the one in use, `fixed` names it.
 */
export function deepSeekKeyStatus(found, source, profile = deepSeekProfileLabel) {
  if (FIXED[source]) return { configured: true, scope: 'shared', fixed: FIXED[source], profile }
  const scope = found?.profile ? 'profile' : source ? 'shared' : undefined
  return { configured: Boolean(source || found?.profile), ...(scope ? { scope } : {}), profile }
}

export async function deepSeekKeyRoute({ pathname, method, body, contentType }, deps = {}) {
  const known = pathname === '/api/ai/deepseek/key' && (method === 'POST' || method === 'DELETE') || pathname === '/api/ai/deepseek/check' && method === 'POST'
  if (!known) return undefined
  if (!/^application\/json(?:\s*;|\s*$)/iu.test(String(contentType ?? ''))) return { status: 415, payload: { error: '请求格式不对：这里只接受 JSON 请求，本次没有处理。' } }
  const credential = deps.getCredential ?? getReadingCredential
  const source = async () => (await credential().catch(() => null))?.source
  const state = async () => deepSeekKeyStatus(await (deps.presence ?? deepSeekKeyPresence)(), await source())
  if (pathname === '/api/ai/deepseek/check') {
    const found = await credential().catch(() => null)
    if (!found) return { status: 200, payload: { ok: false, message: '还没有 DeepSeek 密钥。' } }
    try {
      const models = await (deps.listModels ?? listDeepSeekModels)(found, deps.signal)
      return { status: 200, payload: { ok: true, message: `连接正常 · 密钥可用，账户里有 ${models.length} 个模型；额度要到第一次调用时才能确认。` } }
    } catch (error) {
      return { status: 200, payload: { ok: false, message: friendlyReadingError(error) } }
    }
  }
  if (method === 'POST') {
    const key = typeof (await body())?.key === 'string' ? (await body()).key.trim() : ''
    if (!KEY_PATTERN.test(key)) return { status: 400, payload: { error: '这不像 DeepSeek API 密钥，请从 DeepSeek 开放平台重新复制。' } }
    try { await (deps.save ?? saveDeepSeekKey)(key) } catch { return { status: 500, payload: { error: '没有把 DeepSeek 密钥保存到钥匙串，请重试。' } } }
    return { status: 200, payload: await state() }
  }
  await (deps.remove ?? deleteDeepSeekKey)()
  const current = await state()
  if (current.scope === 'profile') return { status: 500, payload: { error: '钥匙串里的 DeepSeek 密钥没有移除，请重试。' } }
  return { status: 200, payload: current }
}
