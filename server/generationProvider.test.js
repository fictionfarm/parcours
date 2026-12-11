import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCodexConnection } from './codex.mjs'
import { checkingConnection, CLAUDE_MODEL, CLAUDE_NO_KEY, createGenerationConnection, DEEPSEEK_TWO_MODELS, friendlyGenerationError, generationServicesStatus,
  GenerationProviderError, pickDeepSeekDraftModel, requireDistinctModels, validateGenerationService } from './generationProvider.mjs'

vi.mock('./codex.mjs', async (original) => ({ ...await original(), createCodexConnection: vi.fn() }))
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals() })
// No network: the global fetch fails loudly if any path reaches it.
const noNetwork = () => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('no network in tests') }))
const credential = { key: 'test-only-not-a-key', source: 'test' }
const deepseek = (models, fetch = vi.fn()) => ({ getCredential: vi.fn(async () => credential), listModels: vi.fn(async () => models), fetch })
const reply = (value) => ({ json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }) })

describe('generation connection factory', () => {
  it('codex: the same Codex connection as before, with the fixed model', async () => {
    noNetwork()
    const connection = { complete: vi.fn() }
    vi.mocked(createCodexConnection).mockResolvedValue(connection)
    const signal = new AbortController().signal
    expect(await createGenerationConnection({ service: 'codex', effort: 'high', signal, codexOptions: { answerTimeoutMs: 900_000 } }))
      .toEqual({ connection, model: 'gpt-6-astra', checkModel: 'deepseek-flash', source: 'codex' })
    expect(createCodexConnection).toHaveBeenCalledWith('high', signal, { answerTimeoutMs: 900_000 })
    await createGenerationConnection({ service: 'codex', effort: 'low' })
    expect(createCodexConnection).toHaveBeenLastCalledWith('low', undefined)
  })
  it('codex failure is reported as Codex, never retried on DeepSeek', async () => {
    noNetwork()
    vi.mocked(createCodexConnection).mockRejectedValue(new Error('请先在 Codex 桌面端登录 ChatGPT。'))
    const deps = deepseek(['deepseek-flash', 'deepseek-v4-pro'])
    await expect(createGenerationConnection({ service: 'codex', effort: 'low' }, deps)).rejects.toThrow('请先在 Codex 桌面端登录 ChatGPT。')
    // It says Codex is unavailable and where to switch, without switching.
    const error = await createGenerationConnection({ service: 'codex', effort: 'low' }, deps).catch((e) => e)
    expect(error.message).toBe('Codex 现在不可用：请先在 Codex 桌面端登录 ChatGPT。Parcours 不会自动换服务；如果暂时用不了 Codex，请到「设置 › AI 服务」改用别的服务。')
    expect(error.statusCode).toBe(503); expect(error.service).toBe('codex')
    expect(deps.getCredential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
  })
  it('deepseek: drafts with V4 Pro (else reasoner), checks with flash, and sends schema-bound JSON requests', async () => {
    noNetwork()
    const fetch = vi.fn(async () => reply({ ok: true }))
    const deps = deepseek(['deepseek-flash', 'deepseek-reasoner', 'deepseek-v4-pro'], fetch)
    const generation = await createGenerationConnection({ service: 'deepseek', effort: 'ultra' }, deps)
    expect(generation).toMatchObject({ model: 'deepseek-v4-pro', checkModel: 'deepseek-flash', source: 'deepseek' })
    expect(generation.model).not.toBe(generation.checkModel)
    expect(createCodexConnection).not.toHaveBeenCalled()
    const schema = { type: 'object', required: ['questions'] }
    const result = await generation.connection.complete({ model: 'deepseek-v4-pro', messages: [{ role: 'user', content: 'Texte.' }] }, undefined, schema)
    expect(JSON.parse(result.choices[0].message.content)).toEqual({ ok: true })
    const [path, used, init] = fetch.mock.calls[0]
    expect(path).toBe('/chat/completions'); expect(used).toBe(credential)
    const body = JSON.parse(init.body)
    expect(body).toMatchObject({ model: 'deepseek-v4-pro', response_format: { type: 'json_object' }, stream: false })
    expect(body.messages.at(-1).content).toContain(JSON.stringify(schema))
    // A model outside the pair is refused before any request.
    await expect(generation.connection.complete({ model: 'deepseek-chat', messages: [] })).rejects.toThrow('本次已停止')
    expect(fetch).toHaveBeenCalledOnce()
    expect((await createGenerationConnection({ service: 'deepseek' }, deepseek(['deepseek-flash', 'deepseek-reasoner']))).model).toBe('deepseek-reasoner')
  })
  it('deepseek without a second model: a clear error and no request', async () => {
    noNetwork()
    const deps = deepseek(['deepseek-flash', 'deepseek-chat'])
    await expect(createGenerationConnection({ service: 'deepseek' }, deps)).rejects.toThrow(DEEPSEEK_TWO_MODELS)
    await expect(createGenerationConnection({ service: 'deepseek' }, deps)).rejects.toMatchObject({ statusCode: 503, service: 'deepseek' })
    expect(DEEPSEEK_TWO_MODELS).toContain('两个不同模型')
    expect(deps.fetch).not.toHaveBeenCalled()
    expect(pickDeepSeekDraftModel(['deepseek-v4-pro'], 'deepseek-v4-pro')).toBeUndefined()
    expect(() => requireDistinctModels('deepseek-flash', 'deepseek-flash')).toThrow('不同模型')
    expect(() => requireDistinctModels('deepseek-v4-pro', 'deepseek-flash')).not.toThrow()
  })
  it('deepseek without a key fails before listing models', async () => {
    const deps = { ...deepseek([]), getCredential: vi.fn(async () => null) }
    await expect(createGenerationConnection({ service: 'deepseek' }, deps)).rejects.toThrow('没有找到 DeepSeek 密钥')
    expect(deps.listModels).not.toHaveBeenCalled()
  })
  it('claude: drafts on claude-opus-5-5 with the chosen effort, and checks with the same model', async () => {
    noNetwork()
    const message = { model: CLAUDE_MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }] }
    const client = { messages: { stream: vi.fn(() => ({ finalMessage: async () => message })) } }
    const claude = { readKey: vi.fn(async () => 'sk-ant-test-000000000000000000000000'), createClient: vi.fn(() => client) }
    const deps = { ...deepseek(['deepseek-flash', 'deepseek-v4-pro']), claude }
    const generation = await createGenerationConnection({ service: 'claude', effort: 'ultra' }, deps)
    expect(generation).toMatchObject({ model: 'claude-opus-5-5', checkModel: 'claude-opus-5-5', source: 'claude' })
    const result = await generation.connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'system', content: 'Consigne.' }, { role: 'user', content: 'Texte.' }] }, undefined, { type: 'object', properties: { ok: { type: 'boolean' } } })
    expect(JSON.parse(result.choices[0].message.content)).toEqual({ ok: true })
    expect(client.messages.stream.mock.calls[0][0]).toMatchObject({ model: CLAUDE_MODEL, system: 'Consigne.', output_config: { effort: 'max' } })
    // Nothing reaches DeepSeek or Codex when Claude drafts.
    expect(deps.getCredential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled(); expect(createCodexConnection).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
    // Answer checks and blind guessing go to Claude too (用户 2026-12-10 定), not to DeepSeek.
    const check = await checkingConnection({ generationDeps: deps }, { service: 'claude' })
    expect(check.model).toBe(CLAUDE_MODEL)
    await check.connection.complete({ model: check.model, messages: [{ role: 'user', content: 'Texte.' }] })
    expect(client.messages.stream).toHaveBeenCalledTimes(2)
    expect(deps.getCredential).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled(); expect(globalThis.fetch).not.toHaveBeenCalled()
    // An injected checker (tests, sampling scripts) is used as it is.
    const injected = { complete: vi.fn() }
    expect(await checkingConnection({}, { service: 'claude' }, injected)).toEqual({ connection: injected, model: 'deepseek-flash' })
  })
  it('claude without a key says so and never switches to another service', async () => {
    noNetwork()
    const deps = { ...deepseek(['deepseek-flash', 'deepseek-v4-pro']), claude: { readKey: vi.fn(async () => null), createClient: vi.fn() } }
    const failure = await createGenerationConnection({ service: 'claude' }, deps).catch((error) => error)
    expect(failure).toMatchObject({ message: CLAUDE_NO_KEY, statusCode: 503, service: 'claude' })
    expect(friendlyGenerationError('claude', failure)).toBe(CLAUDE_NO_KEY)
    expect(deps.claude.createClient).not.toHaveBeenCalled(); expect(deps.getCredential).not.toHaveBeenCalled(); expect(createCodexConnection).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(CLAUDE_MODEL).toBe('claude-opus-5-5')
  })
  it('rejects an unknown service and words errors by service', async () => {
    expect(() => validateGenerationService('mistral')).toThrow('出题服务无效')
    await expect(createGenerationConnection({ service: 'mistral' })).rejects.toThrow('出题服务无效')
    expect(validateGenerationService()).toBe('deepseek')
    expect(friendlyGenerationError('deepseek', { statusCode: 402 })).toBe('DeepSeek 额度已经用完，请充值后重试。')
    expect(friendlyGenerationError('codex', new Error('You have hit your usage limit.'))).toContain('Codex 的使用额度已经用完')
  })
  it('status checks keychain presence only', async () => {
    noNetwork()
    const status = await generationServicesStatus({ getCredential: async () => credential, claudeKeyPresent: async () => false })
    expect(status.deepseek).toMatchObject({ configured: true, checkModel: 'deepseek-flash' })
    expect(status.claude).toMatchObject({ configured: false, model: 'claude-opus-5-5', message: '还没有 Claude 密钥' })
    expect((await generationServicesStatus({ getCredential: async () => null, claudeKeyPresent: async () => true })).claude)
      .toMatchObject({ configured: true, message: '已找到密钥 · 起草和核对都用 claude-opus-5-5' })
    expect(JSON.stringify(status)).not.toContain(credential.key)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})

