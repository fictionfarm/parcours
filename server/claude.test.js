import Anthropic from '@anthropic-ai/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkClaudeConnection, CLAUDE_MODEL, CLAUDE_NO_KEY, claudeEffort, claudeMessages, claudeRoute, createClaudeConnection,
  createClaudeKeychain, friendlyClaudeError, readClaudeKey } from './claude.mjs'
import { profileKeyAccount, profileLabel } from './profileKeychain.mjs'

// A made-up value in the shape of a key; no real key is read, written or printed anywhere in these tests.
const KEY = 'sk-ant-test-000000000000000000000000'
afterEach(() => { vi.unstubAllGlobals() })
const noNetwork = () => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no network in tests') }))
const reply = (overrides = {}) => ({ model: CLAUDE_MODEL, stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"questions":' }, { type: 'text', text: '[]}' }], ...overrides })
/** An injected stand-in for the SDK client: `messages.stream(params, options).finalMessage()` and `models.retrieve`. */
function fakeClient(finalMessage = async () => reply()) {
  return {
    messages: { stream: vi.fn((params, options) => ({ finalMessage: () => finalMessage(params, options) })) },
    models: { retrieve: vi.fn(async (id) => ({ id, type: 'model' })) },
  }
}
const deps = (client, key = KEY) => ({ readKey: vi.fn(async () => key), createClient: vi.fn(() => client) })
const headers = () => new Headers({ 'request-id': 'req_test' })
// Each SDK error carries the key in its own text, to show that none of it reaches the learner.
const apiError = (Type, status, type, extra = {}) => new Type(status, { type: 'error', error: { type, message: `bad request with ${KEY}`, ...extra } }, undefined, headers())

describe('Claude connection', () => {
  it('turns system messages into `system`, keeps the turns, and asks for structured JSON with adaptive thinking', async () => {
    noNetwork()
    const client = fakeClient()
    const injected = deps(client)
    const connection = await createClaudeConnection({ effort: 'high' }, injected)
    expect(connection).toMatchObject({ model: CLAUDE_MODEL, reviewModel: CLAUDE_MODEL })
    expect(injected.createClient).toHaveBeenCalledWith(KEY)
    const schema = { type: 'object', required: ['questions'], properties: { questions: { type: 'array', maxItems: 18, items: { type: 'integer', minimum: 0, maximum: 2 } } } }
    const signal = new AbortController().signal
    const result = await connection.complete({ model: CLAUDE_MODEL, temperature: 0.2, response_format: { type: 'json_object' }, max_tokens: 20_000, messages: [
      { role: 'system', content: 'Consigne A.' }, { role: 'user', content: 'Texte.' }, { role: 'assistant', content: 'Brouillon.' },
      { role: 'system', content: 'Consigne B.' }, { role: 'user', content: 'Corrige.' },
    ] }, signal, schema)
    expect(result).toEqual({ model: CLAUDE_MODEL, choices: [{ message: { content: '{"questions":[]}' }, finish_reason: 'stop' }] })
    const [params, options] = client.messages.stream.mock.calls[0]
    expect(params).toEqual({ model: CLAUDE_MODEL, max_tokens: 20_000, thinking: { type: 'adaptive' }, system: 'Consigne A.\n\nConsigne B.',
      messages: [{ role: 'user', content: 'Texte.' }, { role: 'assistant', content: 'Brouillon.' }, { role: 'user', content: 'Corrige.' }],
      output_config: { effort: 'high', format: { type: 'json_schema', schema: expect.objectContaining({ type: 'object', additionalProperties: false }) } } })
    // Constraints the API does not take move into descriptions (the SDK's transform); callers still validate.
    expect(params.output_config.format.schema.properties.questions).not.toHaveProperty('maxItems')
    expect(params).not.toHaveProperty('temperature'); expect(params).not.toHaveProperty('response_format'); expect(params).not.toHaveProperty('budget_tokens')
    expect(options.signal).toBe(signal)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it('without a schema sends no format; max_tokens gets a floor for thinking and a default', async () => {
    const client = fakeClient()
    const connection = await createClaudeConnection({}, deps(client))
    await connection.complete({ model: CLAUDE_MODEL, max_tokens: 1200, messages: [{ role: 'user', content: 'Bonjour.' }] })
    await connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'Bonjour.' }] })
    const [[first], [second]] = client.messages.stream.mock.calls
    expect(first).toEqual({ model: CLAUDE_MODEL, max_tokens: 8000, thinking: { type: 'adaptive' }, messages: [{ role: 'user', content: 'Bonjour.' }] })
    expect(second.max_tokens).toBe(16_000)
  })
  it('maps the settings effort, with ultra as max and nothing chosen left to the model', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', undefined, ''].map(claudeEffort)).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'max', undefined, undefined])
    expect(claudeMessages([{ role: 'user', content: 'a' }])).toEqual({ system: '', turns: [{ role: 'user', content: 'a' }] })
  })
  it('stop_reason max_tokens becomes finish_reason length; a refusal is an error', async () => {
    const connection = await createClaudeConnection({}, deps(fakeClient(async () => reply({ stop_reason: 'max_tokens' }))))
    expect((await connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'x' }] })).choices[0].finish_reason).toBe('length')
    const refused = await createClaudeConnection({}, deps(fakeClient(async () => reply({ stop_reason: 'refusal', content: [] }))))
    await expect(refused.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('Claude 拒绝了这次请求')
  })
  it('refuses other models and empty requests before sending', async () => {
    const client = fakeClient()
    const connection = await createClaudeConnection({}, deps(client))
    await expect(connection.complete({ model: 'deepseek-flash', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow(`只使用 ${CLAUDE_MODEL}`)
    await expect(connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'system', content: 'x' }] })).rejects.toThrow('没有正文')
    expect(client.messages.stream).not.toHaveBeenCalled()
  })
  it('cancelling rejects with the caller’s reason, not a Claude error', async () => {
    const connection = await createClaudeConnection({}, deps(fakeClient((_params, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Anthropic.APIUserAbortError()))
    }))))
    const controller = new AbortController()
    const reason = new DOMException('已取消。', 'AbortError')
    const pending = connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'x' }] }, controller.signal)
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    const aborted = new AbortController(); aborted.abort(reason)
    await expect(createClaudeConnection({ signal: aborted.signal }, deps(fakeClient()))).rejects.toBe(reason)
  })
  it('without a key: a clear Chinese error, no client and no request', async () => {
    noNetwork()
    const injected = deps(fakeClient(), null)
    await expect(createClaudeConnection({}, injected)).rejects.toMatchObject({ message: CLAUDE_NO_KEY, statusCode: 503, service: 'claude' })
    expect(CLAUDE_NO_KEY).toContain('还没有 Claude 密钥')
    expect(injected.createClient).not.toHaveBeenCalled(); expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it.each([
    [apiError(Anthropic.AuthenticationError, 401, 'authentication_error'), 'Claude 密钥无效'],
    [apiError(Anthropic.RateLimitError, 429, 'rate_limit_error'), 'Claude 请求过于频繁'],
    [apiError(Anthropic.RateLimitError, 429, 'rate_limit_error', { details: { error_code: 'enforced_spend_limit_reached' } }), 'Claude 账户额度不足'],
    [apiError(Anthropic.APIError, 402, 'billing_error'), 'Claude 账户额度不足'],
    [new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, undefined, headers()), 'Claude 账户额度不足'],
    [apiError(Anthropic.PermissionDeniedError, 403, 'permission_error'), 'Claude 密钥没有使用权限'],
    [apiError(Anthropic.NotFoundError, 404, 'not_found_error'), `不能使用 ${CLAUDE_MODEL}`],
    [apiError(Anthropic.InternalServerError, 529, 'overloaded_error'), 'Claude 服务暂时繁忙'],
    [apiError(Anthropic.BadRequestError, 400, 'invalid_request_error'), 'Claude 没有接受这次请求'],
    [new Anthropic.APIConnectionError({ message: `fetch failed ${KEY}` }), '无法连接 Claude'],
    [new Anthropic.APIConnectionTimeoutError(), '连接 Claude 超时'],
    [new Error(`boom ${KEY}`), 'Claude 暂时无法完成请求'],
  ])('words SDK failures in Chinese without the key (%#)', async (error, expected) => {
    const connection = await createClaudeConnection({}, deps(fakeClient(async () => { throw error })))
    const failure = await connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'x' }] }).catch((caught) => caught)
    expect(failure.message).toContain(expected)
    expect(failure.message).not.toContain(KEY); expect(failure.message).not.toContain('sk-ant')
    expect(friendlyClaudeError(error)).toBe(failure.message)
  })
})

