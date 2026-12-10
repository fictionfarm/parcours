// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SpeechProcess } from './speechProcess.mjs'

const clients = []
const program = `
const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const {id,text} = JSON.parse(line);
  if (text === 'stall') return;
  if (text === 'bad-json') { process.stdout.write('not json\\n'); return; }
  if (text === 'crash') { process.exit(2); return; }
  setTimeout(() => process.stdout.write(JSON.stringify({id,wave:process.pid+':'+text})+'\\n'), text === 'slow' ? 80 : 0);
});`
function client(options = {}) {
  const c = new SpeechProcess({ command: process.execPath, args: ['-e', program], timeoutMs: 5000, ...options })
  clients.push(c)
  return c
}
afterEach(async () => { await Promise.all(clients.splice(0).map(c => c.close())) })

describe('offline speech process lifecycle', () => {
  it('serializes requests on a reusable worker without blocking the host', async () => {
    const c = client()
    const a = c.generate('slow', 1), b = c.generate('second', 1)
    const first = await a, second = await b
    expect(first.split(':')[0]).toBe(second.split(':')[0])
    expect(first).toMatch(/:slow$/)
    expect(second).toMatch(/:second$/)
  })

  it('aborts active synthesis and waits for that worker to exit before restarting', async () => {
    const c = client(), controller = new AbortController()
    const pending = c.generate('stall', 1, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(c.child?.pid).toBeGreaterThan(0))
    const oldPid = c.child.pid
    controller.abort()
    await rejected
    const next = await c.generate('next', 1)
    expect(Number(next.split(':')[0])).not.toBe(oldPid)
    expect(() => process.kill(oldPid, 0)).toThrow()
  })

  it('never submits an already cancelled queued request', async () => {
    const c = client(), controller = new AbortController()
    const first = c.generate('slow', 1)
    const queued = c.generate('crash', 1, controller.signal)
    const rejected = expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    const value = await first
    await rejected
    expect((await c.generate('next', 1)).split(':')[0]).toBe(value.split(':')[0])
  })

  it.each(['bad-json', 'crash'])('recovers from a %s worker without accepting its output', async text => {
    const c = client()
    await expect(c.generate(text, 1)).rejects.toThrow(/语音/)
    expect(await c.generate('next', 1)).toMatch(/:next$/)
  })

  it('terminates timed-out computation and lets a later request recover', async () => {
    const c = client({ timeoutMs: 300 })
    await expect(c.generate('stall', 1)).rejects.toThrow(/超时/)
    expect(await c.generate('next', 1)).toMatch(/:next$/)
  })

  it('handles a missing executable without leaving cleanup pending', async () => {
    const c = client({ command: '/missing/parcours-speech-python' })
    await expect(c.generate('hello', 1)).rejects.toThrow(/无法启动/)
    await c.close()
    await expect(c.generate('again', 1)).rejects.toThrow(/关闭/)
  })

  it('rejects instead of crashing when the worker exits before reading its input (EPIPE)', async () => {
    const c = client({ args: ['-e', 'process.exit(0)'] })
    // Far above a pipe buffer, so the write fails with EPIPE after the worker is gone.
    await expect(c.generate('Phrase inventée. '.repeat(200_000), 1)).rejects.toThrow()
  })
})