describe('a DeepSeek reply that is not valid JSON', () => {
  const invalid = () => ({ json: async () => { throw new SyntaxError('Unexpected end of JSON input') } })
  it('is asked for once more, with the same request, and says so before the second try', async () => {
    noNetwork()
    const fetch = vi.fn().mockResolvedValueOnce(invalid()).mockResolvedValueOnce(reply({ ok: true }))
    const { connection } = await createGenerationConnection({ service: 'deepseek' }, deepseek(['deepseek-flash', 'deepseek-v4-pro'], fetch))
    const onRetry = vi.fn()
    const result = await connection.complete({ model: 'deepseek-v4-pro', messages: [{ role: 'user', content: 'x' }] }, undefined, { type: 'object' }, { onRetry })
    expect(result.choices[0].message.content).toBe('{"ok":true}')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][2].body).toBe(fetch.mock.calls[0][2].body)
    expect(onRetry).toHaveBeenCalledWith({ attempt: 2, reason: 'invalid-json' })
  })
  it('fails after the second invalid reply, and a reply without choices counts as invalid', async () => {
    noNetwork()
    const fetch = vi.fn().mockResolvedValueOnce(invalid()).mockResolvedValueOnce({ json: async () => ({ error: 'shape' }) })
    const { connection } = await createGenerationConnection({ service: 'deepseek' }, deepseek(['deepseek-flash', 'deepseek-v4-pro'], fetch))
    await expect(connection.complete({ model: 'deepseek-v4-pro', messages: [] })).rejects.toThrow('自动重试了一次仍不行')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('does not retry network, key or quota errors', async () => {
    noNetwork()
    const fetch = vi.fn().mockRejectedValue(Object.assign(new Error('Insufficient Balance'), { statusCode: 402 }))
    const { connection } = await createGenerationConnection({ service: 'deepseek' }, deepseek(['deepseek-flash', 'deepseek-v4-pro'], fetch))
    const onRetry = vi.fn()
    await expect(connection.complete({ model: 'deepseek-v4-pro', messages: [] }, undefined, undefined, { onRetry })).rejects.toMatchObject({ statusCode: 402 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(onRetry).not.toHaveBeenCalled()
  })
})

describe('a DeepSeek call that runs out of time', () => {
  const timedOut = (timeoutMs) => {
    const signal = AbortSignal.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
    return Object.defineProperty({ json: async () => { throw signal.reason } }, 'deepSeekTimeout', { value: { signal, timeoutMs } })
  }
  it('while the reply body is still coming: says how long it waited, is not called invalid JSON and is not sent again', async () => {
    noNetwork()
    const fetch = vi.fn().mockResolvedValueOnce(timedOut(600_000)).mockResolvedValueOnce(reply({ ok: true }))
    const { connection } = await createGenerationConnection({ service: 'deepseek', timeoutMs: 600_000 }, deepseek(['deepseek-flash', 'deepseek-v4-pro'], fetch))
    const onRetry = vi.fn()
    const failure = await connection.complete({ model: 'deepseek-v4-pro', messages: [] }, undefined, undefined, { onRetry }).catch((error) => error)
    expect(failure).toBeInstanceOf(GenerationProviderError)
    expect(failure).toMatchObject({ statusCode: 504, message: 'DeepSeek 等了 10 分钟还没返回完，本次已停止。可以重试，或换一份更短的内容。' })
    expect(failure.message).not.toContain('JSON')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][2].timeoutMs).toBe(600_000)
    expect(onRetry).not.toHaveBeenCalled()
  })
  it('before the headers: deepSeekFetch stops at the given budget with the same wording, and a cancel stays a cancel', async () => {
    const { deepSeekFetch } = await import('./deepseek.mjs')
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))))
    await expect(deepSeekFetch('/chat/completions', credential, { method: 'POST', body: '{}', timeoutMs: 30 }))
      .rejects.toMatchObject({ code: 'DEEPSEEK_TIMEOUT', statusCode: 504, message: 'DeepSeek 等了 0 秒还没返回完，本次已停止。可以重试，或换一份更短的内容。' })
    const controller = new AbortController()
    const cancelled = deepSeekFetch('/chat/completions', credential, { method: 'POST', body: '{}', signal: controller.signal, timeoutMs: 60_000 })
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })
  it('the default budget stays 90 seconds', async () => {
    const { DEEPSEEK_DEFAULT_TIMEOUT_MS, deepSeekTimeoutError } = await import('./deepseek.mjs')
    expect(DEEPSEEK_DEFAULT_TIMEOUT_MS).toBe(90_000)
    expect(deepSeekTimeoutError(90_000).message).toContain('DeepSeek 等了 90 秒还没返回完')
  })
})

