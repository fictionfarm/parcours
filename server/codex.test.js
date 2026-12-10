import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn } from 'node:child_process'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CodexAppServer, friendlyCodexError, textOnlyThreadConfig, validateReadingTutorInput } from './codex.mjs'

vi.mock('node:child_process', () => {
  const spawn = vi.fn()
  return { spawn, default: { spawn } }
})

const connections = []

function connection({ autoInventory = true } = {}) {
  const process = new EventEmitter()
  process.stdout = new PassThrough()
  process.stderr = new PassThrough()
  const sent = []
  process.stdin = Object.assign(new EventEmitter(), { writable: true, write: (line) => {
    const message = JSON.parse(line)
    sent.push(message)
    if (autoInventory && ['config/read', 'skills/list'].includes(message.method)) {
      const result = message.method === 'config/read' ? { config: { mcp_servers: {} } }
        : { data: [{ cwd: message.params.cwds[0], skills: [], errors: [] }] }
      queueMicrotask(() => client.receive(JSON.stringify({ id: message.id, result })))
    }
  } })
  process.kill = vi.fn()
  vi.mocked(spawn).mockReturnValue(process)
  const client = new CodexAppServer('fake-codex', { requestTimeoutMs: 100, answerTimeoutMs: 200 })
  connections.push(client)
  const reply = (method, result) => {
    const request = sent.findLast((message) => message.method === method)
    if (!request) throw new Error(`Missing request: ${method}`)
    client.receive(JSON.stringify({ id: request.id, result }))
  }
  return { client, process, sent, reply }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  connections.splice(0).forEach((client) => client.close())
  vi.useRealTimers()
})

test.each(['initialize', 'account/read'])('bounds an unanswered %s request and allows a fresh connection', async (method) => {
  const { client, process, reply } = connection()
  const response = client.account()
  const rejection = expect(response).rejects.toThrow(`连接超时（${method}）`)
  if (method === 'account/read') reply('initialize', {})
  await vi.advanceTimersByTimeAsync(101)
  await rejection
  expect(client.pending.size).toBe(0)
  expect(process.kill).toHaveBeenCalledWith('SIGTERM')
})

test.each(['thread/start', 'turn/start'])('does not leave the reading tutor hanging at %s', async (method) => {
  const { client, reply } = connection()
  reply('initialize', {})
  const response = client.tutor({ selection: 'Je lis.', question: '解释这句话。' })
  const rejection = expect(response).rejects.toThrow(`连接超时（${method}）`)
  await vi.advanceTimersByTimeAsync(0)
  if (method === 'turn/start') {
    reply('thread/start', { thread: { id: 'thread-1' }, model: 'gpt-6-astra' })
  }
  await vi.advanceTimersByTimeAsync(101)
  await rejection
  expect(client.pending.size).toBe(0)
  expect(client.turns.size).toBe(0)
})

test('bounds an acknowledged tutor turn that never completes', async () => {
  const { client, reply } = connection()
  reply('initialize', {})
  const response = client.tutor({ selection: 'Je lis.', question: '解释这句话。' })
  const rejection = expect(response).rejects.toThrow('Codex 回答超时')
  await vi.advanceTimersByTimeAsync(0)
  reply('thread/start', { thread: { id: 'thread-1' }, model: 'gpt-6-astra' })
  await vi.advanceTimersByTimeAsync(0)
  reply('turn/start', { turn: { id: 'turn-1' } })
  await vi.advanceTimersByTimeAsync(201)
  await rejection
  expect(client.turns.size).toBe(0)
})

