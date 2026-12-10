// @vitest-environment node
// AI 侧栏 server side. Every service is a stand-in: fake Keychain answers, a fake DeepSeek fetch, the real Anthropic
// SDK pointed at a fake fetch (so its pagination and streaming are exercised without a network), a fake Codex.
// All texts are made up for the test; nothing is sent anywhere.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import Anthropic from '@anthropic-ai/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_CHATS_FOLDER, CHAT_SYSTEM, createAiChat, createAiChatRoutes, createAiModels, MODELS_TTL_MS } from './aiChat.mjs'
import { claudeRequestShape } from './claude.mjs'
import { createLearnFolder } from './learnFolder.mjs'
import { createLearnRestore } from './learnRestore.mjs'
import { writesLearnFolder } from './writeActivity.mjs'

const made = [], servers = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})
function tempLearn() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-ai-chat-'))
  made.push(root)
  const learn = join(root, 'Parcours', 'learn')
  mkdirSync(learn, { recursive: true })
  return { root, learn }
}

// ---- Stand-ins -------------------------------------------------------------------------------------

const sse = (chunks, { hang = false } = {}) => (signal) => new ReadableStream({
  async start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    if (!hang) { controller.close(); return }
    await new Promise((resolve) => signal?.addEventListener('abort', resolve, { once: true }))
    controller.error(signal.reason ?? new DOMException('aborted', 'AbortError'))
  },
})
const deepSeekEvents = (...events) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`)
/** A DeepSeek fetch: `reply(init)` returns a body factory or throws. Every request is recorded. */
function fakeDeepSeek(reply) {
  const requests = []
  const fetch = vi.fn(async (path, credential, init) => {
    requests.push({ path, credential, body: JSON.parse(init.body), init })
    const body = reply(init)
    return new Response(body(init.signal), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  })
  return { requests, fetch }
}

const claudeSse = (texts, stopReason = 'end_turn') => [
  { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-test', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  ...texts.map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 3 } },
  { type: 'message_stop' },
].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')

const ADAPTIVE = { thinking: { supported: true, types: { adaptive: { supported: true } } }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, max: { supported: true }, xhigh: { supported: false } } }
const NO_THINKING = { thinking: { supported: false, types: { adaptive: { supported: false } } }, effort: { supported: false } }
/** The real SDK with a fake fetch: two pages of /v1/models, and /v1/messages answered by `messages(body)`. */
function fakeAnthropic({ messages = () => new Response(claudeSse(['Bon', 'jour']), { headers: { 'Content-Type': 'text/event-stream' } }) } = {}) {
  const requests = []
  const fetch = vi.fn(async (url, init) => {
    const address = new URL(String(url))
    requests.push({ path: address.pathname, query: Object.fromEntries(address.searchParams), body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (address.pathname === '/v1/models') {
      const page = address.searchParams.get('after_id') === 'claude-new'
        ? { data: [{ id: 'claude-old', display_name: 'Claude Old', capabilities: NO_THINKING, lifecycle: 'active' }], has_more: false, first_id: 'claude-old', last_id: 'claude-old' }
        : { data: [{ id: 'claude-new', display_name: 'Claude New', capabilities: ADAPTIVE, max_tokens: 64_000, lifecycle: 'active' }], has_more: true, first_id: 'claude-new', last_id: 'claude-new' }
      return new Response(JSON.stringify(page), { headers: { 'Content-Type': 'application/json' } })
    }
    if (address.pathname === '/v1/messages') return messages(JSON.parse(String(init.body)), init)
    return new Response('{}', { status: 404 })
  })
  return { requests, fetch, createClient: (apiKey) => new Anthropic({ apiKey, fetch, maxRetries: 0 }) }
}

function models({ deepseek = {}, claude = {}, codex = {}, now, ...official } = {}) {
  return createAiModels({
    ...official,
    deepseek: { getCredential: async () => ({ key: 'fake-deepseek-key' }), listModels: async () => ['deepseek-flash', 'deepseek-v4-pro'], ...deepseek },
    claude: { keyPresent: async () => ({ profile: false, shared: true }), readKey: async () => 'fake-claude-key-0123456789', ...claude },
    codex: { signedIn: async () => ({ signedIn: true }), listModels: async () => [{ id: 'gpt-test', label: 'GPT Test', efforts: ['low', 'medium'] }], ask: async () => 'Réponse complète.', ...codex },
  }, now ? { now } : {})
}

async function serve(chat) {
  const routes = createAiChatRoutes(chat)
  const server = createServer(async (request, response) => {
    if (!await routes(request, new URL(request.url, 'http://127.0.0.1'), response)) { response.writeHead(404); response.end() }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return `http://127.0.0.1:${server.address().port}`
}
const post = (base, body, init = {}) => fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...init })
const events = async (response) => (await response.text()).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
const until = async (check, ms = 3_000) => {
  const end = Date.now() + ms
  for (;;) { const value = await check(); if (value || Date.now() > end) return value; await new Promise((resolve) => setTimeout(resolve, 20)) }
}
const stored = (learn, id) => JSON.parse(readFileSync(join(learn, AI_CHATS_FOLDER, `${id}.json`), 'utf8'))
const chatWith = (learn, options = {}) => createAiChat({ learnDirectory: () => learn, settings: async () => ({ reasoningEffort: 'high' }), now: () => new Date('2026-12-04T09:00:00Z'), ...options })

