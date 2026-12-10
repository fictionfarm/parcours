import { expect, test, vi } from 'vitest'
import { deepSeekKeyRoute, deepSeekKeyStatus } from './deepseekKey.mjs'

// Not a credential: a made-up value of the shape the route accepts.
const KEY = ['parcours', 'test', 'value', 'y'.repeat(12)].join('-')
const json = 'application/json'
const world = (source, own = false) => {
  const state = { source, own }
  return { state, deps: {
    getCredential: async () => state.source ? { key: 'k', source: state.source } : null,
    presence: async () => ({ profile: state.own, shared: false }),
    save: vi.fn(async () => { state.own = true; state.source ??= 'keychain' }),
    remove: vi.fn(async () => { state.own = false; if (state.source === 'keychain') state.source = undefined }),
    listModels: vi.fn(async () => ['deepseek-flash', 'deepseek-v4-pro']),
  } }
}

test('saving and removing answer the status, never the key', async () => {
  const { deps } = world()
  const saved = await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/key', method: 'POST', contentType: json, body: async () => ({ key: ` ${KEY} ` }) }, deps)
  expect(deps.save).toHaveBeenCalledWith(KEY)
  expect(saved).toMatchObject({ status: 200, payload: { configured: true, scope: 'profile' } })
  expect(JSON.stringify(saved)).not.toContain(KEY)
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/key', method: 'DELETE', contentType: json }, deps)).toMatchObject({ status: 200, payload: { configured: false } })
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/key', method: 'POST', contentType: json, body: async () => ({ key: 'short' }) }, deps)).toMatchObject({ status: 400 })
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/key', method: 'POST', contentType: 'text/plain', body: async () => ({ key: KEY }) }, deps)).toMatchObject({ status: 415 })
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/other', method: 'POST', contentType: json }, deps)).toBeUndefined()
})

test('a key that outranks a pasted one is named, and pasting is refused instead of silently unused', async () => {
  const { deps } = world('dsh-keychain')
  expect(deepSeekKeyStatus({ profile: false, shared: false }, 'dsh-keychain', '正式档案')).toEqual({ configured: true, scope: 'shared', fixed: '钥匙串项「Parcours DSH DeepSeek API」', profile: '正式档案' })
  const refused = await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/key', method: 'POST', contentType: json, body: async () => ({ key: KEY }) }, deps)
  expect(refused.status).toBe(409)
  expect(refused.payload.error).toContain('Parcours DSH DeepSeek API')
  expect(deps.save).not.toHaveBeenCalled()
})

test('检查连接 lists the models once; without a key nothing is sent', async () => {
  const { deps } = world('keychain', true)
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/check', method: 'POST', contentType: json }, deps)).toMatchObject({ status: 200, payload: { ok: true } })
  expect(deps.listModels).toHaveBeenCalledTimes(1)
  const none = world()
  expect(await deepSeekKeyRoute({ pathname: '/api/ai/deepseek/check', method: 'POST', contentType: json }, none.deps)).toMatchObject({ payload: { ok: false, message: '还没有 DeepSeek 密钥。' } })
  expect(none.deps.listModels).not.toHaveBeenCalled()
})