test('returns a streamed tutor answer and clears every deadline', async () => {
  const { client, reply } = connection()
  reply('initialize', {})
  const response = client.tutor({ selection: 'Je lis.', question: '解释这句话。' })
  await vi.advanceTimersByTimeAsync(0)
  reply('thread/start', { thread: { id: 'thread-1' }, model: 'gpt-6-astra' })
  await vi.advanceTimersByTimeAsync(0)
  reply('turn/start', { turn: { id: 'turn-1' } })
  client.receive(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: 'turn-1', delta: '我在阅读。' } }))
  client.receive(JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } }))
  await expect(response).resolves.toEqual({ answer: '我在阅读。', model: 'gpt-6-astra' })
  expect(vi.getTimerCount()).toBe(0)
})

test.each(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])('passes the selected %s effort and fixed model to Codex', async (effort) => {
  const { client, sent, reply } = connection()
  reply('initialize', {})
  const response = client.tutor({ selection: 'Je lis.', question: '解释。' }, { effort, outputSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false } })
  await vi.advanceTimersByTimeAsync(0)
  expect(sent.find((message) => message.method === 'thread/start').params).toMatchObject({ model: 'gpt-6-astra', modelProvider: 'openai', allowProviderModelFallback: false, ephemeral: true, environments: [] })
  reply('thread/start', { thread: { id: 'thread-effort' }, model: 'gpt-6-astra' })
  await vi.advanceTimersByTimeAsync(0)
  expect(sent.find((message) => message.method === 'turn/start').params).toMatchObject({ model: 'gpt-6-astra', effort, environments: [], outputSchema: { type: 'object', required: ['answer'], additionalProperties: false } })
  reply('turn/start', { turn: { id: 'turn-effort' } })
  client.receive(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread-effort', turnId: 'turn-effort', delta: '不应当混入最终答案的进度。' } }))
  client.receive(JSON.stringify({ method: 'item/completed', params: { threadId: 'thread-effort', turnId: 'turn-effort', item: { type: 'agentMessage', phase: 'final_answer', text: '我在读。' } } }))
  client.receive(JSON.stringify({ method: 'turn/completed', params: { threadId: 'thread-effort', turn: { id: 'turn-effort', status: 'completed' } } }))
  await expect(response).resolves.toEqual({ answer: '我在读。', model: 'gpt-6-astra' })
})

