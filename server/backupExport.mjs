// 设置 › 导出一份备份 while nothing writes, and one export or restore at a time.
//
// The maintenance lock is taken synchronously, before any await, by the export and by the restore's
// preview and confirm (index.mjs): two of them can never overlap. From the moment the export starts, new
// writes are refused (exporting(), 503 in index.mjs), as a restore's confirm does; then it takes the same
// pause a restore uses (index.mjs's quiesceWrites): 书库 is paused and the requests still writing are
// waited for, each wait bounded. Once they are over the zip is written; until it is written or has failed
// writes stay refused.
import { LearnFolderError } from './learnFolder.mjs'

export function createMaintenanceLock() {
  let holder
  return {
    /** 'export' or 'restore' while one holds the lock. */
    holder: () => holder,
    /** Takes the lock now or throws (409); the returned release() may be called more than once. */
    acquire(kind) {
      if (holder) throw new LearnFolderError(holder === 'export' ? '正在导出备份，请稍后再试。' : '正在从备份恢复，请稍后再试。', 409)
      holder = kind
      let released = false
      return () => { if (!released) { released = true; holder = undefined } }
    },
  }
}

/**
 * `quiesce()` pauses background work, waits (bounded) for writes under way and returns resume(); it throws
 * to cancel (nothing is zipped then).
 */
export function createPausedExport({ exportBackup, quiesce }) {
  let blocked = false
  return {
    /** From the moment the export starts until the zip is written (or has failed). */
    exporting: () => blocked,
    async run() {
      let resume
      blocked = true
      try {
        resume = await quiesce()
        return await exportBackup()
      } finally {
        blocked = false
        resume?.()
      }
    },
  }
}
