import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as backups from '@/db/backup'
import { emptyBackupFrom, exportBackup } from '@/db/backup'
import { ParcoursDatabase } from '@/db/db'
import { createPlan } from '@/db/seed'
import { LocalSyncClient } from '@/sync/client'
import { indexedDBMergeBaseStore, LEGACY_LAST_PAYLOAD_KEY, type MergeBaseStore } from '@/sync/mergeBase'
import { backupFingerprint } from '@/sync/protocol'
import type { BackupPayload } from '@/types/domain'

let populated: BackupPayload
let empty: BackupPayload
const database = new ParcoursDatabase(`parcours-sync-reset-${crypto.randomUUID()}`)
const storage = new Map<string, string>()
const localStorageMock: Storage = {
  get length() {
    return storage.size
  },
  clear: () => storage.clear(),
  getItem: (key) => storage.get(key) ?? null,
  key: (index) => [...storage.keys()][index] ?? null,
  removeItem: (key) => {
    storage.delete(key)
  },
  setItem: (key, value) => {
    storage.set(key, String(value))
  },
}

beforeAll(async () => {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: localStorageMock,
  })
  await createPlan('2026-07-18', database)
  populated = await exportBackup(database)
  empty = emptyBackupFrom(populated, '2026-07-18T12:00:00.000Z')
})