test('interrupts the actual Codex turn on cancellation and ignores a late answer', async () => {
  const { client, sent, reply } = connection()
  reply('initialize', {})
  const controller = new AbortController()
  const response = client.tutor({ selection: 'Je lis.', question: '解释。' }, { signal: controller.signal })
  const rejected = expect(response).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(0)
  reply('thread/start', { thread: { id: 'thread-cancel' }, model: 'gpt-6-astra' })
  await vi.advanceTimersByTimeAsync(0)
  reply('turn/start', { turn: { id: 'turn-cancel' } })
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  expect(sent.find((message) => message.method === 'turn/interrupt').params).toEqual({ threadId: 'thread-cancel', turnId: 'turn-cancel' })
  reply('turn/interrupt', {})
  await rejected
  expect(client.turns.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

test('Codex tutor validates the local trust boundary', () => {
  expect(validateReadingTutorInput({ selection: '  une phrase  ', context: ' texte ', question: ' pourquoi ? ' })).toEqual({
    selection: 'une phrase', context: 'texte', question: 'pourquoi ?',
  })
  expect(() => validateReadingTutorInput({ selection: 'x'.repeat(801), question: '?' })).toThrow(/800/)
})

test('separates concurrent Codex threads and cancels only the selected turn', async () => {
  const { client, sent, reply } = connection()
  reply('initialize', {})
  const controller = new AbortController()
  const first = client.run({ text: 'premier', instructions: '解释。', effort: 'high', signal: controller.signal })
  const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const second = client.run({ text: 'second', instructions: '解释。', effort: 'high' })
  await vi.advanceTimersByTimeAsync(0)
  const threads = sent.filter(message => message.method === 'thread/start')
  expect(threads).toHaveLength(2)
  for (const [index, request] of threads.entries()) client.receive(JSON.stringify({ id: request.id, result: { thread: { id: `parallel-${index}` }, model: 'gpt-6-astra' } }))
  await vi.advanceTimersByTimeAsync(0)
  const turns = sent.filter(message => message.method === 'turn/start')
  for (const [index, request] of turns.entries()) {
    expect(request.params).toMatchObject({ model: 'gpt-6-astra', effort: 'high' })
    client.receive(JSON.stringify({ id: request.id, result: { turn: { id: `turn-${index}` } } }))
  }
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  const interrupts = sent.filter(message => message.method === 'turn/interrupt')
  expect(interrupts).toHaveLength(1)
  expect(interrupts[0].params).toEqual({ threadId: 'parallel-0', turnId: 'turn-0' })
  reply('turn/interrupt', {})
  client.receive(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'parallel-0', turnId: 'turn-0', delta: 'discard late response' } }))
  client.receive(JSON.stringify({ method: 'item/completed', params: { threadId: 'parallel-1', turnId: 'turn-1', item: { type: 'agentMessage', phase: 'final_answer', text: '第二个回答。' } } }))
  client.receive(JSON.stringify({ method: 'turn/completed', params: { threadId: 'parallel-1', turn: { id: 'turn-1', status: 'completed' } } }))
  await rejected
  await expect(second).resolves.toEqual({ answer: '第二个回答。', model: 'gpt-6-astra' })
  expect(client.turns.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

test('disables plugin and code-mode startup without changing the login environment', async () => {
  const { client, reply } = connection()
  reply('initialize', {})
  await client.ready
  const [, args, options] = vi.mocked(spawn).mock.calls.at(-1)
  expect(args).toEqual(expect.arrayContaining(['features.plugins=false', 'features.remote_plugin=false', 'features.code_mode_host=false', 'features.apps=false',
    'features.computer_use=false', 'features.browser_use=false', 'features.browser_use_external=false', 'features.browser_use_full_cdp_access=false', 'features.in_app_browser=false']))
  expect(options).toEqual({ stdio: ['pipe', 'pipe', 'pipe'] })
})

test('uses only server names and skill paths, never transport or credential values', () => {
  const servers = {}
  Object.defineProperty(servers, 'server.with.dots', { enumerable: true, get: () => { throw new Error('Must not read server credentials') } })
  const config = textOnlyThreadConfig({ config: { mcp_servers: servers } }, {
    data: [{ cwd: '/tmp/tutor', skills: [{ path: '/skills/a/SKILL.md' }], errors: [] }],
  }, '/tmp/tutor')
  expect(config.mcp_servers).toEqual({ 'server.with.dots': { enabled: false } })
  expect(config.skills.config).toEqual([{ path: '/skills/a/SKILL.md', enabled: false }])
  expect(config.features.plugins).toBe(false)
  expect(config.features.computer_use).toBe(false)
  expect(config.features.browser_use).toBe(false)
  expect(config.features.in_app_browser).toBe(false)
})

test.each(['config/read', 'skills/list'])('stops before thread creation when %s fails', async (method) => {
  const { client, sent, reply } = connection({ autoInventory: false })
  reply('initialize', {})
  const response = client.run({ instructions: '解释。', text: 'test' })
  const rejected = expect(response).rejects.toThrow('无法确认 Codex 的纯文本运行配置')
  await vi.advanceTimersByTimeAsync(0)
  if (method === 'skills/list') {
    reply('config/read', { config: {} })
    await vi.advanceTimersByTimeAsync(0)
  }
  const request = sent.findLast(message => message.method === method)
  client.receive(JSON.stringify({ id: request.id, error: { message: 'sensitive configuration detail' } }))
  await rejected
  expect(sent.some(message => message.method === 'thread/start')).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

test('refreshes the inventory for every new request and disables newly configured MCP servers', async () => {
  const { client, sent, reply } = connection({ autoInventory: false })
  reply('initialize', {})
  for (const name of ['first', 'newly-added']) {
    const response = client.run({ instructions: '解释。', text: 'test' })
    const rejected = expect(response).rejects.toThrow('stop before model')
    await vi.advanceTimersByTimeAsync(0)
    const read = sent.findLast(message => message.method === 'config/read')
    expect(read.params.includeLayers).toBe(false)
    reply('config/read', { config: { mcp_servers: { [name]: { command: 'must-not-be-forwarded' } } } })
    await vi.advanceTimersByTimeAsync(0)
    reply('skills/list', { data: [{ cwd: read.params.cwd, skills: [], errors: [] }] })
    await vi.advanceTimersByTimeAsync(0)
    const thread = sent.findLast(message => message.method === 'thread/start')
    expect(thread.params.config.mcp_servers).toEqual({ [name]: { enabled: false } })
    client.receive(JSON.stringify({ id: thread.id, error: { message: 'stop before model' } }))
    await rejected
  }
  expect(sent.filter(message => message.method === 'config/read')).toHaveLength(2)
  expect(sent.some(message => message.method === 'turn/start')).toBe(false)
})

test.each([null, [], 'invalid'])('rejects malformed MCP inventories: %j', (mcp_servers) => {
  expect(() => textOnlyThreadConfig({ config: { mcp_servers } }, { data: [{ cwd: '/tmp/tutor', skills: [], errors: [] }] }, '/tmp/tutor')).toThrow('Invalid MCP inventory')
})

test('rejects incomplete skill discovery instead of allowing undiscovered skills', () => {
  expect(() => textOnlyThreadConfig({ config: {} }, { data: [{ cwd: '/tmp/tutor', skills: [], errors: [{}] }] }, '/tmp/tutor')).toThrow('Incomplete skill inventory')
})

test('friendlyCodexError turns the usage-limit message into Chinese with the time it resets', () => {
  expect(friendlyCodexError(new Error('You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Oct 22nd, 2026 4:52 PM.')))
    .toBe('Codex 的使用额度已经用完，10 月 22 日 16:52 之后恢复。')
  expect(friendlyCodexError(new Error('You’ve hit your usage limit.'))).toBe('Codex 的使用额度已经用完，额度恢复后才能翻译、纠错和追问。')
  expect(friendlyCodexError(new Error('其他错误'))).toBe('其他错误')
  // Real 11-05 sampling: shown as-is in English before; Parcours never switches model.
  expect(friendlyCodexError(new Error('Selected model is at capacity. Please try a different model.'))).toBe('Codex 这会儿太忙（gpt-6-astra 满载），请过几分钟再试。')
})

test.each([[undefined, 600_000], [900_000, 900_000]])('11c uses per-request answer deadline %s without changing the global default', async (override, expected) => {
  const { client, reply } = connection()
  client.answerTimeoutMs = 600_000
  reply('initialize', {})
  const request = client.run({ instructions: '自编说明', text: 'Texte inventé.', answerTimeoutMs: override })
  const rejected = expect(request).rejects.toThrow(override ? '可以重试，或先只听' : 'Codex 回答超时')
  await vi.advanceTimersByTimeAsync(0)
  reply('thread/start', { thread: { id: 'deadline' }, model: 'gpt-6-astra' })
  await vi.advanceTimersByTimeAsync(0)
  reply('turn/start', { turn: { id: 'deadline-turn' } })
  await vi.advanceTimersByTimeAsync(expected - 1)
  expect(client.turns.size).toBe(1)
  await vi.advanceTimersByTimeAsync(1); await rejected
  expect(client.answerTimeoutMs).toBe(600_000)
})

test('an EPIPE on the Codex stdin fails pending requests instead of crashing the server', async () => {
  const { client, process } = connection()
  const ready = expect(client.ready).rejects.toMatchObject({ code: 'EPIPE' })
  // Without a listener, emitting 'error' would throw here.
  expect(() => process.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow()
  await ready
})

