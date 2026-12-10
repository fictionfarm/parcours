// No unit test may read the real Keychain: every module that calls /usr/bin/security goes through a
// stand-in that is not a test double here, so the guard must stop before calling it at all.
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
vi.mock('node:child_process', async (original) => {
  const actual = await original()
  const record = (...args) => { calls.push(args); throw new Error('the real security binary would run here') }
  const execFile = Object.assign(function execFile() { record(...arguments) }, { [promisify.custom]: async (...args) => record(...args) })
  const spawn = (...args) => record(...args)
  return { ...actual, execFile, spawn, default: { ...actual.default, execFile, spawn } }
})

describe('the Keychain under the test runner', () => {
  let saved
  beforeEach(() => { calls.length = 0; saved = process.env.DEEPSEEK_API_KEY; delete process.env.DEEPSEEK_API_KEY })
  afterEach(() => { if (saved === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = saved })

  it('is not read for DeepSeek, 划词翻译, Google Drive or a profile item', async () => {
    const { getDeepSeekCredential } = await import('./deepseek.mjs')
    const { getReadingCredential } = await import('./readingProvider.mjs')
    const { keychainTokenStore } = await import('./googleDrive.mjs')
    const { runSecurity } = await import('./profileKeychain.mjs')
    expect(await getDeepSeekCredential()).toBeNull()
    expect(await getReadingCredential()).toBeNull()
    await keychainTokenStore('/tmp/parcours-keychain-test').read().catch(() => undefined)
    expect(await runSecurity(['find-generic-password', '-s', 'x', '-w'])).toEqual({ code: 1, stdout: '' })
    expect(calls).toEqual([])
  })
})