describe('Claude key in the login Keychain (fake `security`)', () => {
  const runner = (result = { code: 0, stdout: '' }) => vi.fn(async () => result)
  // A made-up profile folder: the account name comes from it, never from the real HOME.
  const APP_SUPPORT = '/Users/test/Library/Application Support/Parcours'
  const OWN = profileKeyAccount(APP_SUPPORT)
  const keychainWith = (run, options = {}) => createClaudeKeychain({ run, platform: 'darwin', loginKeychain: '/Users/test/Library/Keychains/login.keychain-db', exists: () => true, appSupport: APP_SUPPORT, ...options })
  it('saves through stdin so the key is not in argv, naming the login keychain', async () => {
    const run = runner()
    await keychainWith(run).save(`  ${KEY}\n`)
    const [args, stdin] = run.mock.calls[0]
    expect(args).toEqual(['-i'])
    expect(JSON.stringify(args)).not.toContain(KEY)
    expect(OWN).toMatch(/^local-user [a-f0-9]{10}$/u)
    expect(stdin).toBe(`add-generic-password -U -s "Parcours Claude API" -a "${OWN}" -w "${KEY}" "/Users/test/Library/Keychains/login.keychain-db"\n`)
  })
  it('rejects something that is not a key, or a failed write, without echoing it', async () => {
    const run = runner()
    for (const bad of ['', 'short', `${KEY}" -A`, 'sk-ant-has space 0000000000000']) {
      const failure = await keychainWith(run).save(bad).catch((error) => error)
      expect(failure).toMatchObject({ statusCode: 400 }); expect(failure.message).not.toContain(bad || '\u0000')
    }
    expect(run).not.toHaveBeenCalled()
    const failure = await keychainWith(runner({ code: 1, stdout: '' })).save(KEY).catch((error) => error)
    expect(failure).toMatchObject({ statusCode: 500 }); expect(failure.message).not.toContain(KEY)
    await expect(keychainWith(run, { platform: 'linux' }).save(KEY)).rejects.toThrow('macOS 钥匙串')
  })
  it('reads this profile\'s item with -w, checks presence without -w, and removes only this profile\'s item', async () => {
    const run = runner({ code: 0, stdout: `${KEY}\n` })
    const keychain = keychainWith(run, { exists: () => false })
    expect(await keychain.read()).toBe(KEY)
    expect(run).toHaveBeenLastCalledWith(['find-generic-password', '-s', 'Parcours Claude API', '-a', OWN, '-w'])
    expect(await keychain.present()).toBe(true)
    expect(run).toHaveBeenCalledWith(['find-generic-password', '-s', 'Parcours Claude API', '-a', OWN])
    expect(run.mock.calls.filter(([args]) => args.includes('-w'))).toHaveLength(1)
    await keychain.remove()
    expect(run).toHaveBeenLastCalledWith(['delete-generic-password', '-s', 'Parcours Claude API', '-a', OWN])
    expect(run.mock.calls.some(([args]) => args[0] === 'delete-generic-password' && args.includes('local-user'))).toBe(false)
    const missing = keychainWith(runner({ code: 44, stdout: '' }))
    expect(await missing.read()).toBeNull(); expect(await missing.present()).toBe(false)
  })
  it('two profiles keep their own keys; the key saved before (shared) is read where a profile has none, never removed', async () => {
    // One in-memory Keychain for both profiles, keyed by account; the shared item was saved by an older build.
    const items = new Map([['local-user', 'sk-ant-shared-0000000000000000000000']])
    const run = vi.fn(async (args, stdin) => {
      if (args[0] === '-i') { const [, account, key] = /-a "([^"]+)" -w "([^"]+)"/u.exec(stdin); items.set(account, key); return { code: 0, stdout: '' } }
      const account = args[args.indexOf('-a') + 1]
      if (args[0] === 'delete-generic-password') return { code: items.delete(account) ? 0 : 44, stdout: '' }
      if (!items.has(account)) return { code: 44, stdout: '' }
      return { code: 0, stdout: args.includes('-w') ? `${items.get(account)}\n` : 'attributes' }
    })
    const installed = keychainWith(run, { appSupport: '/Users/test/Library/Application Support/Parcours' })
    const trial = keychainWith(run, { appSupport: '/Users/test/Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours' })
    expect(installed.account).not.toBe(trial.account)
    // Nothing of their own yet: both read the shared key.
    expect(await trial.read()).toBe('sk-ant-shared-0000000000000000000000')
    expect(await trial.presence()).toEqual({ profile: false, shared: true })
    await trial.save(KEY)
    expect(await trial.read()).toBe(KEY)
    expect(await installed.read()).toBe('sk-ant-shared-0000000000000000000000')
    await trial.remove()
    expect(items.get('local-user')).toBe('sk-ant-shared-0000000000000000000000')
    expect(await trial.read()).toBe('sk-ant-shared-0000000000000000000000')
    await installed.save('sk-ant-installed-000000000000000000000')
    await trial.remove()
    expect(await installed.read()).toBe('sk-ant-installed-000000000000000000000')
    expect([...items.keys()].sort()).toEqual(['local-user', installed.account].sort())
  })
  it('names the profile in words, never as a path', () => {
    expect(profileLabel('/Users/a', '/Users/a')).toBe('正式档案')
    expect(profileLabel('/Users/a/Library/Application Support/Parcours-Trial/home', '/Users/a')).toBe('隔离档案「Parcours-Trial」')
  })
  it('the default Keychain is never touched under the test runner', async () => {
    expect(await readClaudeKey()).toBeNull()
  })
})

