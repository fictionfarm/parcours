import Dexie, { type Table } from 'dexie'
import { validateBackup } from '@/db/backup'
import type { BackupPayload } from '@/types/domain'

/**
 * The three-way merge base of the archive sync: the last archive both sides agreed on.
 *
 * It used to live in localStorage, which holds about 5 MB; a larger archive made setItem throw, the
 * base was dropped, and merges ran without one (deleted records came back). IndexedDB has no such
 * limit. It is a separate small database, so importBackup (which clears every archive table) and
 * exportBackup never touch it.
 */
export interface MergeBaseStore {
  read(): Promise<BackupPayload | undefined>
  write(payload: BackupPayload): Promise<void>
  clear(): Promise<void>
}

/** Where earlier versions kept the base; read once, moved to IndexedDB, then removed. */
export const LEGACY_LAST_PAYLOAD_KEY = 'parcours.sync.lastPayload'
const ENTRY_KEY = 'lastPayload'

class MergeBaseDatabase extends Dexie {
  entries!: Table<{ key: string; payload: unknown }, string>

  constructor(name: string) {
    super(name)
    this.version(1).stores({ entries: 'key' })
  }
}

function legacyPayload(): BackupPayload | undefined {
  let raw: string | null
  try { raw = window.localStorage.getItem(LEGACY_LAST_PAYLOAD_KEY) } catch { return undefined }
  if (!raw) return undefined
  try {
    return validateBackup(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function removeLegacy() {
  try { window.localStorage.removeItem(LEGACY_LAST_PAYLOAD_KEY) } catch { /* storage unavailable */ }
}

export function indexedDBMergeBaseStore(name = 'parcours-sync-base'): MergeBaseStore {
  let database: MergeBaseDatabase | undefined
  const open = () => database ??= new MergeBaseDatabase(name)
  return {
    async read() {
      const entry = await open().entries.get(ENTRY_KEY)
      if (entry) {
        try {
          return validateBackup(entry.payload)
        } catch {
          await open().entries.delete(ENTRY_KEY)
          return undefined
        }
      }
      const legacy = legacyPayload()
      if (legacy) await open().entries.put({ key: ENTRY_KEY, payload: legacy })
      removeLegacy()
      return legacy
    },
    async write(payload) {
      await open().entries.put({ key: ENTRY_KEY, payload })
      removeLegacy()
    },
    async clear() {
      await open().entries.delete(ENTRY_KEY)
      removeLegacy()
    },
  }
}
