import { spawn } from 'node:child_process'

// A worker thread also stops during process.exit(), before libuv has joined
// pending file workers. This separate process survives that cleanup deadlock.
// Its own parent identity prevents it from signalling a reused server PID.
const deadlineScript = `
target_pid="$1"
/bin/sleep "$2" || exit 0
set -- $(/bin/ps -p "$$" -o ppid=)
if [ "$#" -eq 1 ] && [ "$1" = "$target_pid" ]; then
  kill -KILL "$target_pid"
fi
`

export function armShutdownDeadline(seconds = 3) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 10) throw new Error('无效的退出清理期限。')
  const watcher = spawn('/bin/sh', ['-c', deadlineScript, 'parcours-exit-deadline', String(process.pid), String(seconds)], {
    detached: true, stdio: 'ignore',
  })
  watcher.on('error', () => undefined)
  watcher.unref()
  return watcher
}
