import { describe, expect, test, vi } from 'vitest'
import { gemini, GEMINI_MODEL } from './gemini.mjs'
import { createGenerationConnection, generationServicesStatus } from './generationProvider.mjs'
import { API_KEY_PATTERN, OfficialApiError } from './officialApi.mjs'
import { openAi, OPENAI_MODEL } from './openai.mjs'

// Not a credential: a made-up value of the shape the Keychain accepts, built here so that no scanner reads it as one.
const KEY = ['parcours', 'test', 'value', 'x'.repeat(12)].join('-')
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const deps = (fetch) => ({ readKey: async () => KEY, fetch })
const sent = (fetch, call = 0) => ({ url: fetch.mock.calls[call][0], init: fetch.mock.calls[call][1], body: JSON.parse(fetch.mock.calls[call][1].body ?? 'null') })

describe('OpenAI (Responses API)', () => {
  test('a JSON draft: key in the header, system text and schema as a developer message, effort sent, text read back', async () => {
    const fetch = vi.fn(async () => reply({ status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }] }))
    const connection = await openAi.createConnection({ effort: 'ultra' }, deps(fetch))
    const answer = await connection.complete({ model: OPENAI_MODEL, max_tokens: 100, messages: [{ role: 'system', content: '出题。' }, { role: 'user', content: 'Bonjour' }] }, undefined, { type: 'object' })
    const { url, init, body } = sent(fetch)
    expect(url).toBe('https://api.openai.com/v1/responses')
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`)
    expect(url).not.toContain(KEY)
    expect(body).toMatchObject({ model: OPENAI_MODEL, store: false, max_output_tokens: 8000, text: { format: { type: 'json_object' } }, reasoning: { effort: 'max' } })
    expect(body.input[0].role).toBe('developer')
    expect(body.input[0].content).toContain('出题。')
    expect(body.input[0].content).toContain('JSON')
    expect(body.input[1]).toEqual({ role: 'user', content: 'Bonjour' })
    expect(answer).toEqual({ model: OPENAI_MODEL, choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] })
  })

  test('no effort chosen sends none; a cut-off reply is reported as length; a refusal is an error', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text: 'abc' }] }] }))
      .mockResolvedValueOnce(reply({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }))
    const connection = await openAi.createConnection({}, deps(fetch))
    const body = { model: OPENAI_MODEL, messages: [{ role: 'user', content: 'x' }] }
    expect((await connection.complete(body)).choices[0].finish_reason).toBe('length')
    expect(sent(fetch).body.reasoning).toBeUndefined()
    expect(sent(fetch).body.text).toBeUndefined()
    await expect(connection.complete(body)).rejects.toThrow('OpenAI 拒绝了这次请求')
  })

  test('errors are fixed Chinese text and never quote the service or the key', async () => {
    const cases = [[401, {}, '密钥无效'], [429, { error: { code: 'insufficient_quota', message: `secret ${KEY}` } }, '额度不足'], [429, { error: { code: 'billing_hard_limit_reached' } }, '额度不足'], [429, { error: { type: 'project_spend_limit_exceeded' } }, '额度不足'], [429, {}, '过于频繁'], [404, {}, `不能使用 ${OPENAI_MODEL}`], [500, {}, '暂时繁忙']]
    for (const [status, body, text] of cases) {
      const connection = await openAi.createConnection({}, deps(vi.fn(async () => reply(body, status))))
      const error = await connection.complete({ model: OPENAI_MODEL, messages: [{ role: 'user', content: 'x' }] }).catch((reason) => reason)
      expect(error).toBeInstanceOf(OfficialApiError)
      expect(error.message).toContain(text)
      expect(error.message).not.toContain(KEY)
    }
    const offline = await openAi.createConnection({}, deps(vi.fn(async () => { throw new TypeError(`fetch failed ${KEY}`) })))
    await expect(offline.complete({ model: OPENAI_MODEL, messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('无法连接 OpenAI，请检查网络后重试。')
  })

  test('without a key nothing is sent; another model than the connection\'s is refused', async () => {
    const fetch = vi.fn()
    await expect(openAi.createConnection({}, { readKey: async () => null, fetch })).rejects.toThrow('还没有 OpenAI 密钥')
    const connection = await openAi.createConnection({}, deps(fetch))
    await expect(connection.complete({ model: 'other', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow(`只使用 ${OPENAI_MODEL}`)
    expect(fetch).not.toHaveBeenCalled()
  })

  test('the model list keeps text models only, newest first', async () => {
    const fetch = vi.fn(async () => reply({ data: [{ id: 'gpt-6-luna', created: 1 }, { id: 'gpt-image-2.6-flare', created: 9 }, { id: 'text-embedding-4', created: 9 }, { id: OPENAI_MODEL, created: 5 }, { id: 'gpt-realtime-2.1', created: 9 }] }))
    expect(await openAi.listModels({}, deps(fetch))).toEqual([{ id: OPENAI_MODEL, label: OPENAI_MODEL }, { id: 'gpt-6-luna', label: 'gpt-6-luna' }])
  })

  test('a 400 with an effort sent names the effort and resends nothing; a cut-off chat answer says so', async () => {
    const fetch = vi.fn(async () => reply({ error: { message: 'unsupported' } }, 400))
    const connection = await openAi.createConnection({ effort: 'high', model: 'gpt-6-luna' }, deps(fetch))
    await expect(connection.complete({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('gpt-6-luna 可能不支持「设置」里选的推理强度（high）')
    expect(fetch).toHaveBeenCalledTimes(1)
    const plain = await openAi.createConnection({ model: 'gpt-6-luna' }, deps(fetch))
    await expect(plain.complete({ model: 'gpt-6-luna', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('OpenAI 暂时无法完成请求')
    const cut = vi.fn(async () => reply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text: 'Bonjour' }] }] }))
    expect(await openAi.ask({ model: OPENAI_MODEL, system: 's', history: [{ role: 'user', text: 'x' }] }, deps(cut))).toEqual({ text: 'Bonjour', truncated: true })
  })
})

describe('Gemini (generateContent)', () => {
  test('a JSON draft: key in a header, never in the URL; roles and thinking level mapped; thought parts dropped', async () => {
    const fetch = vi.fn(async () => reply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text: '{"ok":true}' }] } }] }))
    const connection = await gemini.createConnection({ effort: 'xhigh' }, deps(fetch))
    const answer = await connection.complete({ model: GEMINI_MODEL, messages: [{ role: 'system', content: '出题。' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }], response_format: { type: 'json_object' } })
    const { url, init, body } = sent(fetch)
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`)
    expect(init.headers['x-goog-api-key']).toBe(KEY)
    expect(body.systemInstruction.parts[0].text).toContain('出题。')
    expect(body.contents.map((item) => item.role)).toEqual(['user', 'model', 'user'])
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'high' } })
    expect(answer.choices[0]).toEqual({ message: { content: '{"ok":true}' }, finish_reason: 'stop' })
  })

  test('a blocked prompt is an error; MAX_TOKENS is length; the list keeps generateContent text models across pages', async () => {
    const blocked = await gemini.createConnection({}, deps(vi.fn(async () => reply({ promptFeedback: { blockReason: 'SAFETY' } }))))
    await expect(blocked.complete({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('Gemini 拒绝了这次请求')
    const cut = await gemini.createConnection({}, deps(vi.fn(async () => reply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'ab' }] } }] }))))
    expect((await cut.complete({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'x' }] })).choices[0].finish_reason).toBe('length')
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply({ nextPageToken: 'p2', models: [{ name: `models/${GEMINI_MODEL}`, displayName: 'Gemini 4 Carbon', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] }] }))
      .mockResolvedValueOnce(reply({ models: [{ name: 'models/gemini-4-neon', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] }] }))
    expect(await gemini.listModels({}, deps(fetch))).toEqual([{ id: GEMINI_MODEL, label: 'Gemini 4 Carbon' }, { id: 'gemini-4-neon', label: 'gemini-4-neon' }])
    expect(fetch.mock.calls[1][0]).toContain('pageToken=p2')
  })
})

