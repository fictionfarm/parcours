// What 设置 says about DeepSeek after real use: the time of the last call that came back complete, and the kind of
// the last failure. Recorded from calls the learner already made (deepSeekFetch / readDeepSeekJson); nothing here
// sends a request. Only a time and a fixed kind are kept, never request text, replies or the key.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const DEEPSEEK_FAILURE_LABELS = {
  key: '密钥无效',
  quota: '额度用完',
  rate: '请求过于频繁',
  timeout: '等待超时',
  network: '连不上网络',
  server: 'DeepSeek 服务出错',
  other: '请求没有完成',
}

/** A fixed kind for an error from deepSeekFetch / readDeepSeekJson. */
export function deepSeekFailureKind(error) {
  const status = error?.statusCode
  if (status === 401 || status === 403) return 'key'
  if (status === 402) return 'quota'
  if (status === 429) return 'rate'
  if (error?.code === 'DEEPSEEK_TIMEOUT') return 'timeout'
  if (error?.code === 'DEEPSEEK_NETWORK') return 'network'
  if (typeof status === 'number' && status >= 500) return 'server'
  return 'other'
}

const WRITE_EVERY_MS = 60_000

/**
 * `file()` resolves to the JSON file's path (no `file`: memory only). Under the test runner the default keeps everything in memory,
 * so no test writes into a learner's folder.
 */
export function createDeepSeekHealth({ file, now = () => new Date() } = {}) {
  let state, loaded = false, lastWrite = 0, writing = Promise.resolve()
  const load = async () => {
    if (loaded) return
    loaded = true
    const path = await file?.()
    if (!path) return
    try {
      const saved = JSON.parse(await readFile(path, 'utf8'))
      // A call recorded while the file was being read wins over what the file says.
      state ??= {
        ...(typeof saved?.lastSuccessAt === 'string' ? { lastSuccessAt: saved.lastSuccessAt } : {}),
        ...(typeof saved?.lastFailureAt === 'string' && DEEPSEEK_FAILURE_LABELS[saved?.lastFailureKind] ? { lastFailureAt: saved.lastFailureAt, lastFailureKind: saved.lastFailureKind } : {}),
      }
    } catch { /* No record yet, or unreadable: start empty. */ }
  }
  const persist = (force) => {
    if (!file || (!force && Date.now() - lastWrite < WRITE_EVERY_MS)) return
    lastWrite = Date.now()
    const value = JSON.stringify(state)
    writing = writing.then(async () => {
      const path = await file()
      const partial = `${path}.${process.pid}.tmp`
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(partial, value, { mode: 0o600 })
      await rename(partial, path)
    }).catch(() => undefined)
  }
  return {
    success() {
      const changed = !state?.lastSuccessAt || (state.lastFailureAt && state.lastFailureAt > state.lastSuccessAt)
      state = { ...state, lastSuccessAt: now().toISOString() }
      // A success after a failure is shown as connected again; the failure kind stays only while it is newer.
      persist(Boolean(changed))
    },
    failure(error) {
      const kind = deepSeekFailureKind(error)
      const changed = state?.lastFailureKind !== kind
      state = { ...state, lastFailureAt: now().toISOString(), lastFailureKind: kind }
      persist(changed)
    },
    async read() {
      await load()
      return { ...state }
    },
    flush: () => writing,
  }
}

const defaultFile = async () => {
  const { learnDirectory } = await import('./learn.mjs')
  return join(learnDirectory(), 'ai-status', 'deepseek.json')
}
const health = createDeepSeekHealth(process.env.VITEST ? {} : { file: defaultFile })

export const recordDeepSeekSuccess = () => health.success()
export const recordDeepSeekFailure = (error) => health.failure(error)
export const deepSeekHealth = () => health.read()

const shortTime = (iso) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The status line for a key that is present. `health` is what deepSeekHealth() read. */
export function deepSeekHealthMessage(health, untested) {
  const success = health?.lastSuccessAt, failure = health?.lastFailureAt
  const failedLast = failure && (!success || failure > success)
  if (failedLast) {
    const label = DEEPSEEK_FAILURE_LABELS[health.lastFailureKind] ?? DEEPSEEK_FAILURE_LABELS.other
    return `最近一次调用失败（${label}，${shortTime(failure)}）${success ? `；上次成功 ${shortTime(success)}` : ''}。`
  }
  if (success) return `已连通 · 最近一次成功 ${shortTime(success)}。`
  return untested
}
