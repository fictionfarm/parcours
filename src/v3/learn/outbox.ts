// Learning records that have not reached the local service yet. Every record write (answers, flags,
// fluency, listening, speaking, writing, reading, material answers) goes through here.
//
// - The queue lives in localStorage (read again on each change; only this window's own entries move).
// - One sender, strict order: entries go out one at a time, first made first sent. A new record — or a
//   page saving the same record again — joins the queue and waits behind the ones before it; nothing
//   overtakes an entry being sent, and an entry that must wait holds back the ones behind it.
// - The app has one window (macos/Sources/Parcours/App/ParcoursApp.swift: no New Window, no tabs, no
//   window.open). The sender is this module's own loop; where Web Locks exist (dev pages opened in two
//   browser tabs) it also takes one, so two tabs do not send the same queue at once.
// - Each entry carries its own id, sent as the record's clientId; the service writes one id once
//   (learn.mjs). A page that saves a record again passes the same clientId, so a retry after the queue
//   already sent it is answered with the stored row, not written twice.
// - Each entry names the learning-record folder it was made for; one made for another folder (before a
//   restore, another profile) is kept and reported, never sent on its own.
// - The service refusing an entry when sent again (a 4xx) keeps it, marked, for the learner to see.
import { ApiError } from '../api'

export type OutboxKind = 'attempt' | 'flag' | 'fluency' | 'listening' | 'speaking' | 'writing' | 'reading' | 'material'
export interface OutboxEntry {
  id: string
  kind: OutboxKind
  payload: Record<string, unknown>
  tries: number
  /** The learning-record folder it was made for (records.directory); unknown before the records loaded. */
  directory?: string
  /** The service's reason when it refused the entry during a replay; such an entry is not sent again. */
  rejected?: string
}
export interface OutboxState {
  /** Not saved yet, waiting for the next try (or behind a stuck one: 现在重试 sends them). */
  waiting: number
  /** Of those, the ones a send has already failed for. The rest are on their first way out: a record
      that is simply being saved is not yet one that "has not been saved". */
  retrying?: number
  /** Failed so often that only 现在重试 sends them again; the ones behind wait for it. */
  stuck: number
  rejected: OutboxEntry[]
  /** Made for another learning-record folder: kept, not sent. */
  foreign: number
  /** localStorage refused the queue (full, or private mode): this window's records live only in memory. */
  storageFailed: boolean
  /** The queue is at its limit: a new record is refused until some are sent. */
  full: boolean
}

export const OUTBOX_KEY = 'parcours:learn-outbox'
export const MAX_ENTRIES = 300
export const MAX_AUTO_TRIES = 20
const FIRST_DELAY_MS = 2_000
const LONGEST_DELAY_MS = 5 * 60_000
const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/u

/** Worth sending again: no answer at all, the service failing, or asked to wait (503 during a backup or a restore). */
export function retryable(reason: unknown) {
  if (!(reason instanceof ApiError)) return true
  return reason.status >= 500 || reason.status === 408 || reason.status === 429
}

export const retryDelay = (tries: number) => Math.min(FIRST_DELAY_MS * 2 ** Math.max(0, tries - 1), LONGEST_DELAY_MS)

/** A new record id (the clientId the service writes once); a page keeps it to save the same record again. */
export const recordId = () => globalThis.crypto?.randomUUID?.() ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const message = (reason: unknown) => (reason instanceof Error ? reason.message : '没有保存上。')

export class QueuedError extends Error {}

type Waiter = { resolve: (value: unknown) => void; reject: (reason: unknown) => void }
type Outcome = 'empty' | 'blocked' | 'locked'

interface Options {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** Sends one entry; resolves with what the service stored. */
  send: (entry: OutboxEntry) => Promise<unknown>
  /** A queued entry no page was waiting for has been saved. */
  onSaved?: (entry: OutboxEntry, saved: unknown) => void
  onChange?: (state: OutboxState) => void
  locks?: { request: (name: string, options: { ifAvailable: boolean }, task: (lock: unknown) => Promise<unknown>) => Promise<unknown> }
  /** Send nothing until setDirectory() has named the learning-record folder (records.tsx): before that, ours() cannot tell. */
  waitForDirectory?: boolean
}

