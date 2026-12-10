import { fork } from 'node:child_process'

const workerUrl = new URL('./cahiers-pdf-worker.mjs', import.meta.url)
const failed = (message, code = 'EXTRACTION_UNAVAILABLE') => Object.assign(new Error(message), { code })

// Trusted server-side callers only. A process, unlike worker_threads, owns a
// separate libuv pool, so a private-file open cannot starve the HTTP server.
export function createCahiersPdfProcess({ timeoutMs = 10_000, spawnChild = () => fork(workerUrl, [], {
  execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
}) } = {}) {
  let current, nextId = 0

  function rejectPending(entry, error) {
    for (const item of entry.pending.values()) { clearTimeout(item.timer); item.reject(error) }
    entry.pending.clear()
  }

  function stop(entry, error) {
    if (entry.retiring) return
    entry.retiring = true
    rejectPending(entry, error)
    // Do not wait for PDF.js cleanup: it may itself await the blocked open.
    entry.child.kill('SIGKILL')
  }

  function start() {
    if (current?.retiring) throw failed('上次原刊读取仍在结束，请稍后重试。')
    if (current) return current
    const child = spawnChild()
    const entry = { child, pending: new Map(), retiring: false }
    current = entry
    child.unref()
    child.channel?.unref()
    child.on('message', (message) => {
      if (entry.retiring || !message || !Number.isSafeInteger(message.id)) return
      const item = entry.pending.get(message.id)
      if (!item) return
      if (message.ok !== true && message.ok !== false) {
        stop(entry, failed('原刊读取进程返回了无效结果。'))
        return
      }
      entry.pending.delete(message.id)
      clearTimeout(item.timer)
      if (message.ok) item.resolve(message.result)
      else item.reject(failed(message.error?.message || '原刊读取失败，请重试。', message.error?.code))
    })
    child.on('error', () => stop(entry, failed('原刊读取进程无法启动，请重试。')))
    const finished = () => {
      entry.retiring = true
      rejectPending(entry, failed('原刊读取进程已结束，请重试。'))
      if (current === entry) current = undefined
    }
    // IPC may already be disconnected, so 'close' alone is not a reliable
    // lifecycle boundary. Keep it only for spawn failures without an 'exit'.
    child.on('exit', finished)
    child.on('close', finished)
    return entry
  }

  return {
    request(operation, payload) {
      return new Promise((resolve, reject) => {
        let entry
        try { entry = start() } catch (error) { reject(error); return }
        const id = ++nextId
        const timer = setTimeout(() => stop(entry, failed('原刊读取超时，请检查本机文件后重试。', 'PDF_READ_TIMEOUT')), timeoutMs)
        entry.pending.set(id, { resolve, reject, timer })
        try {
          entry.child.send({ id, operation, ...payload }, (error) => {
            if (error) stop(entry, failed('无法连接原刊读取进程，请重试。'))
          })
        } catch { stop(entry, failed('无法连接原刊读取进程，请重试。')) }
      })
    },
    close() { if (current) stop(current, failed('原刊读取已取消。')) },
  }
}

let shared
export function requestCahiersPdf(operation, payload) {
  if (!shared) {
    shared = createCahiersPdfProcess()
    process.once('exit', () => shared.close())
  }
  return shared.request(operation, payload)
}
