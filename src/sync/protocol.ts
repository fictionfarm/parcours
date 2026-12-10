import type { BackupPayload } from '@/types/domain'

export interface SyncEnvelope {
  revision: number
  modifiedAt: string
  payload: BackupPayload
}

export type SyncDirection = 'none' | 'pull' | 'push' | 'merge'

export interface SyncConflict {
  collection: keyof BackupPayload['data']
  id: string
}

export interface SyncMergeResult {
  payload: BackupPayload
  conflicts: SyncConflict[]
}

export interface SyncDecisionInput {
  localFingerprint: string
  localModifiedAt: string
  localHasData: boolean
  server: SyncEnvelope
  serverFingerprint: string
  serverHasData: boolean
  lastRevision?: number
  lastFingerprint?: string
}

export function backupFingerprint(payload: BackupPayload): string {
  // Swift dictionaries and JavaScript records need not serialize keys in the
  // same order. A formatting-only difference must never trigger re-import of
  // a snapshot captured before the learner's latest input.
  return canonicalJson(payload.data)
}

export function hasLearnerData(payload: BackupPayload): boolean {
  return Object.values(payload.data).some((collection) => collection.length > 0)
}

export function latestPayloadTimestamp(payload: BackupPayload): string {
  let latest = 0
  for (const collection of Object.values(payload.data)) {
    for (const record of collection as unknown as Array<Record<string, unknown>>) {
      for (const key of ['updatedAt', 'attemptedAt', 'createdAt']) {
        const value = record[key]
        if (typeof value !== 'string') continue
        const timestamp = Date.parse(value)
        if (Number.isFinite(timestamp)) latest = Math.max(latest, timestamp)
      }
    }
  }
  return new Date(latest || 0).toISOString()
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function recordMap(collection: unknown[]): Map<string, Record<string, unknown>> {
  return new Map(collection.flatMap((value) => {
    if (!value || typeof value !== 'object') return []
    const record = value as Record<string, unknown>
    return typeof record.id === 'string' ? [[record.id, record] as const] : []
  }))
}

function sameRecord(left?: Record<string, unknown>, right?: Record<string, unknown>): boolean {
  if (!left || !right) return left === right
  return canonicalJson(left) === canonicalJson(right)
}

export function mergeBackups(
  base: BackupPayload | undefined,
  local: BackupPayload,
  remote: BackupPayload,
): SyncMergeResult {
  const conflicts: SyncConflict[] = []
  const data = {} as BackupPayload['data']
  const collectionNames = Object.keys(local.data) as Array<keyof BackupPayload['data']>

  for (const collection of collectionNames) {
    const baseRecords = recordMap(base?.data[collection] ?? [])
    const localRecords = recordMap(local.data[collection])
    const remoteRecords = recordMap(remote.data[collection])
    const ids = [...new Set([...baseRecords.keys(), ...localRecords.keys(), ...remoteRecords.keys()])].sort()
    const merged: Array<Record<string, unknown>> = []

    for (const id of ids) {
      const previous = baseRecords.get(id)
      const localRecord = localRecords.get(id)
      const remoteRecord = remoteRecords.get(id)
      if (sameRecord(localRecord, remoteRecord)) {
        if (localRecord) merged.push(localRecord)
        continue
      }
      if (previous && sameRecord(localRecord, previous)) {
        if (remoteRecord) merged.push(remoteRecord)
        continue
      }
      if (previous && sameRecord(remoteRecord, previous)) {
        if (localRecord) merged.push(localRecord)
        continue
      }
      if (!previous && !localRecord && remoteRecord) {
        merged.push(remoteRecord)
        continue
      }
      if (!previous && localRecord && !remoteRecord) {
        merged.push(localRecord)
        continue
      }
      conflicts.push({ collection, id })
    }

    data[collection] = merged as never
  }

  return {
    payload: {
      schemaVersion: Math.max(local.schemaVersion, remote.schemaVersion),
      exportedAt: Date.parse(local.exportedAt) >= Date.parse(remote.exportedAt) ? local.exportedAt : remote.exportedAt,
      data,
    },
    conflicts,
  }
}

export function decideSyncDirection(input: SyncDecisionInput): SyncDirection {
  if (input.localFingerprint === input.serverFingerprint) return 'none'

  const hasHistory = input.lastFingerprint !== undefined && input.lastRevision !== undefined
  const localChanged = hasHistory
    ? input.localFingerprint !== input.lastFingerprint
    : input.localHasData
  const serverChanged = hasHistory
    ? input.server.revision !== input.lastRevision
    : input.serverHasData

  if (localChanged && !serverChanged) return 'push'
  if (!localChanged && serverChanged) return 'pull'
  if (!localChanged && !serverChanged) return 'pull'

  return 'merge'
}
