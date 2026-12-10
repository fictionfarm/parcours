// @vitest-environment node
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'

const moduleUrl = pathToFileURL(resolve('server/shutdownDeadline.mjs')).href

test('terminates only its still-parent server when graceful cleanup is blocked', async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { armShutdownDeadline } from ${JSON.stringify(moduleUrl)};
    armShutdownDeadline(0.15);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  `], { stdio: 'ignore' })
  try {
    const [code, signal] = await once(child, 'exit')
    expect(code).toBeNull()
    expect(signal).toBe('SIGKILL')
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }
}, 3_000)

test('allows normal exit and the orphan deadline process exits without signalling another PID', async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { armShutdownDeadline } from ${JSON.stringify(moduleUrl)};
    const watcher = armShutdownDeadline(0.15);
    process.stdout.write(String(watcher.pid), () => process.exit(0));
  `], { stdio: ['ignore', 'pipe', 'ignore'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  const [code, signal] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(signal).toBeNull()
  const watcherPid = Number(output)
  expect(watcherPid).toBeGreaterThan(1)
  await new Promise(resolve => setTimeout(resolve, 350))
  expect(() => process.kill(watcherPid, 0)).toThrow()
}, 3_000)
