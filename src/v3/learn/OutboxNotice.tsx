import type { OutboxState } from './outbox'

/** What the record queue (outbox.ts) still holds, in the shell's save-status style; nothing when all is saved. */
export function OutboxNotice({ state, hideWaiting, retry, discard }: { state?: OutboxState; hideWaiting?: boolean; retry?: () => void; discard?: () => void }) {
  if (!state) return null
  // A record on its first way out says nothing: the line is for one whose send has failed (or that waits behind such a one).
  const waiting = state.stuck || (state.retrying ?? state.waiting) ? state.waiting : 0
  const lines: string[] = []
  if (state.stuck) lines.push(`有 ${state.stuck} 条记录多次没存上，已停止自动重试，可以现在重试。`)
  if (waiting && !hideWaiting) lines.push(state.stuck ? `后面还有 ${waiting} 条记录排着，现在重试会按顺序一起发。` : `有 ${waiting} 条记录还没存上，会自动重试。`)
  if (state.rejected.length) lines.push(`有 ${state.rejected.length} 条记录被拒收：${state.rejected[0].rejected}`)
  if (state.foreign) lines.push(`有 ${state.foreign} 条未存上的记录属于另一个学习记录文件夹（比如恢复备份之前的），没有自动发送，仍留在本机。`)
  if (state.full) lines.push('待存的记录已满，新记录暂时存不进来，请先现在重试。')
  if (state.storageFailed) lines.push('本机暂存写不进去，没存上的记录只留在这个窗口里，关掉或刷新会丢失。')
  if (!lines.length) return null
  return <div className="error3" role="status">
    {lines.map((line) => <p key={line}>{line}</p>)}
    {(waiting > 0 || state.stuck > 0) && <button className="btn3" type="button" onClick={() => retry?.()}>现在重试</button>}
    {state.rejected.length > 0 && <button className="btn3 quiet" type="button" onClick={() => discard?.()}>放弃被拒收的记录</button>}
  </div>
}
