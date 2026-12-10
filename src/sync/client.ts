import { clearStudyNavigationState } from '@/lib/studyNavigationStorage'
import { exportBackup, importBackup, validateBackup } from '@/db/backup'
import { isMacApp } from '@/lib/platform'
import { ensureEvidenceBackfill } from '@/lib/learningEvidence'
import { ensureDiagnosticTaskSchedule, ensureLearnerPath } from '@/db/seed'
import { backupFingerprint, decideSyncDirection, hasLearnerData, latestPayloadTimestamp, mergeBackups, type SyncEnvelope } from '@/sync/protocol'
import { DEFAULT_SYNC_PORT, parseSyncPort, syncAPIURL } from '@/sync/runtimeConfig'
import { indexedDBMergeBaseStore, type MergeBaseStore } from '@/sync/mergeBase'
import type { BackupPayload } from '@/types/domain'

export type SyncPhase = 'connecting' | 'syncing' | 'synced' | 'offline' | 'error'

export interface SyncStatus {
  phase: SyncPhase
  label: string
  detail: string
  revision?: number
  lastSyncedAt?: string
}

const SYNC_TOKEN_KEY = 'parcours.sync.authorizationToken'
const SYNC_PORT_KEY = 'parcours.sync.port'
const LAST_REVISION_KEY = 'parcours.sync.lastRevision'
const LAST_FINGERPRINT_KEY = 'parcours.sync.lastFingerprint'
const LOCAL_MODIFIED_AT_KEY = 'parcours.sync.localModifiedAt'

