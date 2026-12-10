import { appendFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const TRACE_WRITE_LIMIT_MS = 100

/** Explicit local review runs only. Never records a connection or credential. */
export function exerciseReviewTrace(directory = process.env.PARCOURS_EXERCISE_REVIEW_TRACE_DIR) {
  if (!directory) return async () => {}
  const file = join(directory, `exercise-review-${randomUUID()}.jsonl`)
  const queue = []
  let active
  let disabled = false
  let sequence = 0
  const finish = (job) => {
    clearTimeout(job.timer)
    job.resolve()
  }
  const disable = () => {
    disabled = true
    if (active) {
      active.controller.abort()
      finish(active)
      active = undefined
    }
    for (const job of queue.splice(0)) finish(job)
  }
  const drain = async () => {
    if (disabled || active || !queue.length) return
    const job = queue.shift()
    active = job
    try {
      await appendFile(file, job.line, { mode: 0o600, signal: job.controller.signal })
    } catch { disable() }
    finally {
      if (active === job) {
        active = undefined
        finish(job)
        void drain()
      }
    }
  }
  return async (event) => {
    if (disabled) return
    let line
    try {
      line = JSON.stringify({ ...event, observedAt: new Date().toISOString(), traceSequence: ++sequence }) + '\n'
    } catch { disable(); return }
    // Include queue time in the limit. A stalled diagnostic must not delay
    // exercise acceptance; stop this trace and release all queued callers.
    await new Promise((resolve) => {
      const job = { line, resolve, controller: new AbortController(), timer: setTimeout(disable, TRACE_WRITE_LIMIT_MS) }
      queue.push(job)
      void drain()
    })
  }
}