describe('keys, status and routes', () => {
  const keychain = (found = { profile: false, shared: false }) => ({ label: '隔离档案「Parcours-Trial」', read: vi.fn(async () => found.profile ? KEY : null), presence: vi.fn(async () => found),
    save: vi.fn(async () => { found = { ...found, profile: true } }), remove: vi.fn(async () => { found = { ...found, profile: false } }) })

  test('saving and removing answer the status, never the key; other paths and non-JSON posts are not handled', async () => {
    const store = keychain()
    const json = 'application/json'
    const saved = await gemini.route({ pathname: '/api/ai/gemini/key', method: 'POST', contentType: json, body: async () => ({ key: KEY }) }, { keychain: store })
    expect(store.save).toHaveBeenCalledWith(KEY)
    expect(saved).toMatchObject({ status: 200, payload: { configured: true, scope: 'profile', model: GEMINI_MODEL } })
    expect(JSON.stringify(saved)).not.toContain(KEY)
    expect(await gemini.route({ pathname: '/api/ai/gemini/key', method: 'DELETE', contentType: json }, { keychain: store })).toMatchObject({ status: 200, payload: { configured: false } })
    expect(await gemini.route({ pathname: '/api/ai/gemini/key', method: 'POST', contentType: 'text/plain', body: async () => ({ key: KEY }) }, { keychain: store })).toMatchObject({ status: 415 })
    expect(await gemini.route({ pathname: '/api/ai/openai/key', method: 'POST', contentType: json }, { keychain: store })).toBeUndefined()
  })

  test('a key with a dot (Google\'s newer « AQ.… » keys) is accepted; other punctuation is not', () => {
    expect(API_KEY_PATTERN.test('AQ.Ab8RN6exampleexampleexample_-0123')).toBe(true)
    expect(API_KEY_PATTERN.test('AIzaSyexampleexampleexampleexample0123')).toBe(true)
    expect(API_KEY_PATTERN.test('AQ.Ab8RN6example example"example')).toBe(false)
  })

  test('检查连接 reads the default model once and says what it found', async () => {
    const fetch = vi.fn(async () => reply({ id: OPENAI_MODEL }))
    const checked = await openAi.route({ pathname: '/api/ai/openai/check', method: 'POST', contentType: 'application/json' }, { keychain: keychain({ profile: true, shared: false }), fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe(`https://api.openai.com/v1/models/${OPENAI_MODEL}`)
    expect(checked.payload).toMatchObject({ ok: true, model: OPENAI_MODEL })
    // Reading a model's record does not show that the key may generate: the message does not claim it.
    expect(checked.payload.message).toContain('要到第一次出题时才能确认')
    expect(checked.payload.message).not.toContain('能使用')
    const missing = await openAi.check({}, { readKey: async () => KEY, fetch: vi.fn(async () => reply({}, 404)) })
    expect(missing).toMatchObject({ ok: false, message: `当前 OpenAI 账户不能使用 ${OPENAI_MODEL}。` })
  })

  test('the drafting connection and the settings status go through the chosen service only', async () => {
    const fetch = vi.fn(async () => reply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{}' }] } }] }))
    const made = await createGenerationConnection({ service: 'gemini' }, { gemini: deps(fetch) })
    expect(made).toMatchObject({ model: GEMINI_MODEL, checkModel: 'deepseek-flash', source: 'gemini' })
    await made.connection.complete({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'x' }] })
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(createGenerationConnection({ service: 'openai' }, { openai: { readKey: async () => null } })).rejects.toMatchObject({ service: 'openai', statusCode: 503 })
    const status = await generationServicesStatus({ getCredential: async () => null, claudeKeyPresent: async () => false, deepSeekHealth: async () => ({}),
      openaiKeyPresent: async () => ({ profile: true, shared: false }), geminiKeyPresent: async () => false })
    expect(status.openai).toMatchObject({ configured: true, scope: 'profile', model: OPENAI_MODEL })
    expect(status.gemini).toMatchObject({ configured: false, message: '还没有 Gemini 密钥' })
  })
})