function resolveSyncConfiguration(): { token?: string; port: number } {
  const url = new URL(window.location.href)
  const fromURL = url.searchParams.get('syncToken')
  const portFromURL = parseSyncPort(url.searchParams.get('syncPort'))
  if (fromURL && fromURL.length >= 32) {
    window.sessionStorage.setItem(SYNC_TOKEN_KEY, fromURL)
  }
  if (portFromURL) window.sessionStorage.setItem(SYNC_PORT_KEY, String(portFromURL))
  if (fromURL || portFromURL) {
    url.searchParams.delete('syncToken')
    url.searchParams.delete('syncPort')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const stored = window.sessionStorage.getItem(SYNC_TOKEN_KEY)
  return {
    token: fromURL && fromURL.length >= 32 ? fromURL : stored && stored.length >= 32 ? stored : undefined,
    port: portFromURL ?? parseSyncPort(window.sessionStorage.getItem(SYNC_PORT_KEY)) ?? DEFAULT_SYNC_PORT,
  }
}

const syncConfiguration = resolveSyncConfiguration()
const SYNC_TOKEN = syncConfiguration.token
const API_URL = syncAPIURL(window.location.port, syncConfiguration.port)

function storedNumber(key: string): number | undefined {
  const value = Number(window.localStorage.getItem(key))
  return Number.isInteger(value) && value > 0 ? value : undefined
}

function newerTimestamp(left: string | null, right: string): string {
  if (!left) return right
  return Date.parse(left) > Date.parse(right) ? left : right
}

/** IndexedDB changed between the sync's export and the moment the remote archive would replace it. */
class LocalChangedDuringSync extends Error {
  constructor() {
    super('本地档案在同步期间又有新的修改，本轮没有覆盖本地，已稍后重试。')
    this.name = 'LocalChangedDuringSync'
  }
}

const MAX_SYNC_ROUNDS = 3

function conflictMessage(conflicts: ReturnType<typeof mergeBackups>['conflicts']): string {
  const sample = conflicts
    .slice(0, 3)
    .map(({ collection, id }) => `${collection}/${id}`)
    .join('、')
  return `检测到 ${conflicts.length} 条同一记录的并发修改（${sample}）。为防止丢失数据，同步已暂停；请先从设置页分别导出两端档案后再处理。`
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeout = 2_000): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

function parseEnvelope(raw: unknown): SyncEnvelope {
  if (!raw || typeof raw !== 'object') throw new Error('同步服务返回了无效响应')
  const candidate = raw as Partial<SyncEnvelope>
  if (!Number.isInteger(candidate.revision) || (candidate.revision ?? 0) < 1 || typeof candidate.modifiedAt !== 'string') {
    throw new Error('同步服务缺少有效修订信息')
  }
  return {
    revision: candidate.revision as number,
    modifiedAt: candidate.modifiedAt,
    payload: validateBackup(candidate.payload),
  }
}

export interface LocalSyncClientOptions {
  token?: string
  apiURL: string
  macRuntime: boolean
  /** The three-way merge base; IndexedDB by default. */
  mergeBase?: MergeBaseStore
}

export class LocalSyncClient {
  private status: SyncStatus = {
    phase: 'connecting',
    label: '正在连接',
    detail: '正在寻找本机同步服务…',
  }
  private listeners = new Set<() => void>()
  private timer?: number
  private started = false
  private inFlight?: Promise<void>
  private observedFingerprint?: string
  private applyingRemote = false
  private readonly mergeBase: MergeBaseStore

  constructor(
    private readonly options: LocalSyncClientOptions = {
      token: SYNC_TOKEN,
      apiURL: API_URL,
      macRuntime: isMacApp,
    },
  ) {
    this.mergeBase = options.mergeBase ?? indexedDBMergeBaseStore()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.status

  start(): void {
    if (this.started) return
    this.started = true
    if (!this.options.token) {
      this.publish({
        phase: 'offline',
        label: '仅本地',
        detail: this.options.macRuntime ? '本机档案授权缺失，请重新载入 Parcours Mac' : '开发预览不连接 macOS 本机档案',
      })
      return
    }
    void this.syncNow()
    this.timer = window.setInterval(() => void this.syncNow(), 2_500)
    window.addEventListener('focus', this.handleWake)
    document.addEventListener('visibilitychange', this.handleVisibility)
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    if (this.timer) window.clearInterval(this.timer)
    this.timer = undefined
    window.removeEventListener('focus', this.handleWake)
    document.removeEventListener('visibilitychange', this.handleVisibility)
  }

  private handleWake = () => void this.syncNow()

  private handleVisibility = () => {
    if (document.visibilityState === 'visible') void this.syncNow()
  }

  private publish(status: SyncStatus): void {
    this.status = status
    for (const listener of this.listeners) listener()
  }

  private authorizedHeaders(headers: HeadersInit = {}): Headers {
    const result = new Headers(headers)
    if (this.options.token) result.set('X-Parcours-Sync-Token', this.options.token)
    return result
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    const previous = this.inFlight?.catch(() => undefined) ?? Promise.resolve()
    const task = previous.then(operation).finally(() => {
      if (this.inFlight === task) this.inFlight = undefined
    })
    this.inFlight = task
    return task
  }

  private reportError(error: unknown): void {
    const offline = error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError')
    this.publish({
      phase: offline ? 'offline' : 'error',
      label: offline ? '仅本地' : '同步异常',
      detail: offline ? (this.options.macRuntime ? '本机档案服务尚未就绪' : '开发预览不连接 macOS 本机档案') : error instanceof Error ? error.message : '无法同步本机档案',
    })
  }

  private async remember(envelope: SyncEnvelope, fingerprint: string): Promise<void> {
    await this.saveMergeBase(envelope.payload)
    window.localStorage.setItem(LAST_REVISION_KEY, String(envelope.revision))
    window.localStorage.setItem(LAST_FINGERPRINT_KEY, fingerprint)
    window.localStorage.setItem(LOCAL_MODIFIED_AT_KEY, envelope.modifiedAt)
    this.observedFingerprint = fingerprint
  }

  /** A base that failed to save is removed rather than left stale (a wrong base merges worse than none). */
  private async saveMergeBase(payload: SyncEnvelope['payload']): Promise<void> {
    try {
      await this.mergeBase.write(payload)
    } catch {
      await this.mergeBase.clear().catch(() => undefined)
    }
  }

  private async readMergeBase(): Promise<SyncEnvelope['payload'] | undefined> {
    try {
      return await this.mergeBase.read()
    } catch {
      return undefined
    }
  }

  /**
   * importBackup clears every table. Between this round's export and here the learner may have saved
   * something (the GET/PUT round trip is async); export again and refuse to overwrite if it changed.
   */
  private async applyRemote(payload: SyncEnvelope['payload'], expectedLocalFingerprint: string): Promise<void> {
    if (backupFingerprint(await exportBackup()) !== expectedLocalFingerprint) throw new LocalChangedDuringSync()
    this.applyingRemote = true
    try {
      await importBackup(payload)
      await ensureDiagnosticTaskSchedule()
      await ensureLearnerPath()
      await ensureEvidenceBackfill()
    } finally {
      this.applyingRemote = false
    }
  }

  private async push(payload: SyncEnvelope['payload'], baseRevision: number | null, modifiedAt: string): Promise<{ envelope: SyncEnvelope; conflict: boolean }> {
    const response = await fetchWithTimeout(
      this.options.apiURL,
      {
        method: 'PUT',
        headers: this.authorizedHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ baseRevision, modifiedAt, payload }),
      },
      6_000,
    )
    if (response.status === 409) return { envelope: parseEnvelope(await response.json()), conflict: true }
    if (!response.ok) throw new Error(`同步写入失败（HTTP ${response.status}）`)
    return { envelope: parseEnvelope(await response.json()), conflict: false }
  }

  private async pushLatest(payload: SyncEnvelope['payload'], baseRevision: number | null, modifiedAt: string, mergeBase?: SyncEnvelope['payload']): Promise<SyncEnvelope> {
    let result = await this.push(payload, baseRevision, modifiedAt)
    if (!result.conflict) return result.envelope
    const merged = mergeBackups(mergeBase, payload, result.envelope.payload)
    if (merged.conflicts.length) throw new Error(conflictMessage(merged.conflicts))
    result = await this.push(merged.payload, result.envelope.revision, new Date().toISOString())
    if (result.conflict) throw new Error('同步档案在保存时连续变化，请稍后重试')
    return result.envelope
  }

  private async readRemote(): Promise<SyncEnvelope | undefined> {
    const response = await fetchWithTimeout(this.options.apiURL, {
      headers: this.authorizedHeaders({ Accept: 'application/json' }),
    })
    if (response.status === 204) return undefined
    if (!response.ok) throw new Error(`同步读取失败（HTTP ${response.status}）`)
    return parseEnvelope(await response.json())
  }

  private async replaceRemote(payload: BackupPayload, modifiedAt: string, initialServer: SyncEnvelope | undefined): Promise<SyncEnvelope> {
    let server = initialServer
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await this.push(payload, server?.revision ?? null, modifiedAt)
      if (!result.conflict) return result.envelope
      server = result.envelope
    }
    throw new Error('本机档案在替换时连续变化，学习档案没有改变。')
  }

  /** Runs a sync round; a round abandoned because IndexedDB changed meanwhile is run again with a fresh export. */
  private async performSync(): Promise<void> {
    for (let round = 1; ; round += 1) {
      try {
        await this.syncRound()
        return
      } catch (error) {
        if (!(error instanceof LocalChangedDuringSync) || round >= MAX_SYNC_ROUNDS) throw error
      }
    }
  }

  /**
   * Applies what the server holds after this round pushed `local` (or a merge containing it). If local
   * changed meanwhile, nothing is imported; the server's revision is now newer than the remembered one
   * and local differs from the remembered fingerprint, so the next round merges, with the snapshot
   * pushed here as the common ancestor.
   */
  private async applyAfterPush(payload: SyncEnvelope['payload'], local: SyncEnvelope['payload'], localFingerprint: string): Promise<void> {
    try {
      await this.applyRemote(payload, localFingerprint)
    } catch (error) {
      if (error instanceof LocalChangedDuringSync) await this.saveMergeBase(local)
      throw error
    }
  }

  private async syncRound(): Promise<void> {
    const local = await exportBackup()
    const localFingerprint = backupFingerprint(local)
    const derivedModifiedAt = latestPayloadTimestamp(local)
    let localModifiedAt = newerTimestamp(window.localStorage.getItem(LOCAL_MODIFIED_AT_KEY), derivedModifiedAt)

    if (this.observedFingerprint !== undefined && this.observedFingerprint !== localFingerprint && !this.applyingRemote) {
      localModifiedAt = new Date().toISOString()
      window.localStorage.setItem(LOCAL_MODIFIED_AT_KEY, localModifiedAt)
    }
    this.observedFingerprint = localFingerprint

    const response = await fetchWithTimeout(this.options.apiURL, {
      headers: this.authorizedHeaders({ Accept: 'application/json' }),
    })
    if (response.status === 204) {
      this.publish({
        phase: 'syncing',
        label: '正在同步',
        detail: '正在建立本机档案…',
      })
      const created = await this.pushLatest(local, null, localModifiedAt)
      const fingerprint = backupFingerprint(created.payload)
      if (fingerprint !== localFingerprint) {
        await this.applyAfterPush(created.payload, local, localFingerprint)
      }
      await this.remember(created, fingerprint)
      this.publish({
        phase: 'synced',
        label: '已同步',
        detail: `本机档案 · 修订 ${created.revision}`,
        revision: created.revision,
        lastSyncedAt: new Date().toISOString(),
      })
      return
    }
    if (!response.ok) throw new Error(`同步读取失败（HTTP ${response.status}）`)

    let server = parseEnvelope(await response.json())
    let serverFingerprint = backupFingerprint(server.payload)
    const direction = decideSyncDirection({
      localFingerprint,
      localModifiedAt,
      localHasData: hasLearnerData(local),
      server,
      serverFingerprint,
      serverHasData: hasLearnerData(server.payload),
      lastRevision: storedNumber(LAST_REVISION_KEY),
      lastFingerprint: window.localStorage.getItem(LAST_FINGERPRINT_KEY) ?? undefined,
    })

    if (direction === 'pull') {
      this.publish({
        phase: 'syncing',
        label: '正在同步',
        detail: '正在接收较新的本机档案…',
      })
      // Nothing was pushed: on a change the remembered base stays the common ancestor for the next round.
      await this.applyRemote(server.payload, localFingerprint)
      await this.remember(server, serverFingerprint)
    } else if (direction === 'push') {
      this.publish({
        phase: 'syncing',
        label: '正在同步',
        detail: '正在保存较新的本地修改…',
      })
      server = await this.pushLatest(local, server.revision, localModifiedAt, server.payload)
      serverFingerprint = backupFingerprint(server.payload)
      if (serverFingerprint !== localFingerprint) {
        await this.applyAfterPush(server.payload, local, localFingerprint)
      }
      await this.remember(server, serverFingerprint)
    } else if (direction === 'merge') {
      this.publish({
        phase: 'syncing',
        label: '正在合并',
        detail: '正在保留两端新增的学习记录…',
      })
      const merged = mergeBackups(await this.readMergeBase(), local, server.payload)
      if (merged.conflicts.length) throw new Error(conflictMessage(merged.conflicts))
      server = await this.pushLatest(merged.payload, server.revision, new Date().toISOString(), server.payload)
      serverFingerprint = backupFingerprint(server.payload)
      await this.applyAfterPush(server.payload, local, localFingerprint)
      await this.remember(server, serverFingerprint)
    } else {
      await this.remember(server, serverFingerprint)
    }

    this.publish({
      phase: 'synced',
      label: '已同步',
      detail: `本机档案 · 修订 ${server.revision}`,
      revision: server.revision,
      lastSyncedAt: new Date().toISOString(),
    })
  }

  async syncNow(options: { requireFresh?: boolean } = {}): Promise<void> {
    if (options.requireFresh) {
      if (!this.started || !this.options.token) throw new Error('本机档案同步尚未就绪，无法确认退出前保存。')
      // A running sync may have exported before the final draft write. Queue a fresh export.
      try {
        await this.enqueue(() => this.performSync())
      } catch (error) {
        this.reportError(error)
        throw error
      }
      return
    }
    if (!this.started || !this.options.token) return
    if (this.inFlight) {
      try {
        await this.inFlight
      } catch {
        // The owning queued operation publishes its own failure state.
      }
      return
    }
    try {
      await this.enqueue(() => this.performSync())
    } catch (error) {
      this.reportError(error)
    }
  }

  private async commitReplacement(
    previous: BackupPayload,
    replacement: BackupPayload,
    replaceLocal: () => Promise<void>,
    labels: { progress: string; detail: string; done: string },
  ): Promise<void> {
    if (!this.options.token) {
      if (this.options.macRuntime) {
        throw new Error('本机档案授权缺失；请重新载入 Parcours，再执行此操作。')
      }
      await replaceLocal()
      return
    }

    try {
      await this.enqueue(async () => {
        this.publish({
          phase: 'syncing',
          label: labels.progress,
          detail: labels.detail,
        })
        const modifiedAt = new Date().toISOString()
        const remoteBefore = await this.readRemote()
        const replaced = await this.replaceRemote(replacement, modifiedAt, remoteBefore)
        try {
          await replaceLocal()
        } catch (localError) {
          try {
            const rollback = await this.push(remoteBefore?.payload ?? previous, replaced.revision, new Date().toISOString())
            if (rollback.conflict) {
              throw new Error('本机档案在本地替换失败后又发生变化，已保留较新镜像。', { cause: localError })
            }
          } catch (rollbackError) {
            const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : '未知回滚错误'
            throw new Error(`本地替换失败，且本机档案镜像无法回滚：${rollbackMessage}`, { cause: rollbackError })
          }
          throw localError
        }
        const fingerprint = backupFingerprint(replacement)
        await this.remember(replaced, fingerprint)
        this.publish({
          phase: 'synced',
          label: labels.done,
          detail: `本机档案 · 修订 ${replaced.revision}`,
          revision: replaced.revision,
          lastSyncedAt: new Date().toISOString(),
        })
      })
    } catch (error) {
      this.reportError(error)
      throw error
    }
  }

  async commitDestructiveReset(previous: BackupPayload, empty: BackupPayload, resetLocal: () => Promise<void>): Promise<void> {
    return this.commitReplacement(previous, empty, resetLocal, {
      progress: '正在重置',
      detail: '正在清除本机档案镜像…',
      done: '已重置',
    })
  }

  async commitBackupImport(previous: BackupPayload, replacement: BackupPayload, importLocal: () => Promise<void>): Promise<void> {
    return this.commitReplacement(previous, replacement, importLocal, {
      progress: '正在导入',
      detail: '正在替换本机档案镜像…',
      done: '已导入',
    })
  }
}

export const localSyncClient = new LocalSyncClient()

export async function restoreBackupWithSync(raw: unknown): Promise<boolean> {
  const replacement = validateBackup(raw)
  const previous = await exportBackup()
  await localSyncClient.commitBackupImport(previous, replacement, () => importBackup(replacement).then(() => undefined))
  clearStudyNavigationState()
  try {
    await ensureDiagnosticTaskSchedule()
    await ensureLearnerPath()
    await ensureEvidenceBackfill()
    return true
  } catch {
    return false
  }
}
