import { open } from 'node:fs/promises'

// Authored process-lifecycle fixture. It never opens a private learning source.
let requests = 0
process.on('disconnect', () => process.exit(0))
process.on('message', async ({ id, operation, path }) => {
  requests += 1
  if (path.endsWith('/blocked.pdf')) {
    const blocked = Promise.all(Array.from({ length: 4 }, () => open(path, 'r')))
    process.send({ stage: 'opens-submitted' })
    await blocked
    return
  }
  if (path.endsWith('/crash.pdf')) { process.exit(7); return }
  process.send({ id, ok: true, result: operation === 'render' ? Buffer.from('test-image') : { pid: process.pid, requests } })
})
