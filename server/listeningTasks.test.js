// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createListeningTasks } from './listeningTasks.mjs'
import { listeningResponse } from './listeningResponse.mjs'
import { listeningQuestions, readListeningQuestions, LISTENING_PROMPT, LISTENING_PROMPT_VERSION } from './listeningQuestions.mjs'
import { listeningRetell, readListeningFeedback, retellKey } from './listeningRetell.mjs'
import { transcript, fixtureInput, provider, guessProvider, retellConnection, retellText } from '../scripts/listening-v2/fixture.mjs'

const roots = []
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'listening-jobs-')); roots.push(directory)
  return { directory, tasks: createListeningTasks(), provider: { complete: vi.fn(provider.complete) }, guessProvider, fetchTranscript: async () => transcript }
}
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
function connection(streaming = true) {
  const events = [], request = { headers: { accept: streaming ? 'application/x-ndjson' : 'application/json' } }
  const response = Object.assign(new EventEmitter(), { writableEnded: false, writeHead: vi.fn(),
    write: vi.fn((line) => { events.push(JSON.parse(line)) }), end: vi.fn(() => { response.writableEnded = true }) })
  return { request, response, events }
}
function observe(client, work) { return listeningResponse(client.request, client.response, work, { detached: true }) }
function gate() { let release; const promise = new Promise((resolve) => { release = resolve }); return { promise, release } }

describe('detached listening jobs with real local caches and authored models', () => {
  it('joins the same episode once, replays its stage and original start time, and delivers to both requests', async () => {
    const options = await setup(), hold = gate(), one = connection(), two = connection()
    options.provider.complete.mockImplementation(async (...args) => { await hold.promise; return provider.complete(...args) })
    const first = observe(one, (transport) => listeningQuestions(fixtureInput(), { ...options, ...transport }))
    await vi.waitFor(() => expect(options.provider.complete).toHaveBeenCalledOnce())
    const second = observe(two, (transport) => listeningQuestions({ ...fixtureInput(), title: '同一期改过的显示标题' }, { ...options, ...transport }))
    await vi.waitFor(() => expect(two.events.at(-1)?.progress?.stage).toBe('drafting'))
    expect(two.events.at(-1).progress.startedAt).toBe(one.events.at(-1).progress.startedAt)
    expect(two.events.at(-1).progress.startedAt).toBeGreaterThan(0)
    hold.release(); await Promise.all([first, second])
    expect(one.events.at(-1).type).toBe('result')
    expect(two.events.at(-1)).toEqual(one.events.at(-1))
    expect(options.provider.complete).toHaveBeenCalledOnce()
    expect(new Set([...one.events, ...two.events].flatMap((event) => event.progress ? [event.progress.startedAt] : [])).size).toBe(1)
  })
  it('finishes and caches after the first request disconnects; a later request reads the cache', async () => {
    const options = await setup(), client = connection(), hold = gate()
    options.provider.complete.mockImplementation(async (...args) => { await hold.promise; expect(args[1].aborted).toBe(false); return provider.complete(...args) })
    const first = observe(client, (transport) => listeningQuestions(fixtureInput(), { ...options, ...transport }))
    await vi.waitFor(() => expect(options.provider.complete).toHaveBeenCalledOnce())
    client.response.emit('close'); const before = client.events.length
    hold.release(); await first
    expect(client.events).toHaveLength(before)
    expect(client.response.end).not.toHaveBeenCalled()
    const late = connection()
    await observe(late, (transport) => listeningQuestions(fixtureInput(), { ...options, ...transport }))
    const result = late.events.at(-1).result
    expect(await readListeningQuestions(result.cacheKey, options)).toEqual(result)
    expect(options.provider.complete).toHaveBeenCalledOnce()
  })
  it('removes failed tasks so an explicit next request starts again', async () => {
    const options = await setup()
    options.provider.complete.mockRejectedValueOnce(new Error('self-authored failure'))
    await expect(listeningQuestions(fixtureInput(), options)).rejects.toThrow()
    const result = await listeningQuestions(fixtureInput(), options)
    expect(result.questions.length).toBeGreaterThan(0)
    expect(options.provider.complete).toHaveBeenCalledTimes(2)
    options.tasks.close()
    await expect(listeningQuestions(fixtureInput(), options)).rejects.toThrow('服务正在关闭')
  })
  it('shares retell work and writes feedback after a disconnected JSON request', async () => {
    const options = await setup(), questions = await listeningQuestions(fixtureInput(), options)
    const hold = gate(), model = { complete: vi.fn(async (...args) => { await hold.promise; expect(args[1].aborted).toBe(false); return retellConnection.complete(...args) }) }
    const input = { cacheKey: questions.cacheKey, text: retellText }, client = connection(false)
    const first = observe(client, (transport) => listeningRetell(input, { ...options, ...transport, connection: model }))
    await vi.waitFor(() => expect(model.complete).toHaveBeenCalledOnce())
    client.response.emit('close')
    const second = listeningRetell(input, { ...options, connection: model })
    hold.release(); await first
    const result = await second
    expect(model.complete).toHaveBeenCalledOnce()
    expect(client.response.end).not.toHaveBeenCalled()
    expect(await readListeningFeedback(retellKey(input.cacheKey, input.text), options)).toEqual(result)
    await listeningRetell(input, { ...options, connection: model })
    expect(model.complete).toHaveBeenCalledOnce()
  })
  it('aborts retell only when the service task registry closes and does not save partial feedback', async () => {
    const options = await setup(), questions = await listeningQuestions(fixtureInput(), options)
    const input = { cacheKey: questions.cacheKey, text: retellText }
    const model = { complete: vi.fn((_body, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })) }
    const pending = listeningRetell(input, { ...options, connection: model })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(model.complete).toHaveBeenCalledOnce())
    options.tasks.close(); await rejected
    await expect(readListeningFeedback(retellKey(input.cacheKey, input.text), options)).rejects.toMatchObject({ statusCode: 404 })
  })
  it('serves missing/invalid cache errors without a model and keeps the prompt copy exact', async () => {
    const options = await setup()
    await expect(readListeningQuestions('a'.repeat(64), options)).rejects.toMatchObject({ statusCode: 404 })
    await expect(readListeningQuestions('../outside', options)).rejects.toThrow('编号无效')
    expect(options.provider.complete).not.toHaveBeenCalled()
    expect(LISTENING_PROMPT_VERSION).toBe('listening-v2-2026-12-04.11')
    expect((await readFile(new URL('../docs/tasks/prompts/listening-questions.txt', import.meta.url), 'utf8'))).toBe(LISTENING_PROMPT)
  })
})