afterEach(() => {
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

afterAll(async () => {
  database.close()
  await database.delete()
})

function response(envelope: unknown, status = 200): Response {
  return new Response(JSON.stringify(envelope), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function server(initial: BackupPayload, revision = 7) {
  let remote = {
    revision,
    modifiedAt: '2026-07-18T10:00:00.000Z',
    payload: structuredClone(initial),
  }
  const requests: Array<{
    method: string
    baseRevision?: number | null
    payload?: BackupPayload
  }> = []
  const fetch = vi.fn((_input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET'
    if (method === 'GET') {
      requests.push({ method })
      return Promise.resolve(response(remote))
    }
    if (typeof init.body !== 'string') return Promise.reject(new Error('expected a JSON request body'))
    const body = JSON.parse(init.body) as {
      baseRevision: number | null
      modifiedAt: string
      payload: BackupPayload
    }
    requests.push({
      method,
      baseRevision: body.baseRevision,
      payload: body.payload,
    })
    if (body.baseRevision !== remote.revision) return Promise.resolve(response(remote, 409))
    remote = {
      revision: remote.revision + 1,
      modifiedAt: body.modifiedAt,
      payload: structuredClone(body.payload),
    }
    return Promise.resolve(response(remote))
  })
  vi.stubGlobal('fetch', fetch)
  return {
    fetch,
    requests,
    remote: () => remote,
    compete: (payload: BackupPayload) => {
      remote = {
        revision: remote.revision + 1,
        modifiedAt: '2026-07-18T11:00:00.000Z',
        payload: structuredClone(payload),
      }
      return remote
    },
  }
}

describe('destructive reset synchronization', () => {
  it('serializes a backup import through the same mirror-first replacement path', async () => {
    const fake = server(populated)
    const client = new LocalSyncClient({
      token: 'i'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })
    let imported = false

    await client.commitBackupImport(populated, empty, () => {
      expect(fake.remote().payload.data.settings).toEqual([])
      imported = true
      return Promise.resolve()
    })

    expect(imported).toBe(true)
    expect(fake.requests.map(({ method }) => method)).toEqual(['GET', 'PUT'])
    expect(client.getSnapshot()).toMatchObject({
      phase: 'synced',
      label: '已导入',
      revision: 8,
    })
  })

  it('refuses a Mac reset when the durable mirror authorization is missing', async () => {
    const client = new LocalSyncClient({
      apiURL: '/api/sync/state',
      macRuntime: true,
    })
    let cleared = false

    await expect(
      client.commitDestructiveReset(populated, empty, () => {
        cleared = true
        return Promise.resolve()
      }),
    ).rejects.toThrow('授权缺失')

    expect(cleared).toBe(false)
  })

  it('replaces the file-backed mirror before clearing local IndexedDB', async () => {
    const fake = server(populated)
    const events: string[] = []
    const client = new LocalSyncClient({
      token: 'a'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })

    await client.commitDestructiveReset(populated, empty, () => {
      events.push('local-reset')
      expect(fake.remote().payload.data.settings).toEqual([])
      return Promise.resolve()
    })

    expect(fake.requests.map(({ method }) => method)).toEqual(['GET', 'PUT'])
    const replacement = fake.requests[1]
    expect(replacement).toMatchObject({ baseRevision: 7 })
    if (!replacement?.payload) throw new Error('missing reset payload')
    expect(Object.values(replacement.payload.data).every((collection) => collection.length === 0)).toBe(true)
    expect(events).toEqual(['local-reset'])
    expect(client.getSnapshot()).toMatchObject({
      phase: 'synced',
      label: '已重置',
      revision: 8,
    })
  })

  it('retries against the newest revision without merging deleted records back in', async () => {
    const fake = server(populated)
    const originalFetch = fake.fetch
    let conflicted = false
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
        if ((init.method ?? 'GET') === 'PUT' && !conflicted) {
          conflicted = true
          const competing = fake.compete(populated)
          return Promise.resolve(response(competing, 409))
        }
        return originalFetch(input, init)
      }),
    )
    const client = new LocalSyncClient({
      token: 'b'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })
    let cleared = false

    await client.commitDestructiveReset(populated, empty, () => {
      cleared = true
      return Promise.resolve()
    })

    expect(cleared).toBe(true)
    const putBodies = fake.requests.filter(({ method }) => method === 'PUT')
    expect(putBodies.at(-1)?.payload?.data.settings).toEqual([])
  })

  it('does not clear local data when the mirror cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    )
    const client = new LocalSyncClient({
      token: 'c'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })
    let cleared = false

    await expect(
      client.commitDestructiveReset(populated, empty, () => {
        cleared = true
        return Promise.resolve()
      }),
    ).rejects.toThrow('offline')

    expect(cleared).toBe(false)
    expect(client.getSnapshot()).toMatchObject({
      phase: 'offline',
      label: '仅本地',
    })
  })

  it('restores the previous mirror if the local transaction fails', async () => {
    const fake = server(populated)
    const client = new LocalSyncClient({
      token: 'd'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })

    await expect(client.commitDestructiveReset(populated, empty, () => Promise.reject(new Error('local reset failed')))).rejects.toThrow('local reset failed')

    expect(fake.remote().payload.data.settings).toHaveLength(1)
    expect(fake.remote().payload.data.tasks).toHaveLength(320)
    expect(fake.requests.map(({ method }) => method)).toEqual(['GET', 'PUT', 'PUT'])
  })

  it('rolls back to the mirror read inside the queue instead of a stale caller snapshot', async () => {
    const newerMirror = structuredClone(populated)
    newerMirror.data.tasks[0] = {
      ...newerMirror.data.tasks[0],
      title: '队列中已经同步的新标题',
    }
    const fake = server(newerMirror)
    const client = new LocalSyncClient({
      token: 'e'.repeat(64),
      apiURL: '/api/sync/state',
      macRuntime: true,
    })

    await expect(client.commitBackupImport(populated, empty, () => Promise.reject(new Error('local import failed')))).rejects.toThrow('local import failed')

    expect(fake.remote().payload.data.tasks[0]?.title).toBe('队列中已经同步的新标题')
  })
})