describe('Claude output budget', () => {
  const claudeDeps = () => {
    const message = { model: CLAUDE_MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] }
    const client = { messages: { stream: vi.fn(() => ({ finalMessage: async () => message })) } }
    return { client, deps: { claude: { readKey: async () => 'sk-ant-test-000000000000000000000000', createClient: () => client } } }
  }
  it('passes a larger maxTokens on to Claude, and never goes below Claude\'s own default', async () => {
    noNetwork()
    for (const [maxTokens, sent] of [[32_000, 32_000], [8000, 16_000], [undefined, 16_000]]) {
      const { client, deps } = claudeDeps()
      const { connection } = await createGenerationConnection({ service: 'claude', maxTokens }, deps)
      await connection.complete({ model: CLAUDE_MODEL, messages: [{ role: 'user', content: 'x' }] })
      expect(client.messages.stream.mock.calls[0][0].max_tokens).toBe(sent)
    }
  })
})

describe('call sites outside question drafting', () => {
  it('speaking follow-up runs on the chosen DeepSeek drafting model and words failures as DeepSeek', async () => {
    noNetwork()
    const { speakingFollowUp } = await import('./speaking.mjs')
    const fetch = vi.fn(async () => reply({ question: 'Pourquoi pensez-vous cela ?', intentZh: '请她解释理由' }))
    const deps = deepseek(['deepseek-flash', 'deepseek-v4-pro'], fetch)
    const result = await speakingFollowUp({ prompt: 'Le télétravail', answer: 'Je pense que c’est utile.' }, { service: 'deepseek', generationDeps: deps })
    expect(result.question).toBe('Pourquoi pensez-vous cela ?')
    expect(JSON.parse(fetch.mock.calls[0][2].body).model).toBe('deepseek-v4-pro')
    expect(createCodexConnection).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce({ json: async () => ({ choices: [{ message: { content: 'pas du json' } }] }) })
    await expect(speakingFollowUp({ prompt: 'Le télétravail', answer: 'Oui.' }, { service: 'deepseek', generationDeps: deps })).rejects.toThrow('DeepSeek 返回的内容不是有效 JSON')
    await expect(speakingFollowUp({ prompt: 'Le télétravail', answer: 'Oui.' }, { service: 'claude', generationDeps: { claude: { readKey: async () => null } } })).rejects.toThrow('还没有 Claude 密钥')
  })
  it('speaking follow-up and exercise tasks run on Claude when chosen, with Claude reviewing its own exercise draft', async () => {
    noNetwork()
    const { speakingFollowUp } = await import('./speaking.mjs')
    const text = JSON.stringify({ question: 'Pourquoi ?', intentZh: '追问理由' })
    const client = { messages: { stream: vi.fn(() => ({ finalMessage: async () => ({ model: CLAUDE_MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text }] }) })) } }
    const claude = { readKey: async () => 'sk-ant-test-000000000000000000000000', createClient: () => client }
    expect((await speakingFollowUp({ prompt: 'Le télétravail', answer: 'C’est utile.' }, { service: 'claude', generationDeps: { claude } })).question).toBe('Pourquoi ?')
    expect(client.messages.stream.mock.calls[0][0].model).toBe(CLAUDE_MODEL)
    client.messages.stream.mockImplementationOnce(() => ({ finalMessage: async () => { throw new Error('boom') } }))
    await expect(speakingFollowUp({ prompt: 'Le télétravail', answer: 'Oui.' }, { service: 'claude', generationDeps: { claude } })).rejects.toThrow('Claude 暂时无法完成请求')
    expect(createCodexConnection).not.toHaveBeenCalled()
    const { createGenerationConnection: create } = await import('./generationProvider.mjs')
    expect((await create({ service: 'claude' }, { claude })).connection.reviewModel).toBe(CLAUDE_MODEL)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it('exercise tasks keep Codex by default and use the DeepSeek pair when chosen', async () => {
    noNetwork()
    const { requestCodexJson } = await import('./codexTasks.mjs')
    vi.mocked(createCodexConnection).mockRejectedValue(new Error('请先在 Codex 桌面端登录 ChatGPT。'))
    await expect(requestCodexJson('writing', { body: 'Texte.' }, 'low', { service: 'codex' })).rejects.toThrow('请先在 Codex 桌面端登录 ChatGPT。')
    const deps = deepseek(['deepseek-flash'])
    await expect(requestCodexJson('writing', { body: 'Texte.' }, 'low', { service: 'deepseek', generationDeps: deps })).rejects.toThrow('两个不同模型')
    expect(deps.fetch).not.toHaveBeenCalled()
  })
})
