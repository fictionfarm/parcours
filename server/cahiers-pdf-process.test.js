import { fork, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { createCahiersPdfProcess } from './cahiers-pdf-process.mjs'

const roots = [], clients = [], children = []
afterEach(async () => {
  for (const client of clients.splice(0)) client.close()
  await Promise.all(children.splice(0).map((child) => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'close')
    child.kill('SIGKILL')
    return exited
  }))
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function fixtureClient(timeoutMs = 2_000) {
  const ownChildren = []
  const client = createCahiersPdfProcess({ timeoutMs, spawnChild: () => {
    const child = fork(join(process.cwd(), 'tests/fixtures/cahiers-pdf-process-worker.mjs'), [], {
      execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    ownChildren.push(child); children.push(child)
    return child
  } })
  clients.push(client)
  return { client, ownChildren }
}

it('reuses one child and its state, preserving binary render results over local IPC', async () => {
  const { client, ownChildren } = fixtureClient()
  const first = await client.request('identity', { path: '/fixture/ok.pdf' })
  const second = await client.request('extract', { path: '/fixture/ok.pdf' })
  expect(first.pid).not.toBe(process.pid)
  expect(second).toEqual({ pid: first.pid, requests: 2 })
  expect(ownChildren).toHaveLength(1)
  expect(await client.request('render', { path: '/fixture/ok.pdf' })).toEqual(Buffer.from('test-image'))
})

it('kills only its stalled child and recovers, while four blocked opens cannot starve parent file reads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'parcours-pdf-isolation-')); roots.push(root)
  const blocked = join(root, 'blocked.pdf'), local = join(root, 'local-notes.txt')
  execFileSync('/usr/bin/mkfifo', [blocked])
  await writeFile(local, 'Authored local notes')
  const { client, ownChildren } = fixtureClient(1_200)
  const pending = client.request('identity', { path: blocked })
  const rejected = expect(pending).rejects.toMatchObject({ code: 'PDF_READ_TIMEOUT' })
  const child = ownChildren[0], exited = once(child, 'close')
  const [message] = await once(child, 'message')
  expect(message.stage).toBe('opens-submitted')
  // The child has exhausted its own libuv pool with actual FIFO opens. The
  // parent's ordinary file read must still settle before the child deadline.
  expect(await readFile(local, 'utf8')).toBe('Authored local notes')
  expect(child.signalCode).toBeNull()
  await rejected
  const [, signal] = await exited
  expect(signal).toBe('SIGKILL')
  const recovered = await client.request('identity', { path: '/fixture/healthy.pdf' })
  expect(recovered.pid).not.toBe(child.pid)
  expect(ownChildren).toHaveLength(2)
})

it('rejects an unexpected child exit and creates a fresh child for the next read', async () => {
  const { client, ownChildren } = fixtureClient()
  await expect(client.request('extract', { path: '/fixture/crash.pdf' })).rejects.toThrow('已结束')
  const result = await client.request('identity', { path: '/fixture/healthy.pdf' })
  expect(result.pid).not.toBe(ownChildren[0].pid)
})

it('terminates the actual worker on IPC loss with four blocked opens and recreates it for the next read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'parcours-pdf-disconnect-')); roots.push(root)
  const blocked = join(root, 'blocked.pdf'), readable = join(root, 'identity.pdf')
  execFileSync('/usr/bin/mkfifo', [blocked])
  await writeFile(readable, 'Authored identity fixture')
  // A test-only driver parks real file workers after the production entry has
  // loaded. The disconnect handler under test is the actual worker's handler.
  const driver = join(root, 'disconnect-driver.mjs')
  await writeFile(driver, `import { open } from 'node:fs/promises';
    await import(${JSON.stringify(pathToFileURL(join(process.cwd(), 'server/cahiers-pdf-worker.mjs')).href)});
    let blocking = false;
    process.on('message', async (message) => {
      if (!message.testBlockPath) {
        if (blocking && message.operation === 'identity') process.send({ stage: 'read-submitted' });
        return;
      }
      blocking = true;
      const pending = Promise.all(Array.from({ length: 4 }, () => open(message.testBlockPath, 'r')));
      process.send({ stage: 'opens-submitted' });
      await pending;
    });
    process.send({ stage: 'worker-ready' });`)
  const ownChildren = []
  const client = createCahiersPdfProcess({ timeoutMs: 3_000, spawnChild: () => {
    const child = fork(driver, [], { execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    ownChildren.push(child); children.push(child)
    return child
  } }); clients.push(client)
  const initial = client.request('identity', { path: readable })
  const child = ownChildren[0]
  let watchdog, readyTimer, deadlineTriggered = false, stderr = ''
  child.stderr.on('data', (data) => { stderr += data })
  try {
    await Promise.race([initial, new Promise((_, reject) => {
      readyTimer = setTimeout(() => reject(new Error(`PDF worker did not start: ${stderr}`)), 2_000)
    })])
    clearTimeout(readyTimer)
    const opened = once(child, 'message')
    child.send({ testBlockPath: blocked })
    expect((await opened)[0].stage).toBe('opens-submitted')
    const submitted = once(child, 'message')
    const pending = client.request('identity', { path: readable })
    const rejected = expect(pending).rejects.toThrow('已结束')
    expect((await submitted)[0].stage).toBe('read-submitted')
    const exited = once(child, 'exit')
    // This watchdog only bounds a failed regression; it cannot count as the
    // successful self-termination being asserted below.
    watchdog = setTimeout(() => { deadlineTriggered = true; child.kill('SIGKILL') }, 2_000)
    child.disconnect()
    const [, signal] = await exited
    expect(deadlineTriggered).toBe(false)
    expect(signal).toBe('SIGKILL')
    await rejected
    expect((await client.request('identity', { path: readable })).sha256).toBe(createHash('sha256').update('Authored identity fixture').digest('hex'))
    expect(ownChildren).toHaveLength(2)
    expect(ownChildren[1].pid).not.toBe(child.pid)
  } finally {
    clearTimeout(readyTimer)
    clearTimeout(watchdog)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})

it('runs the actual PDF worker for source identity, text extraction and PNG rendering', async () => {
  const root = await mkdtemp(join(tmpdir(), 'parcours-pdf-worker-')); roots.push(root)
  const path = join(root, 'authored.pdf')
  const text = 'BT /F1 10 Tf 40 600 Td (Nous lisons ce texte ensemble.) Tj ET'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`]
  let pdf = '%PDF-1.4\n'; const offsets = [0]
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  await writeFile(path, pdf)
  const client = createCahiersPdfProcess({ spawnChild: () => {
    const child = fork(join(process.cwd(), 'server/cahiers-pdf-worker.mjs'), [], {
      execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    children.push(child); return child
  } }); clients.push(client)
  const identity = await client.request('identity', { path })
  expect(identity.sha256).toBe(createHash('sha256').update(pdf).digest('hex'))
  const article = { pages: [1], title: '', author: '' }
  const first = await client.request('extract', { path, article })
  expect(first.spreads[0].text).toBe('Nous lisons ce texte ensemble.')
  expect(await client.request('extract', { path, article })).toEqual(first)
  const image = await client.request('render', { path, pageNumber: 1, targetWidth: 320 })
  expect(Buffer.from(image).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  expect(children).toHaveLength(1)
  await expect(client.request('identity', { path: 'https://example.invalid/private.pdf' })).rejects.toThrow('路径无效')
})
