import { db, type ParcoursDatabase } from '@/db/db'
import { errorRetestRoundKey } from '@/lib/errorRetestContext'
import type { ErrorRetestDraft } from '@/types/domain'

let writes: Promise<unknown> = Promise.resolve()

export async function flushErrorRetestDraftWrites(): Promise<void> {
  let pending: Promise<unknown>
  do { pending = writes; await pending } while (pending !== writes)
}

export function saveErrorRetestDraft(errorId: string, draft: ErrorRetestDraft, database: ParcoursDatabase = db): Promise<void> {
  const next = writes.catch(() => undefined).then(() => database.transaction('rw', database.errors, async () => {
    const entry = await database.errors.get(errorId)
    if (!entry || entry.status !== 'pending' || errorRetestRoundKey(entry) !== draft.roundKey) throw new Error('这轮复测已结束或安排已改变，请重新打开错误记录。')
    await database.errors.update(errorId, { retestDraft: draft, updatedAt: draft.updatedAt })
  }))
  writes = next
  return next
}

export function clearErrorRetestDraft(errorId: string, roundKey: string, database: ParcoursDatabase = db): Promise<void> {
  const next = writes.catch(() => undefined).then(() => database.transaction('rw', database.errors, async () => {
    const entry = await database.errors.get(errorId)
    if (!entry || errorRetestRoundKey(entry) !== roundKey) return
    await database.errors.update(errorId, { retestDraft: undefined, updatedAt: new Date().toISOString() })
  }))
  writes = next
  return next
}