describe('fresh synchronization before native quit', () => {
  it('does not import an older pushed snapshot just because native JSON reordered extra fields', async () => {
    let current = structuredClone(populated)
    Object.assign(current.data.settings[0], { zExtra: 'last', aExtra: 'first' })
    const normalized = backups.validateBackup(current)
    expect(Object.keys(normalized.data.settings[0]).slice(-2)).toEqual(['zExtra', 'aExtra'])
    current = normalized
    const fake = server(empty)
    vi.spyOn(backups, 'exportBackup').mockImplementation(() => Promise.resolve(structuredClone(current)))
    const importSpy = vi.spyOn(backups, 'importBackup').mockImplementation((payload) => {
      current = backups.validateBackup(payload)
      return Promise.resolve(current)
    })
    const originalFetch = fake.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
      const response = await originalFetch(url, init)
      if (init.method !== 'PUT') return response
      const envelope = await response.json() as { payload: BackupPayload }
      // Native Codable dictionaries emit key order independently of JavaScript.
      envelope.payload.data.settings[0] = Object.fromEntries(Object.entries(envelope.payload.data.settings[0]).sort(([a], [b]) => a.localeCompare(b))) as never
      current.data.settings[0].updatedAt = '2026-09-10T10:00:00.000Z'
      Object.assign(current.data.settings[0], { newestDraft: 'typed while mirror request was in flight' })
      return new Response(JSON.stringify(envelope), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const client = new LocalSyncClient({ token: 't'.repeat(64), apiURL: '/api/sync/state', macRuntime: true })
    client.start()
    try {
      await client.syncNow()
      expect(importSpy).not.toHaveBeenCalled()
      expect(current.data.settings[0]).toHaveProperty('newestDraft', 'typed while mirror request was in flight')
    } finally { client.stop() }
  })
  it('exports again after the running sync so a newly committed draft is not missed', async () => {
    let current = empty
    vi.spyOn(backups, 'exportBackup').mockImplementation(() => Promise.resolve(structuredClone(current)))
    const fake = server(empty)
    let releaseFirst!: (value: Response) => void
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { releaseFirst = resolve })).mockImplementation(fake.fetch)
    vi.stubGlobal('fetch', fetch)
    const client = new LocalSyncClient({ token: 't'.repeat(64), apiURL: '/api/sync/state', macRuntime: true })
    client.start()
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
      current = populated
      const finalSave = client.syncNow({ requireFresh: true })
      releaseFirst(response(fake.remote()))
      await finalSave
      expect(fake.requests.map(({ method }) => method)).toEqual(['GET', 'PUT'])
      expect(fake.remote().payload.data.settings).toEqual(populated.data.settings)
      expect(client.getSnapshot().phase).toBe('synced')
    } finally { client.stop() }
  })

  it('rejects an unavailable mirror instead of silently returning from quit save', async () => {
    vi.spyOn(backups, 'exportBackup').mockResolvedValue(empty)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, 503)))
    const client = new LocalSyncClient({ token: 't'.repeat(64), apiURL: '/api/sync/state', macRuntime: true })
    client.start()
    try {
      await expect(client.syncNow({ requireFresh: true })).rejects.toThrow('HTTP 503')
      expect(client.getSnapshot().phase).toBe('error')
    } finally { client.stop() }
  })

  it('does not confirm quit save without a started authorized mirror', async () => {
    const client = new LocalSyncClient({ apiURL: '/api/sync/state', macRuntime: true })
    await expect(client.syncNow({ requireFresh: true })).rejects.toThrow('尚未就绪')
    await expect(client.syncNow()).resolves.toBeUndefined()
  })
})


function memoryBase(initial?: BackupPayload): MergeBaseStore & { current: () => BackupPayload | undefined } {
  let stored = initial && structuredClone(initial)
  return {
    current: () => stored,
    read: () => Promise.resolve(stored && structuredClone(stored)),
    write: (payload) => { stored = structuredClone(payload); return Promise.resolve() },
    clear: () => { stored = undefined; return Promise.resolve() },
  }
}

function retitled(payload: BackupPayload, index: number, title: string): BackupPayload {
  const next = structuredClone(payload)
  next.data.tasks[index] = { ...next.data.tasks[index], title }
  return next
}