// ---- Services and models ----------------------------------------------------------------------------

describe('services and model lists', () => {
  it('lists the services with presence only, and a reason for each one that cannot be used', async () => {
    const service = models({ deepseek: { getCredential: async () => null }, openai: { keyPresent: async () => ({ profile: false, shared: false }) }, gemini: { keyPresent: async () => ({ profile: false, shared: true }) }, codex: { signedIn: async () => ({ signedIn: false, message: '请先在 Codex 桌面端登录 ChatGPT。' }) } })
    expect(await service.services()).toEqual({ checkModel: 'deepseek-flash', services: [
      { service: 'deepseek', name: 'DeepSeek', available: false, reason: '钥匙串里没有 DeepSeek 密钥。' },
      { service: 'claude', name: 'Claude', available: true },
      { service: 'openai', name: 'OpenAI', available: false, reason: '钥匙串里没有 OpenAI 密钥，可以在「设置 › AI 服务」粘贴。' },
      { service: 'gemini', name: 'Gemini', available: true },
      { service: 'codex', name: 'Codex', available: false, reason: '请先在 Codex 桌面端登录 ChatGPT。' },
    ] })
  })

  it('reads every page of Claude models through the SDK and keeps the list a few minutes', async () => {
    const anthropic = fakeAnthropic()
    let clock = 0
    const service = models({ claude: { createClient: anthropic.createClient }, now: () => clock })
    expect(await service.models('claude')).toEqual({ service: 'claude', models: [{ id: 'claude-new', label: 'Claude New' }, { id: 'claude-old', label: 'Claude Old' }] })
    expect(anthropic.requests.map((request) => request.query.after_id ?? null)).toEqual([null, 'claude-new'])
    await service.models('claude')
    expect(anthropic.requests).toHaveLength(2)
    clock = MODELS_TTL_MS + 1
    await service.models('claude')
    expect(anthropic.requests).toHaveLength(4)
  })

  it('says why a list cannot be fetched and guesses nothing', async () => {
    const service = models({
      deepseek: { listModels: async () => { throw Object.assign(new Error('x'), { code: 'DEEPSEEK_NETWORK' }) } },
      claude: { readKey: async () => null },
      codex: { signedIn: async () => ({ signedIn: false, message: '请先在 Codex 桌面端登录 ChatGPT。' }) },
    })
    expect(await service.models('deepseek')).toEqual({ service: 'deepseek', models: [], error: '无法连接 DeepSeek，请检查网络后重试。' })
    expect(await service.models('claude')).toMatchObject({ models: [], error: expect.stringContaining('还没有 Claude 密钥') })
    expect(await service.models('codex')).toEqual({ service: 'codex', models: [], error: '请先在 Codex 桌面端登录 ChatGPT。' })
    expect((await models().models('codex')).models).toEqual([{ id: 'gpt-test', label: 'GPT Test' }])
  })
})

