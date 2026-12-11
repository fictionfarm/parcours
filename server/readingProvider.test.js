import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReadingConnection, getReadingCredential, readingProviderStatus, READING_MODEL } from './readingProvider.mjs'

const security = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (original) => {
  const { promisify } = await import('node:util')
  const actual = await original()
  const execFile = Object.assign(vi.fn(), { [promisify.custom]: security })
  return { ...actual, execFile, default: { ...actual.default, execFile } }
})
vi.mock('node:timers/promises', async (original) => {
  const actual = await original()
  const setTimeout = () => Promise.resolve()
  return { ...actual, setTimeout, default: { ...actual.default, setTimeout } }
})
const platform = Object.getOwnPropertyDescriptor(process, 'platform')
// Synthetic credentials only; real keychain and network calls are never made.
const dsh = 'test-only-dsh-credential'
const legacy = 'test-only-legacy-credential'
const environment = 'test-only-environment-credential'
beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  security.mockReset().mockRejectedValue(new Error('not found'))
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request')))
})
afterEach(() => { Object.defineProperty(process, 'platform', platform); vi.unstubAllEnvs(); vi.unstubAllGlobals() })
const serviceNames = () => security.mock.calls.map(([, args]) => args[2])

// The legacy DeepSeek lookup (profileKeychain.mjs) fixes the platform when the module loads, before the
// darwin stand-in above: on other systems it never reaches the Keychain, so these cases only run on macOS.
const itOnMac = it.skipIf(process.platform !== 'darwin')
describe('read-only reading credential lookup', () => {
  itOnMac('uses the key pasted for this profile before the DSH item and the environment', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', environment)
    security.mockResolvedValueOnce({ stdout: `${legacy}\n` })
    const found = await getReadingCredential()
    expect(found?.source).toBe('profile-keychain')
    expect(found?.key === legacy).toBe(true)
    expect(security.mock.calls[0][1].slice(0, 4)).toEqual(['find-generic-password', '-s', 'Parcours DeepSeek API', '-a'])
    expect(security.mock.calls[0][1][4]).toMatch(/^local-user [a-f0-9]{10}$/u)
    expect(security).toHaveBeenCalledOnce()
  })
  it('prefers the DSH item even when an environment key exists, without modifying keychain', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', environment)
    security.mockImplementation(async (_command, args) => args[2] === 'Parcours DSH DeepSeek API' ? { stdout: ` ${dsh}\n` } : Promise.reject(new Error('not found')))
    const found = await getReadingCredential()
    expect(found?.source).toBe('dsh-keychain')
    expect(found?.key === dsh).toBe(true)
    const [command, args] = security.mock.calls.at(-1)
    expect(command).toBe('/usr/bin/security')
    expect(args.slice(0, 6)).toEqual(['find-generic-password', '-s', 'Parcours DSH DeepSeek API', '-a', 'local-user', '-w'])
    // Only the real login keychain may be named, so the isolated trial reads the same item.
    expect(args.slice(6).every((path) => path.endsWith('/Library/Keychains/login.keychain-db'))).toBe(true)
  })
  it('falls back to the existing environment preference after a missing DSH item', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', environment)
    const found = await getReadingCredential()
    expect(found?.source).toBe('environment')
    expect(found?.key === environment).toBe(true)
    expect(serviceNames().at(-1)).toBe('Parcours DSH DeepSeek API')
  })
  itOnMac('tries the legacy item after DSH when the environment is empty: this profile\'s item, then the shared one', async () => {
    security.mockRejectedValueOnce(new Error('not found')).mockRejectedValueOnce(new Error('not found')).mockRejectedValueOnce(new Error('not found')).mockResolvedValueOnce({ stdout: legacy })
    const found = await getReadingCredential()
    expect(found?.source).toBe('keychain')
    expect(found?.key === legacy).toBe(true)
    expect(serviceNames()).toEqual(['Parcours DeepSeek API', 'Parcours DSH DeepSeek API', 'Parcours DeepSeek API', 'Parcours DeepSeek API'])
    expect(security.mock.calls.every(([command, args]) => command === '/usr/bin/security' && args[0] === 'find-generic-password')).toBe(true)
    // Each lookup (the DSH item, then the DeepSeek items) stops after 15 s if the Keychain hangs or prompts.
    expect(security.mock.calls.map(([, , options]) => options?.timeout)).toEqual([15_000, 15_000, 15_000, 15_000])
    // Per profile (profileKeychain.mjs): « local-user <hash of this profile's folder> », then the shared « local-user ».
    expect(security.mock.calls.map(([, args]) => args[4])).toEqual([expect.stringMatching(/^local-user [a-f0-9]{10}$/u), 'local-user', expect.stringMatching(/^local-user [a-f0-9]{10}$/u), 'local-user'])
  })
  itOnMac('treats an empty DSH item as missing and reports only existence, without a provider request', async () => {
    security.mockRejectedValueOnce(new Error('not found')).mockResolvedValueOnce({ stdout: '\n' }).mockResolvedValueOnce({ stdout: legacy })
    expect(await readingProviderStatus()).toEqual({ configured: true, model: READING_MODEL, message: '已找到密钥；还没有成功调用过，联网和额度尚未验证。' })
    expect(await readingProviderStatus()).toEqual({ configured: false, model: READING_MODEL, message: '没有找到 DeepSeek 密钥，暂时不能翻译或讲解。' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('reports a missing key without making a request', async () => {
    await expect(createReadingConnection()).rejects.toThrow('没有找到 DeepSeek 密钥')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('DeepSeek flash JSON transport', () => {
  const body = { model: READING_MODEL, messages: [{ role: 'system', content: '原有提示词' }, { role: 'user', content: 'Il vient.' }] }
  const schema = { type: 'object', properties: { meaningZh: { type: 'string' } } }
  beforeEach(() => security.mockResolvedValue({ stdout: dsh }))
  it('uses the existing completion transport, fixed flash model and JSON output without model discovery', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"meaningZh":"他来了。"}' } }] })))
    const connection = await createReadingConnection()
    expect(fetch).not.toHaveBeenCalled()
    await connection.complete(body, undefined, schema)
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://api.deepseek.com/chat/completions')
    expect(init.headers.Authorization === `Bearer ${dsh}`).toBe(true)
    const request = JSON.parse(init.body)
    expect(request).toMatchObject({ model: 'deepseek-flash', response_format: { type: 'json_object' }, thinking: { type: 'disabled' }, max_tokens: 4000, stream: false })
    expect(request.messages.slice(0, 2)).toEqual(body.messages)
    expect(request.messages[2].content).toContain(JSON.stringify(schema))
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('enables reasoning for explanations without changing the default translation connection', async () => {
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [] }))))
    const explanation = await createReadingConnection(undefined, { thinking: 'enabled' })
    await explanation.complete(body, undefined, schema)
    const translation = await createReadingConnection()
    await translation.complete(body, undefined, schema)
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init.body).thinking)).toEqual([{ type: 'enabled' }, { type: 'disabled' }])
  })
  it('allows writing to raise its output limit without changing explanation or translation defaults', async () => {
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ choices: [] }))))
    for (const options of [{ thinking: 'enabled', maxTokens: 12000 }, { thinking: 'enabled' }, undefined]) {
      const connection = await createReadingConnection(undefined, options)
      await connection.complete(body, undefined, schema)
    }
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => {
      const request = JSON.parse(init.body)
      return [request.max_tokens, request.thinking.type]
    })).toEqual([[12000, 'enabled'], [4000, 'enabled'], [4000, 'disabled']])
  })
  it.each([[401, '密钥无效'], [403, '密钥无效'], [402, '额度已经用完'], [429, '请求过于频繁'], [503, '暂时无法完成请求']])('maps HTTP %i to safe Chinese without returning raw errors', async (status, phrase) => {
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(new Response(`diagnostic ${dsh}`, { status })))
    const connection = await createReadingConnection()
    const error = await connection.complete(body, undefined, schema).catch((reason) => reason)
    expect(error.message).toContain(phrase)
    expect(String(error).includes(dsh)).toBe(false)
    expect(error.cause).toBeUndefined()
  })
  it('reports network failure safely and never changes model or provider', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError(`network ${dsh}`))
    const connection = await createReadingConnection()
    await expect(connection.complete(body, undefined, schema)).rejects.toThrow('无法连接 DeepSeek，请检查网络后重试。')
    expect(vi.mocked(fetch).mock.calls.every(([url, init]) => url === 'https://api.deepseek.com/chat/completions' && JSON.parse(init.body).model === 'deepseek-flash')).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('rejects other models and malformed responses without exposing their contents', async () => {
    const connection = await createReadingConnection()
    await expect(connection.complete({ ...body, model: 'gpt-6-astra' }, undefined, schema)).rejects.toThrow('只使用 DeepSeek flash')
    expect(fetch).not.toHaveBeenCalled()
    vi.mocked(fetch).mockResolvedValue(new Response(dsh))
    await expect(connection.complete(body, undefined, schema)).rejects.toThrow('不是有效 JSON')
  })
})