describe('records written while a sync is on the network', () => {
  it('does not let a pull overwrite a write made during the round trip; the next round merges it', async () => {
    const base = populated
    let current = structuredClone(base)
    const serverEdit = retitled(base, 1, '服务器端的新标题（自编）')
    const fake = server(serverEdit, 7)
    // History says: last agreed on revision 6 = `base`; the server moved on, local did not → pull.
    window.localStorage.setItem('parcours.sync.lastRevision', '6')
    window.localStorage.setItem('parcours.sync.lastFingerprint', backupFingerprint(base))
    const mergeBase = memoryBase(base)
    vi.spyOn(backups, 'exportBackup').mockImplementation(() => Promise.resolve(structuredClone(current)))
    const importSpy = vi.spyOn(backups, 'importBackup').mockImplementation((payload) => {
      current = backups.validateBackup(payload)
      return Promise.resolve(current)
    })
    const originalFetch = fake.fetch
    let typed = false
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
      const result = await originalFetch(url, init)
      if ((init.method ?? 'GET') === 'GET' && !typed) {
        typed = true
        // The learner saves a review while the GET is in flight.
        current = retitled(current, 0, '同步途中写下的新标题（自编）')
      }
      return result
    }))
    const client = new LocalSyncClient({ token: 'f'.repeat(64), apiURL: '/api/sync/state', macRuntime: true, mergeBase })
    client.start()
    try {
      await client.syncNow()
      // The stale pull was abandoned; the follow-up round merged both edits instead of importing the server copy.
      expect(importSpy).toHaveBeenCalledTimes(1)
      expect(current.data.tasks[0]?.title).toBe('同步途中写下的新标题（自编）')
      expect(current.data.tasks[1]?.title).toBe('服务器端的新标题（自编）')
      expect(fake.remote().payload.data.tasks[0]?.title).toBe('同步途中写下的新标题（自编）')
      expect(fake.remote().payload.data.tasks[1]?.title).toBe('服务器端的新标题（自编）')
      expect(client.getSnapshot().phase).toBe('synced')
      expect(backupFingerprint(mergeBase.current()!)).toBe(backupFingerprint(fake.remote().payload))
    } finally { client.stop() }
  })

  it('gives up with an error, leaving local data untouched, when IndexedDB keeps changing', async () => {
    let current = structuredClone(populated)
    let edits = 0
    const fake = server(retitled(populated, 1, '服务器端（自编）'), 7)
    window.localStorage.setItem('parcours.sync.lastRevision', '6')
    window.localStorage.setItem('parcours.sync.lastFingerprint', backupFingerprint(populated))
    vi.spyOn(backups, 'exportBackup').mockImplementation(() => Promise.resolve(structuredClone(current)))
    const importSpy = vi.spyOn(backups, 'importBackup')
    const originalFetch = fake.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
      const result = await originalFetch(url, init)
      edits += 1
      current = retitled(current, 2, `第 ${edits} 次写入（自编）`)
      return result
    }))
    const client = new LocalSyncClient({ token: 'g'.repeat(64), apiURL: '/api/sync/state', macRuntime: true, mergeBase: memoryBase(populated) })
    client.start()
    try {
      await expect(client.syncNow({ requireFresh: true })).rejects.toThrow('同步期间又有新的修改')
      expect(importSpy).not.toHaveBeenCalled()
      expect(current.data.tasks[2]?.title).toBe(`第 ${edits} 次写入（自编）`)
    } finally { client.stop() }
  })
})

describe('three-way merge base', () => {
  it('keeps the base in IndexedDB instead of localStorage', async () => {
    const store = indexedDBMergeBaseStore(`parcours-sync-base-${crypto.randomUUID()}`)
    const fake = server(populated, 7)
    vi.spyOn(backups, 'exportBackup').mockResolvedValue(structuredClone(populated))
    const client = new LocalSyncClient({ token: 'h'.repeat(64), apiURL: '/api/sync/state', macRuntime: true, mergeBase: store })
    client.start()
    try {
      await client.syncNow()
      expect(fake.requests.map(({ method }) => method)).toEqual(['GET'])
      expect(window.localStorage.getItem(LEGACY_LAST_PAYLOAD_KEY)).toBeNull()
      const saved = await store.read()
      expect(saved && backupFingerprint(saved)).toBe(backupFingerprint(populated))
      expect(window.localStorage.getItem('parcours.sync.lastRevision')).toBe('7')
    } finally { client.stop() }
  })

  it('moves a base saved by an earlier version out of localStorage', async () => {
    const store = indexedDBMergeBaseStore(`parcours-sync-base-${crypto.randomUUID()}`)
    window.localStorage.setItem(LEGACY_LAST_PAYLOAD_KEY, JSON.stringify(populated))
    const moved = await store.read()
    expect(moved && backupFingerprint(moved)).toBe(backupFingerprint(populated))
    expect(window.localStorage.getItem(LEGACY_LAST_PAYLOAD_KEY)).toBeNull()
    const again = await store.read()
    expect(again && backupFingerprint(again)).toBe(backupFingerprint(populated))
    await store.clear()
    expect(await store.read()).toBeUndefined()
  })
})