export function createOutbox({ storage = globalThis.localStorage, send, locks = (globalThis.navigator as { locks?: Options['locks'] } | undefined)?.locks, waitForDirectory = false, ...handlers }: Options) {
  let { onSaved, onChange } = handlers
  let directory: string | undefined
  // Entries this window made; only these are kept in memory when localStorage refuses the queue.
  const mine = new Set<string>()
  let unstored: OutboxEntry[] = []
  let storageFailed = false
  const waiters = new Map<string, Waiter[]>()
  let inFlight: string | undefined
  let flight: Promise<unknown> | undefined
  // Sent and confirmed in this run (id → what was sent and what the service stored). Never sent again, even
  // when localStorage refused to drop it; a page saving the same record again gets the stored row back.
  const delivered = new Map<string, { payload: string; saved: unknown }>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let again = false
  let againManual = false
  // While a restore is being confirmed (hold()): nothing is sent or queued.
  let closed = false

  function stored(): OutboxEntry[] {
    try {
      const value: unknown = JSON.parse(storage?.getItem(OUTBOX_KEY) ?? '[]')
      if (!Array.isArray(value)) return []
      return (value as Partial<OutboxEntry>[]).filter((entry): entry is OutboxEntry => Boolean(entry && typeof entry.id === 'string' && typeof entry.kind === 'string' && entry.payload && typeof entry.payload === 'object'))
        .map((entry) => ({ ...entry, tries: Number.isInteger(entry.tries) ? entry.tries : 0 }))
    } catch { return [] }
  }
  const read = () => {
    const list = stored()
    return [...list, ...unstored.filter((entry) => !list.some((item) => item.id === entry.id))].filter((entry) => !delivered.has(entry.id))
  }
  /** Read again, change, write back: only the entries `change` touches move. */
  function mutate(change: (list: OutboxEntry[]) => OutboxEntry[]) {
    const next = change(read())
    if (!storage) { unstored = next; notify(); return } // No localStorage at all (tests): kept in memory.
    try {
      if (next.length) storage.setItem(OUTBOX_KEY, JSON.stringify(next)); else storage.removeItem(OUTBOX_KEY)
      unstored = []
      storageFailed = false
    } catch {
      // Only this window's own entries stay in memory: another window's, once it sends them, must not come back.
      unstored = next.filter((entry) => mine.has(entry.id))
      storageFailed = true
    }
    notify()
  }
  const folderKnown = () => !waitForDirectory || directory !== undefined
  const ours = (entry: OutboxEntry) => !entry.directory || !directory || entry.directory === directory
  const open = (list: OutboxEntry[]) => list.filter((entry) => ours(entry) && !entry.rejected)
  const atLimit = (list: OutboxEntry[]) => list.filter((entry) => !entry.rejected).length >= MAX_ENTRIES
  function state(): OutboxState {
    const list = read()
    const queue = open(list)
    const stuck = queue.filter((entry) => entry.tries >= MAX_AUTO_TRIES).length
    return { waiting: queue.length - stuck, retrying: queue.filter((entry) => entry.tries > 0 && entry.tries < MAX_AUTO_TRIES).length, stuck, rejected: list.filter((entry) => ours(entry) && entry.rejected),
      foreign: list.filter((entry) => !ours(entry)).length, storageFailed, full: atLimit(list) }
  }
  const notify = () => onChange?.(state())

  function settle(id: string, outcome: { saved: unknown } | { reason: unknown }) {
    const list = waiters.get(id) ?? []
    waiters.delete(id)
    for (const waiter of list) { if ('saved' in outcome) waiter.resolve(outcome.saved); else waiter.reject(outcome.reason) }
    return list.length > 0
  }

  /** Send the head of the queue; 'retry' when it must wait (and everything behind it with it). */
  async function sendHead(entry: OutboxEntry): Promise<'sent' | 'refused' | 'retry'> {
    inFlight = entry.id
    try {
      const saved = await (flight = send(entry))
      delivered.set(entry.id, { payload: JSON.stringify(entry.payload), saved })
      if (closed) return 'retry'
      mutate((list) => list.filter((item) => item.id !== entry.id))
      if (!settle(entry.id, { saved })) onSaved?.(entry, saved)
      return 'sent'
    } catch (reason) {
      if (closed) return 'retry'
      if (retryable(reason)) {
        mutate((list) => list.map((item) => (item.id === entry.id ? { ...item, tries: item.tries + 1 } : item)))
        settle(entry.id, { reason })
        return 'retry'
      }
      // Refused the first time a page sent it: that page shows why. Refused when sent again: kept and shown.
      const pageSees = entry.tries === 0 && waiters.has(entry.id)
      mutate((list) => (pageSees ? list.filter((item) => item.id !== entry.id) : list.map((item) => (item.id === entry.id ? { ...item, rejected: message(reason) } : item))))
      settle(entry.id, { reason })
      return 'refused'
    } finally { inFlight = undefined; flight = undefined }
  }

  /** Send the queue in order until it is empty or its head must wait. */
  async function drain(manual: boolean): Promise<Outcome> {
    for (;;) {
      if (closed || !folderKnown()) return 'blocked'
      const head = open(read())[0]
      if (!head) return 'empty'
      if (!manual && head.tries >= MAX_AUTO_TRIES) return 'blocked'
      if (await sendHead(head) === 'retry') return 'blocked'
    }
  }
  async function withLock(task: () => Promise<Outcome>): Promise<Outcome> {
    if (!locks?.request) return task()
    let outcome: Outcome = 'locked'
    await locks.request('parcours-learn-outbox', { ifAvailable: true }, async (lock) => { if (lock) outcome = await task() })
    return outcome
  }

  function replay(manual = false): Promise<void> {
    if (closed) return Promise.resolve()
    again = true
    againManual ||= manual
    if (timer) { clearTimeout(timer); timer = undefined }
    running ??= (async () => {
      try {
        while (again && !closed) {
          const asManual = againManual
          again = false; againManual = false
          // A record queued while the last round was finishing gets its own round; a round that stopped
          // at a head that must wait does not spin.
          if (await withLock(() => drain(asManual)) !== 'empty') break
        }
      } finally {
        running = undefined; again = false; againManual = false
        // Pages waiting on records this round did not send: the record is kept and goes out later.
        for (const id of [...waiters.keys()]) settle(id, { reason: new QueuedError('前面还有学习记录没存上，这条已排队，会自动重试。') })
        schedule()
      }
    })()
    return running
  }
  function schedule() {
    if (timer) clearTimeout(timer)
    timer = undefined
    if (closed || running || !folderKnown()) return
    const head = open(read())[0]
    if (!head || head.tries >= MAX_AUTO_TRIES) return
    timer = setTimeout(() => { timer = undefined; void replay() }, retryDelay(Math.max(1, head.tries)))
  }

  const outbox = {
    /** The learning-record folder this window writes to; entries made for another are not sent. */
    setDirectory(next: string | undefined) { directory = next; notify(); if (open(read()).length) void replay() },
    /**
     * Keep the record, then send it in its turn; rejects as the call would (the record staying queued if
     * worth retrying). A payload carrying a clientId already queued joins that entry instead of adding one;
     * if the page changed the record meanwhile (an edited piece), the queued entry takes the new content.
     * Once sent, the same content is answered with the stored row, and changed content is a new record.
     */
    submit<T>(kind: OutboxKind, payload: object): Promise<T> {
      if (closed) return Promise.reject(new Error('正在从备份恢复，这条记录没有保存。'))
      const given = (payload as { clientId?: unknown }).clientId
      let id = typeof given === 'string' && CLIENT_ID.test(given) ? given : recordId()
      const rest = { ...(payload as Record<string, unknown>) }
      delete rest.clientId
      const content = JSON.stringify(rest)
      // Being sent right now: what it becomes (saved, or queued again) decides, once it is known.
      if (id === inFlight && flight) {
        const decide = () => outbox.submit<T>(kind, payload)
        return flight.then(decide, decide)
      }
      const sent = delivered.get(id)
      if (sent?.payload === content) return Promise.resolve(sent.saved as T)
      if (sent) id = recordId()
      const list = read()
      const queued = list.find((entry) => entry.id === id)
      if (!queued) {
        if (atLimit(list)) { notify(); return Promise.reject(new Error(`待存的学习记录已有 ${MAX_ENTRIES} 条，这条先不收。请先点“现在重试”。`)) }
        mine.add(id)
        mutate((current) => [...current, { id, kind, payload: rest, tries: 0, ...(directory ? { directory } : {}) }])
      } else if (queued.rejected || JSON.stringify(queued.payload) !== content) {
        // Saved again from its page (edited, or refused before): this content goes out in the entry's turn.
        mutate((current) => current.map((entry) => (entry.id === id ? { ...entry, payload: rest, rejected: undefined, tries: queued.rejected ? 0 : entry.tries } : entry)))
      }
      const result = new Promise<T>((resolve, reject) => {
        waiters.set(id, [...(waiters.get(id) ?? []), { resolve: resolve as (value: unknown) => void, reject }])
      })
      // A page saving a queued record again is the learner asking: like 现在重试, it also sends a stuck head.
      void replay(Boolean(queued))
      return result
    },
    /** Send what is queued now (现在重试 also sends what failed too often). */
    retry: (manual = false) => replay(manual),
    /** Give up the records the service refused. */
    discardRejected() { mutate((list) => list.filter((entry) => !(ours(entry) && entry.rejected))) },
    /**
     * Before a restore is confirmed: stop sending, take what is queued out of localStorage and memory and
     * stop the timer, so nothing made for the replaced records reaches the restored ones. If the restore
     * fails nothing was replaced: release() puts the records back and sending resumes.
     */
    hold() {
      closed = true
      if (timer) clearTimeout(timer)
      timer = undefined
      const kept = read()
      unstored = []
      clearOutbox(storage)
      for (const id of [...waiters.keys()]) settle(id, { reason: new Error('正在从备份恢复，这条记录没有保存。') })
      notify()
      return {
        release() {
          if (!closed) return
          closed = false
          if (kept.length) mutate((list) => [...kept.filter((entry) => !list.some((item) => item.id === entry.id)), ...list])
          void replay()
        },
      }
    },
    get size() { return open(read()).length },
    get sending() { return inFlight },
    entries: () => read(),
    state,
    listen(next: Pick<Options, 'onSaved' | 'onChange'>) { ({ onSaved, onChange } = next) },
    /** Starts sending what an earlier visit left, on visibility, network return and other tabs' changes; returns stop(). */
    start() {
      const resume = () => { if (document.visibilityState !== 'hidden') void replay() }
      const changed = (event: StorageEvent) => { if (event.key === OUTBOX_KEY || event.key === null) { notify(); schedule() } }
      document.addEventListener('visibilitychange', resume)
      window.addEventListener('online', resume)
      window.addEventListener('storage', changed)
      notify()
      if (open(read()).length) void replay()
      return () => {
        document.removeEventListener('visibilitychange', resume)
        window.removeEventListener('online', resume)
        window.removeEventListener('storage', changed)
        if (timer) clearTimeout(timer)
        timer = undefined
      }
    },
  }
  return outbox
}
export type Outbox = ReturnType<typeof createOutbox>

/** After a restore: what was queued belongs to the replaced records. */
export function clearOutbox(storage: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage) {
  try { storage?.removeItem(OUTBOX_KEY) } catch { /* nothing kept */ }
}
