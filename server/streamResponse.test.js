import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pipeToResponse } from './streamResponse.mjs'
import { streamFile } from './edito.mjs'

const cleanups = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })
async function serve(handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }))
  return `http://127.0.0.1:${server.address().port}`
}
const fetchBody = (url) => new Promise((resolve) => {
  get(url, (response) => {
    const chunks = []
    response.on('data', (chunk) => chunks.push(chunk))
    response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8'), aborted: false }))
    response.on('error', () => resolve({ status: response.statusCode, aborted: true }))
    response.on('aborted', () => resolve({ status: response.statusCode, aborted: true }))
  }).on('error', () => resolve({ aborted: true }))
})

describe('file responses', () => {
  it('serves an authored file and ends a failed read without an uncaught error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'parcours-stream-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'note.txt'), 'Texte inventé, déjà lu.')
    mkdirSync(join(dir, 'not-a-file'))
    const done = []
    const base = await serve((request, response) => {
      const path = join(dir, request.url.slice(1))
      done.push(streamFile(request, response, path, 'text/plain; charset=utf-8'))
    })
    expect(await fetchBody(`${base}/note.txt`)).toMatchObject({ status: 200, body: 'Texte inventé, déjà lu.' })
    // Reading a directory fails after the headers are sent (EISDIR): the request must end, the server must stay up.
    expect(await fetchBody(`${base}/not-a-file`)).toMatchObject({ aborted: true })
    await Promise.all(done)
    expect(await fetchBody(`${base}/note.txt`)).toMatchObject({ status: 200 })
  })
  it('closes the source when the response goes away, and logs real read errors only', async () => {
    const log = vi.fn()
    const source = new Readable({ read() {} }), response = new PassThrough()
    const piped = pipeToResponse(source, response, { log })
    response.destroy()
    await piped
    expect(source.destroyed).toBe(true)
    expect(log).not.toHaveBeenCalled()
    const failing = new Readable({ read() { this.destroy(Object.assign(new Error('自编读错误'), { code: 'EIO' })) } }), sink = new PassThrough()
    await pipeToResponse(failing, sink, { log })
    expect(sink.destroyed).toBe(true)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('EIO'))
  })
})