describe('Claude thinking and effort', () => {
  it('sends adaptive thinking and effort only to models that take them', () => {
    expect(claudeRequestShape('claude-opus-5-5', 'high')).toEqual({ thinking: { type: 'adaptive' }, effort: 'high' })
    expect(claudeRequestShape('claude-sonnet-4-6', 'xhigh')).toEqual({ thinking: { type: 'adaptive' }, effort: 'high' })
    expect(claudeRequestShape('claude-fable-5-2', undefined)).toEqual({ thinking: { type: 'adaptive' } })
    expect(claudeRequestShape('claude-haiku-4-5', 'high')).toEqual({})
    expect(claudeRequestShape('claude-sonnet-4-5', 'max')).toEqual({})
    // The Models API's capabilities win over the name; an effort it lacks steps down to one it has.
    expect(claudeRequestShape('claude-new', 'xhigh', ADAPTIVE)).toEqual({ thinking: { type: 'adaptive' }, effort: 'high' })
    expect(claudeRequestShape('claude-opus-5-5', 'high', NO_THINKING)).toEqual({})
  })
})

// ---- Chat ------------------------------------------------------------------------------------------

describe('POST /api/ai/chat', () => {
  it('streams DeepSeek content only (no reasoning), saves both messages and sends only the system prompt and this chat', async () => {
    const { learn } = tempLearn()
    const deepseek = fakeDeepSeek(() => sse(deepSeekEvents(
      { choices: [{ delta: { reasoning_content: 'PENSÉE-PRIVÉE' } }] },
      { choices: [{ delta: { content: '« Bonjour »' } }] },
      { choices: [{ delta: { content: ' 是问候。' }, finish_reason: 'stop' }] },
    ).concat('data: [DONE]\n\n')))
    const chat = chatWith(learn, { models: models({ deepseek: { fetch: deepseek.fetch } }) })
    const base = await serve(chat)
    const first = await events(await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Que veut dire « bonjour » ? Une question assez longue pour le titre.' }))
    expect(first[0]).toEqual({ type: 'start', chatId: expect.stringMatching(/^[a-f0-9]{32}$/u), title: 'Que veut dire « bonjour » ? Un' })
    expect(first.filter((event) => event.type === 'delta').map((event) => event.text)).toEqual(['« Bonjour »', ' 是问候。'])
    expect(first.at(-1)).toEqual({ type: 'done', message: { role: 'assistant', text: '« Bonjour » 是问候。', service: 'deepseek', model: 'deepseek-v4-pro', at: '2026-12-04T09:00:00.000Z' } })
    expect(JSON.stringify(first)).not.toContain('PENSÉE-PRIVÉE')
    const { chatId } = first[0]
    expect(deepseek.requests[0].body).toEqual({ model: 'deepseek-v4-pro', stream: true, max_tokens: 8000,
      messages: [{ role: 'system', content: CHAT_SYSTEM }, { role: 'user', content: 'Que veut dire « bonjour » ? Une question assez longue pour le titre.' }] })

    const second = await events(await post(base, { chatId, service: 'deepseek', model: 'deepseek-v4-pro', message: 'Et « salut » ?' }))
    expect(second.map((event) => event.type)).not.toContain('start')
    expect(deepseek.requests[1].body.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user'])
    const saved = stored(learn, chatId)
    expect(saved.messages.map((message) => [message.role, message.stopped ?? false])).toEqual([['user', false], ['assistant', false], ['user', false], ['assistant', false]])
    expect(saved.messages[0]).toEqual({ role: 'user', text: 'Que veut dire « bonjour » ? Une question assez longue pour le titre.', at: '2026-12-04T09:00:00.000Z' })

    const list = await (await fetch(`${base}/api/ai/chats`)).json()
    expect(list).toEqual({ chats: [{ id: chatId, title: saved.title, updatedAt: '2026-12-04T09:00:00.000Z', messageCount: 4 }] })
    expect(await (await fetch(`${base}/api/ai/chats/${chatId}`)).json()).toEqual(saved)
    expect(await (await fetch(`${base}/api/ai/chats/${chatId}`, { method: 'DELETE' })).json()).toEqual({ deleted: true })
    expect((await fetch(`${base}/api/ai/chats/${chatId}`)).status).toBe(404)
    expect((await fetch(`${base}/api/ai/chats/..%2Fsettings`)).status).toBe(404)
  })

  it('streams Claude through messages.stream with the chosen model, sending thinking and effort only where supported', async () => {
    const { learn } = tempLearn()
    const anthropic = fakeAnthropic()
    const chat = chatWith(learn, { models: models({ claude: { createClient: anthropic.createClient } }) })
    const base = await serve(chat)
    const reply = await events(await post(base, { service: 'claude', model: 'claude-new', message: 'Bonjour ?' }))
    expect(reply.filter((event) => event.type === 'delta').map((event) => event.text).join('')).toBe('Bonjour')
    expect(reply.at(-1).message).toMatchObject({ text: 'Bonjour', service: 'claude', model: 'claude-new' })
    const sent = anthropic.requests.filter((request) => request.path === '/v1/messages').map((request) => request.body)
    expect(sent[0]).toMatchObject({ model: 'claude-new', max_tokens: 16000, system: CHAT_SYSTEM, stream: true, thinking: { type: 'adaptive' }, output_config: { effort: 'high' },
      messages: [{ role: 'user', content: 'Bonjour ?' }] })
    expect(sent[0]).not.toHaveProperty('tools')
    await events(await post(base, { service: 'claude', model: 'claude-old', message: 'Encore ?' }))
    const old = anthropic.requests.filter((request) => request.path === '/v1/messages').at(-1).body
    expect(old.model).toBe('claude-old')
    expect(old).not.toHaveProperty('thinking')
    expect(old).not.toHaveProperty('output_config')
  })

  it('sends Codex the whole chat and passes its answer on in one piece', async () => {
    const { learn } = tempLearn()
    const ask = vi.fn(async () => 'Une réponse entière.')
    const base = await serve(chatWith(learn, { settings: async () => ({}), models: models({ codex: { ask } }) }))
    const reply = await events(await post(base, { service: 'codex', model: 'gpt-test', message: 'Question ?' }))
    expect(reply.filter((event) => event.type === 'delta')).toEqual([{ type: 'delta', text: 'Une réponse entière.' }])
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-test', effort: 'low', text: '用户：Question ?' }))
    const refused = await serve(chatWith(learn, { settings: async () => ({ reasoningEffort: 'max' }), models: models({ codex: { ask } }) }))
    expect((await post(refused, { service: 'codex', model: 'gpt-test', message: 'Question ?' })).status).toBe(400)
  })

  it('refuses before sending: a model not in the list, a bad body, an unavailable service', async () => {
    const { learn } = tempLearn()
    const deepseek = fakeDeepSeek(() => sse([]))
    const base = await serve(chatWith(learn, { models: models({ deepseek: { fetch: deepseek.fetch }, claude: { keyPresent: async () => false, readKey: async () => null } }) }))
    const notListed = await post(base, { service: 'deepseek', model: 'deepseek-imaginaire', message: 'Salut' })
    expect(notListed.status).toBe(400)
    expect((await notListed.json()).error).toContain('deepseek-imaginaire')
    expect((await post(base, { service: 'mistral', model: 'x', message: 'Salut' })).status).toBe(400)
    expect((await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: '   ' })).status).toBe(400)
    expect((await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'x'.repeat(20_001) })).status).toBe(400)
    expect((await post(base, { service: 'claude', model: 'claude-new', message: 'Salut' })).status).toBe(409)
    expect((await fetch(`${base}/api/ai/chat`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415)
    expect(deepseek.fetch).not.toHaveBeenCalled()
    expect(existsSync(join(learn, AI_CHATS_FOLDER))).toBe(false)
  })

  it('names the error kind and keeps the learner’s message, without retrying', async () => {
    const { learn } = tempLearn()
    const quota = vi.fn(async () => { throw Object.assign(new Error('DeepSeek 请求失败（402）'), { statusCode: 402 }) })
    const anthropic = fakeAnthropic({ messages: () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'Content-Type': 'application/json' } }) })
    const network = vi.fn(async () => { throw Object.assign(new Error('net'), { code: 'DEEPSEEK_NETWORK' }) })
    const base = await serve(chatWith(learn, { models: models({ deepseek: { fetch: quota }, claude: { createClient: anthropic.createClient } }) }))
    const one = await events(await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Un' }))
    expect(one.at(-1)).toEqual({ type: 'error', message: 'DeepSeek 额度已经用完，请充值后重试。', code: 'quota' })
    expect(quota).toHaveBeenCalledOnce()
    const two = await events(await post(base, { service: 'claude', model: 'claude-new', message: 'Deux' }))
    expect(two.at(-1)).toEqual({ type: 'error', message: 'Claude 密钥无效，请在设置中移除后重新粘贴。', code: 'auth' })
    expect(anthropic.requests.filter((request) => request.path === '/v1/messages')).toHaveLength(1)
    const three = await serve(chatWith(learn, { models: models({ deepseek: { fetch: network } }) }))
    expect((await events(await post(three, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Trois' }))).at(-1)).toMatchObject({ type: 'error', code: 'network' })
    expect(stored(learn, one[0].chatId).messages).toEqual([{ role: 'user', text: 'Un', at: '2026-12-04T09:00:00.000Z' }])
  })

  it('stops at the time limit and says so', async () => {
    const { learn } = tempLearn()
    const deepseek = fakeDeepSeek(() => sse(deepSeekEvents({ choices: [{ delta: { content: 'Début' } }] }), { hang: true }))
    const base = await serve(chatWith(learn, { timeoutMs: 200, models: models({ deepseek: { fetch: deepseek.fetch } }) }))
    const reply = await events(await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Long' }))
    expect(reply.at(-1)).toMatchObject({ type: 'error', code: 'network', message: expect.stringContaining('还没答完') })
    expect(stored(learn, reply[0].chatId).messages.at(-1)).toMatchObject({ role: 'assistant', text: 'Début', stopped: true })
  })

  it('cancels when the connection closes: keeps what arrived as stopped, and no assistant message when nothing did', async () => {
    const { learn } = tempLearn()
    const deepseek = fakeDeepSeek(() => sse(deepSeekEvents({ choices: [{ delta: { content: 'Moitié' } }] }), { hang: true }))
    const base = await serve(chatWith(learn, { models: models({ deepseek: { fetch: deepseek.fetch } }) }))
    const controller = new AbortController()
    const response = await post(base, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Annule-moi' }, { signal: controller.signal })
    const reader = response.body.getReader()
    let seen = ''
    while (!seen.includes('"delta"')) seen += new TextDecoder().decode((await reader.read()).value)
    const { chatId } = JSON.parse(seen.split('\n')[0])
    controller.abort()
    const saved = await until(() => { const chat = stored(learn, chatId); return chat.messages.length === 2 && chat })
    expect(saved.messages).toEqual([{ role: 'user', text: 'Annule-moi', at: '2026-12-04T09:00:00.000Z' },
      { role: 'assistant', text: 'Moitié', service: 'deepseek', model: 'deepseek-v4-pro', at: '2026-12-04T09:00:00.000Z', stopped: true }])
    expect(deepseek.requests[0].init.signal.aborted).toBe(true)

    const silent = fakeDeepSeek(() => sse([], { hang: true }))
    const base2 = await serve(chatWith(learn, { models: models({ deepseek: { fetch: silent.fetch } }) }))
    const controller2 = new AbortController()
    const response2 = await post(base2, { service: 'deepseek', model: 'deepseek-v4-pro', message: 'Rien' }, { signal: controller2.signal })
    const first = JSON.parse(new TextDecoder().decode((await response2.body.getReader().read()).value).split('\n')[0])
    await until(() => silent.fetch.mock.calls.length === 1)
    controller2.abort()
    await until(() => silent.requests[0].init.signal.aborted)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stored(learn, first.chatId).messages).toEqual([{ role: 'user', text: 'Rien', at: '2026-12-04T09:00:00.000Z' }])
  })
})

// ---- Backup and restore ----------------------------------------------------------------------------

describe('chats in the backup', () => {
  // The backup is written and unpacked by /usr/bin/ditto (and listed with zipinfo), which only macOS has.
  it.skipIf(process.platform !== 'darwin')('are exported with the learn folder and come back with a restore', async () => {
    const { root, learn } = tempLearn()
    writeFileSync(join(learn, 'mainline.jsonl'), '{"type":"quiz-policy-started","version":1,"at":"2026-11-01T08:00:00.000Z","sessionId":"quiz-policy-v1","recordCounts":{}}\n')
    writeFileSync(join(learn, 'attempts.jsonl'), '{"itemId":"a-1"}\n')
    const chat = chatWith(learn)
    const id = 'ab'.repeat(16)
    await chat.store.update(id, () => ({ id, title: 'Sauvegarde', createdAt: '2026-12-04T09:00:00.000Z', updatedAt: '2026-12-04T09:00:00.000Z', messages: [{ role: 'user', text: 'Bonjour', at: '2026-12-04T09:00:00.000Z' }] }))
    const downloads = join(root, 'Downloads'), temp = join(root, 'tmp')
    mkdirSync(downloads); mkdirSync(temp)
    const folder = createLearnFolder({ directory: learn, exportDirectory: downloads, env: {}, platform: 'darwin', temporaryRoot: temp, now: () => new Date(2026, 11, 4, 9, 0) })
    const backup = await folder.exportBackup()
    expect(execFileSync('/usr/bin/zipinfo', ['-1', backup.path], { encoding: 'utf8' })).toContain(`learn/${AI_CHATS_FOLDER}/${id}.json`)

    rmSync(join(learn, AI_CHATS_FOLDER), { recursive: true })
    expect(await chat.store.list()).toEqual([])
    const restore = createLearnRestore({ directory: learn, exportBackup: () => folder.exportBackup(), platform: 'darwin', temporaryRoot: temp, now: () => new Date(2026, 11, 4, 9, 30) })
    const preview = await restore.prepare(Readable.from([readFileSync(backup.path)]), { fileName: backup.name })
    await restore.confirm(preview.id)
    expect(await chat.store.list()).toEqual([{ id, title: 'Sauvegarde', updatedAt: '2026-12-04T09:00:00.000Z', messageCount: 1 }])
    expect((await chat.store.read(id)).messages[0].text).toBe('Bonjour')
  })

  it('counts sending and deleting as writes, which a restore refuses with 409', () => {
    // index.mjs refuses every request writesLearnFolder() counts while learnRestore.replacing() (409 « 正在恢复学习记录 »),
    // and waits for them (writeActivity) before the folders move.
    const url = (path) => new URL(path, 'http://127.0.0.1')
    expect(writesLearnFolder('POST', url('/api/ai/chat'))).toBe(true)
    expect(writesLearnFolder('DELETE', url(`/api/ai/chats/${'ab'.repeat(16)}`))).toBe(true)
    expect(writesLearnFolder('GET', url('/api/ai/chats'))).toBe(false)
  })
})
