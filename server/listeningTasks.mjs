/** App-lifetime jobs. HTTP connections only observe them; only shutdown cancels them. */
export function createListeningTasks() {
  const running = new Map()
  let closed = false
  return {
    async run(key, work, onProgress) {
      if (closed) throw new Error('服务正在关闭，请重新打开应用。')
      let task = running.get(key)
      const existing = Boolean(task)
      if (!task) {
        const controller = new AbortController(), startedAt = Date.now()
        task = { controller, listeners: new Set(), progress: { stage: 'preparing', startedAt } }
        running.set(key, task)
        const current = task
        current.promise = Promise.resolve().then(() => {
          controller.signal.throwIfAborted()
          return work({ signal: controller.signal, onProgress: (progress) => {
            current.progress = { ...progress, startedAt }
            for (const listener of current.listeners) listener(current.progress)
          } })
        }).finally(() => { running.delete(key) })
      }
      if (onProgress) { task.listeners.add(onProgress); if (existing) onProgress(task.progress) }
      try { return await task.promise }
      finally { if (onProgress) task.listeners.delete(onProgress) }
    },
    close() { closed = true; for (const task of running.values()) task.controller.abort() },
  }
}

export const listeningTasks = createListeningTasks()
