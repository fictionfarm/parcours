// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDeepSeekHealth, deepSeekFailureKind, deepSeekHealth, deepSeekHealthMessage } from './deepseekHealth.mjs'
import { readDeepSeekJson } from './deepseek.mjs'
import { readingProviderStatus } from './readingProvider.mjs'

const roots = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
// Local times, so the expected MM-DD HH:mm does not depend on the machine's time zone.
const at = (month, day, hour, minute) => new Date(2026, month - 1, day, hour, minute)
const UNTESTED = '已找到密钥；还没有成功调用过，联网和额度尚未验证。'

describe('DeepSeek status from calls already made', () => {
  it('classifies failures into fixed kinds', () => {
    expect([401, 403, 402, 429, 500, 503, 400].map((statusCode) => deepSeekFailureKind({ statusCode })))
      .toEqual(['key', 'key', 'quota', 'rate', 'server', 'server', 'other'])
    expect(deepSeekFailureKind({ code: 'DEEPSEEK_TIMEOUT', statusCode: 504 })).toBe('timeout')
    expect(deepSeekFailureKind({ code: 'DEEPSEEK_NETWORK' })).toBe('network')
    expect(deepSeekFailureKind(new Error('?'))).toBe('other')
  })

  it('says connected after a success, the failure kind while it is newest, and connected again after a later success', async () => {
    let clock = at(12, 3, 9, 5)
    const health = createDeepSeekHealth({ now: () => clock })
    expect(deepSeekHealthMessage(await health.read(), UNTESTED)).toBe(UNTESTED)
    health.success()
    expect(deepSeekHealthMessage(await health.read(), UNTESTED)).toBe('已连通 · 最近一次成功 12-03 09:05。')
    clock = at(12, 3, 10, 30); health.failure({ statusCode: 402 })
    expect(deepSeekHealthMessage(await health.read(), UNTESTED)).toBe('最近一次调用失败（额度用完，12-03 10:30）；上次成功 12-03 09:05。')
    clock = at(12, 3, 11, 0); health.success()
    expect(deepSeekHealthMessage(await health.read(), UNTESTED)).toBe('已连通 · 最近一次成功 12-03 11:00。')
    const failedOnly = createDeepSeekHealth({ now: () => clock }); failedOnly.failure({ code: 'DEEPSEEK_TIMEOUT' })
    expect(deepSeekHealthMessage(await failedOnly.read(), UNTESTED)).toBe('最近一次调用失败（等待超时，12-03 11:00）。')
  })

  it('keeps only times and a kind on disk, and reads them back after a restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'deepseek-health-test-')); roots.push(root)
    const file = async () => join(root, 'ai-status', 'deepseek.json')
    const first = createDeepSeekHealth({ file, now: () => at(12, 3, 9, 5) })
    first.success(); first.failure({ statusCode: 429, message: 'secret request text' }); await first.flush()
    const saved = JSON.parse(await readFile(await file(), 'utf8'))
    expect(Object.keys(saved).sort()).toEqual(['lastFailureAt', 'lastFailureKind', 'lastSuccessAt'])
    expect(saved.lastFailureKind).toBe('rate')
    expect(await createDeepSeekHealth({ file }).read()).toEqual(saved)
  })

  it('records the real reply path: a complete JSON reply is a success, an unreadable one a failure', async () => {
    const reply = (json) => ({ json })
    await readDeepSeekJson(reply(async () => ({ choices: [] })))
    expect((await deepSeekHealth()).lastSuccessAt).toBeTruthy()
    await expect(readDeepSeekJson(reply(async () => { throw new SyntaxError('bad') }))).rejects.toThrow()
    const health = await deepSeekHealth()
    expect(health.lastFailureKind).toBeTruthy()
    expect(health.lastFailureAt >= health.lastSuccessAt).toBe(true)
  })

  it('settings status uses the record and sends nothing', async () => {
    const health = async () => ({ lastSuccessAt: at(12, 3, 9, 5).toISOString() })
    expect(await readingProviderStatus({ getCredential: async () => ({ key: 'not-a-real-key' }), health }))
      .toMatchObject({ configured: true, message: '已连通 · 最近一次成功 12-03 09:05。' })
    expect((await readingProviderStatus({ getCredential: async () => undefined, health })).message).toBe('没有找到 DeepSeek 密钥，暂时不能翻译或讲解。')
  })
})
