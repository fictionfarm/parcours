import { spawn } from 'node:child_process'

// A single GPU worker prevents concurrent requests changing the random seed
// or sharing inference state. An aborted worker exits before its replacement.
export class SpeechProcess {
  constructor({ command, args, env, spawnProcess = spawn, timeoutMs = 90_000, idleMs = 120_000 }) {
    Object.assign(this, { command, args, env, spawnProcess, timeoutMs, idleMs })
    this.tail = Promise.resolve()
    this.closing = Promise.resolve()
    this.queued = 0
    this.sequence = 0
  }

  generate(text, speed, signal) {
    signal?.throwIfAborted()
    if (this.closed) return Promise.reject(new Error('语音服务已关闭。'))
    if (this.queued >= 8) return Promise.reject(new Error('等待朗读的内容过多，请稍后重试。'))
    this.queued += 1
    const result = this.tail.then(async () => {
      await this.closing
      signal?.throwIfAborted()
      if (this.closed) throw new Error('语音服务已关闭。')
      return this.request(text, speed, signal)
    }).finally(() => { this.queued -= 1 })
    this.tail = result.catch(() => undefined)
    return result
  }

  start() {
    if (this.child) return this.child
    const child = this.spawnProcess(this.command, this.args, { env: this.env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      if (child !== this.child) return
      output += chunk
      if (output.length > 10_000_000) { this.stop(new Error('语音输出超过允许大小。')); return }
      for (let end; (end = output.indexOf('\n')) >= 0;) {
        const line = output.slice(0, end); output = output.slice(end + 1)
        try {
          const message = JSON.parse(line)
          if (!this.pending || message.id !== this.pending.id) throw new Error('invalid response')
          this.finish(message.error ? new Error('本次朗读未能完整生成，请重试或分成较短的句子。') : null, message.wave)
        } catch { this.stop(new Error('语音服务返回了无效结果。')); return }
      }
    })
    // Drain diagnostics without logging private text or library prompts.
    child.stderr.on('data', () => {})
    // EPIPE from a worker that died mid-write: the write callback and 'exit' already settle the request.
    child.stdin.on('error', () => {})
    child.on('error', () => {
      if (child === this.child) this.stop(new Error('离线语音运行环境无法启动。'))
    })
    child.on('exit', () => {
      if (child !== this.child) return
      this.child = undefined
      this.finish(new Error('离线语音服务意外退出，请重试。'))
    })
    return child
  }

  request(text, speed, signal) {
    clearTimeout(this.idleTimer)
    return new Promise((resolve, reject) => {
      const id = ++this.sequence
      const abort = () => this.stop(signal.reason ?? new DOMException('朗读已取消。', 'AbortError'))
      const timer = setTimeout(() => this.stop(new Error('本机朗读生成超时，请重试。')), this.timeoutMs)
      this.pending = { id, resolve, reject, timer, signal, abort }
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) { abort(); return }
      try {
        this.start().stdin.write(`${JSON.stringify({ id, text, speed })}\n`, error => {
          if (error && this.pending?.id === id) this.stop(new Error('无法向本机语音服务提交朗读。'))
        })
      } catch { this.stop(new Error('离线语音运行环境无法启动。')) }
    })
  }

  finish(error, value) {
    const pending = this.pending
    if (!pending) return
    this.pending = undefined
    clearTimeout(pending.timer)
    pending.signal?.removeEventListener('abort', pending.abort)
    if (error) pending.reject(error)
    else pending.resolve(value)
    this.idleTimer = setTimeout(() => this.stop(), this.idleMs)
    this.idleTimer.unref?.()
  }

  stop(error = new Error('朗读已停止。')) {
    this.finish(error)
    clearTimeout(this.idleTimer)
    const child = this.child
    this.child = undefined
    if (!child) return this.closing
    this.closing = new Promise(resolve => {
      const force = setTimeout(() => child.kill('SIGKILL'), 1500)
      force.unref?.()
      child.once('exit', () => { clearTimeout(force); resolve() })
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) { clearTimeout(force); resolve(); return }
      child.kill('SIGTERM')
    })
    return this.closing
  }

  close() {
    this.closed = true
    return this.stop(new Error('语音服务已关闭。'))
  }
}