describe('Claude routes', () => {
  /** An in-memory Keychain: the stored value stays here and is checked against every response. */
  function memoryKeychain() {
    let stored = null
    const run = vi.fn(async (args, stdin) => {
      if (args[0] === '-i') { stored = /-w "([^"]+)"/u.exec(stdin)[1]; return { code: 0, stdout: '' } }
      if (args[0] === 'delete-generic-password') { const had = stored; stored = null; return { code: had ? 0 : 44, stdout: '' } }
      if (!stored) return { code: 44, stdout: '' }
      return { code: 0, stdout: args.includes('-w') ? `${stored}\n` : 'attributes' }
    })
    return { run, keychain: createClaudeKeychain({ run, platform: 'darwin', exists: () => false, appSupport: '/Users/test/Library/Application Support/Parcours', label: '正式档案' }), stored: () => stored }
  }
  it('saves, reports presence without the key, checks on request, and removes', async () => {
    noNetwork()
    const memory = memoryKeychain()
    const client = fakeClient()
    const route = (pathname, method, body = {}) => claudeRoute({ pathname, method, contentType: 'application/json', body: async () => body }, { keychain: memory.keychain, createClient: vi.fn(() => client) })
    expect(await route('/api/ai/claude/check', 'POST')).toEqual({ status: 200, payload: { ok: false, model: CLAUDE_MODEL, message: CLAUDE_NO_KEY } })
    const saved = await route('/api/ai/claude/key', 'POST', { key: KEY })
    expect(saved).toEqual({ status: 200, payload: expect.objectContaining({ configured: true, message: expect.stringContaining('已找到密钥') }) })
    expect(memory.stored()).toBe(KEY)
    expect(JSON.stringify(saved)).not.toContain(KEY)
    expect(client.models.retrieve).not.toHaveBeenCalled() // saving sends nothing to Claude
    const checked = await route('/api/ai/claude/check', 'POST')
    expect(checked.payload).toMatchObject({ ok: true, message: expect.stringContaining('连接正常') })
    expect(client.models.retrieve).toHaveBeenCalledOnce(); expect(client.models.retrieve.mock.calls[0][0]).toBe(CLAUDE_MODEL)
    expect(JSON.stringify(checked)).not.toContain(KEY)
    const removed = await route('/api/ai/claude/key', 'DELETE')
    expect(removed).toEqual({ status: 200, payload: expect.objectContaining({ configured: false, message: '还没有 Claude 密钥' }) })
    expect(memory.stored()).toBeNull()
    expect(await route('/api/ai/claude/other', 'POST')).toBeUndefined()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it.each([undefined, '', 'text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonp'])(
    'refuses a non-JSON request (%s) with 415 before reading the body or the Keychain', async (contentType) => {
      const memory = memoryKeychain()
      const body = vi.fn(async () => ({ key: KEY }))
      const createClient = vi.fn()
      for (const [pathname, method] of [['/api/ai/claude/key', 'POST'], ['/api/ai/claude/key', 'DELETE'], ['/api/ai/claude/check', 'POST']]) {
        const answer = await claudeRoute({ pathname, method, contentType, body }, { keychain: memory.keychain, createClient })
        expect(answer).toEqual({ status: 415, payload: { error: expect.stringContaining('只接受 JSON 请求') } })
      }
      expect(body).not.toHaveBeenCalled(); expect(memory.run).not.toHaveBeenCalled(); expect(createClient).not.toHaveBeenCalled()
      expect(memory.stored()).toBeNull()
    })
  it('accepts application/json with parameters or in another case', async () => {
    const memory = memoryKeychain()
    for (const contentType of ['application/json', 'Application/JSON', 'application/json; charset=utf-8']) {
      expect((await claudeRoute({ pathname: '/api/ai/claude/key', method: 'POST', contentType, body: async () => ({ key: KEY }) }, { keychain: memory.keychain })).status).toBe(200)
    }
  })
  it('answers a bad key with 400 and no echo; a failed check is a Chinese message', async () => {
    const memory = memoryKeychain()
    const bad = await claudeRoute({ pathname: '/api/ai/claude/key', method: 'POST', contentType: 'application/json; charset=utf-8', body: async () => ({ key: 'nope' }) }, { keychain: memory.keychain })
    expect(bad).toEqual({ status: 400, payload: { error: expect.stringContaining('不像 Claude API 密钥') } })
    expect(JSON.stringify(bad)).not.toContain('nope')
    const client = fakeClient()
    client.models.retrieve.mockRejectedValue(apiError(Anthropic.AuthenticationError, 401, 'authentication_error'))
    const result = await checkClaudeConnection({}, { readKey: async () => KEY, createClient: () => client })
    expect(result).toEqual({ ok: false, model: CLAUDE_MODEL, message: expect.stringContaining('Claude 密钥无效') })
    expect(JSON.stringify(result)).not.toContain(KEY)
  })
})
