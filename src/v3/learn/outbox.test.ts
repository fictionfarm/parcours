import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { clearOutbox, createOutbox, MAX_AUTO_TRIES, MAX_ENTRIES, OUTBOX_KEY, retryDelay, type OutboxEntry } from './outbox'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) }, values }
}
afterEach(() => { vi.useRealTimers() })

describe('the record outbox', () => {
  it('keeps a failed record across a reload and sends it again with the same id', async () => {
    const storage = memoryStorage()
    const first = createOutbox({ storage, send: () => Promise.reject(new Error('本机服务没有响应')) })
    await expect(first.submit('writing', { text: 'Bonjour' })).rejects.toThrow('没有响应')
    const [kept] = JSON.parse(storage.values.get(OUTBOX_KEY) ?? '[]') as OutboxEntry[]
    expect(kept).toMatchObject({ kind: 'writing', payload: { text: 'Bonjour' }, tries: 1 })

    const send = vi.fn((entry: OutboxEntry) => Promise.resolve({ saved: entry.id }))
    const onSaved = vi.fn()
    const after = createOutbox({ storage, send, onSaved })
    expect(after.size).toBe(1)
    await after.retry()
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: kept.id }))
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: kept.id }), { saved: kept.id })
    expect(after.size).toBe(0)
    expect(storage.values.has(OUTBOX_KEY)).toBe(false)
  })

  it('sends a record its page saves again under the same clientId, as one entry', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
    const outbox = createOutbox({ storage: memoryStorage(), send })
    const record = { sessionId: 'l1', correct: 4, clientId: 'listen-0001-abcd' }
    await expect(outbox.submit('listening', record)).rejects.toThrow('offline')
    expect(outbox.entries()).toEqual([expect.objectContaining({ id: 'listen-0001-abcd', payload: { sessionId: 'l1', correct: 4 } })])
    await outbox.submit('listening', record)
    expect(send.mock.calls.map(([entry]) => (entry as OutboxEntry).id)).toEqual(['listen-0001-abcd', 'listen-0001-abcd'])
    expect(outbox.size).toBe(0)
    // Already saved: the page's next 重试保存 gets the stored row back, nothing is sent again.
    await outbox.submit('listening', record)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('retries on its own with a growing delay, and drops what the service refused', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    let fail = 2
    const send = vi.fn((entry: OutboxEntry) => (entry.kind === 'flag' ? Promise.reject(new ApiError('题目编号无效。', 400)) : fail-- > 0 ? Promise.reject(new ApiError('正在导出备份，请稍候。', 503)) : Promise.resolve({})))
    const outbox = createOutbox({ storage, send })
    await expect(outbox.submit('flag', { itemId: '?' })).rejects.toThrow('题目编号无效')
    expect(outbox.size).toBe(0)
    await expect(outbox.submit('attempt', { itemId: 'g1-001' })).rejects.toThrow('请稍候')
    expect(outbox.size).toBe(1)
    await vi.advanceTimersByTimeAsync(retryDelay(1))
    expect(send).toHaveBeenCalledTimes(3)
    expect(outbox.size).toBe(1)
    await vi.advanceTimersByTimeAsync(retryDelay(2))
    expect(send).toHaveBeenCalledTimes(4)
    expect(outbox.size).toBe(0)
    expect(retryDelay(1)).toBeLessThan(retryDelay(2))
    expect(retryDelay(50)).toBe(5 * 60_000)
  })

  it('tries again when the page becomes visible or the network returns', async () => {
    const storage = memoryStorage()
    const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
    const outbox = createOutbox({ storage, send })
    const stop = outbox.start()
    await expect(outbox.submit('speaking', { seconds: 3 })).rejects.toThrow('offline')
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(outbox.size).toBe(0))
    expect(send).toHaveBeenCalledTimes(2)
    stop()
  })
})

describe('the record outbox, in order and across windows', () => {
  const offline = () => Promise.reject(new Error('offline'))
  const noLocks = { request: async (_name: string, _options: unknown, task: (lock: unknown) => Promise<unknown>) => task({}) }

  it('replays in the order the records were made, one at a time, and stops at the first that must wait', async () => {
    const storage = memoryStorage()
    const first = createOutbox({ storage, send: offline, locks: noLocks })
    await expect(first.submit('fluency', { n: 1 })).rejects.toThrow()
    // A newer record never overtakes the queued one: it waits its turn.
    await expect(first.submit('fluency', { n: 2, kind: 'round-complete' })).rejects.toThrow('已排队')
    const order: unknown[] = []
    let inFlight = 0
    const send = vi.fn(async (entry: OutboxEntry) => {
      inFlight++; expect(inFlight).toBe(1); order.push(entry.payload.n)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight--
      if (entry.payload.n === 1 && order.length === 1) throw new Error('offline again')
      return {}
    })
    const later = createOutbox({ storage, send, locks: noLocks })
    await later.retry()
    expect(order).toEqual([1]) // stopped at the first: number 2 was not sent ahead of it
    await later.retry()
    expect(order).toEqual([1, 1, 2])
    expect(later.size).toBe(0)
  })

  it('keeps what another window queued when this one changes the queue', async () => {
    const storage = memoryStorage()
    const a = createOutbox({ storage, send: offline, locks: noLocks })
    await expect(a.submit('writing', { text: 'A' })).rejects.toThrow()
    const b = createOutbox({ storage, send: () => Promise.resolve({}), locks: noLocks })
    // b's own record: earlier ones are queued, so it goes through the replay (a's is sent first, then b's).
    await b.submit('speaking', { seconds: 1 })
    await b.retry() // b's replay round is over before the next windows write
    expect(JSON.parse(storage.values.get(OUTBOX_KEY) ?? '[]')).toEqual([])
    const c = createOutbox({ storage, send: offline, locks: noLocks })
    await expect(c.submit('writing', { text: 'C' })).rejects.toThrow()
    const d = createOutbox({ storage, send: offline, locks: noLocks })
    await expect(d.submit('flag', { itemId: 'x' })).rejects.toThrow()
    expect((JSON.parse(storage.values.get(OUTBOX_KEY) ?? '[]') as OutboxEntry[]).map((entry) => entry.kind)).toEqual(['writing', 'flag'])
  })

  it('lets only the tab holding the Web Lock send; the others keep the record visible and try again later', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    let free = false
    const locks = { request: async (_name: string, _options: unknown, task: (lock: unknown) => Promise<unknown>) => task(free ? {} : null) }
    const send = vi.fn(() => Promise.resolve({}))
    const outbox = createOutbox({ storage, send, locks })
    await expect(outbox.submit('writing', { text: 'A' })).rejects.toThrow('已排队')
    expect(send).not.toHaveBeenCalled()
    // Never tried, still counted and still scheduled.
    expect(outbox.state()).toMatchObject({ waiting: 1, stuck: 0 })
    free = true
    await vi.advanceTimersByTimeAsync(retryDelay(1))
    expect(send).toHaveBeenCalledOnce()
    expect(outbox.size).toBe(0)
  })

  it('does not send records made for another learning-record folder, and keeps them', async () => {
    const storage = memoryStorage()
    const before = createOutbox({ storage, send: offline, locks: noLocks })
    before.setDirectory('/profile/learn')
    await expect(before.submit('attempt', { itemId: 'g1' })).rejects.toThrow()
    const send = vi.fn(() => Promise.resolve({}))
    const after = createOutbox({ storage, send, locks: noLocks })
    after.setDirectory('/other/learn')
    await after.retry(true)
    expect(send).not.toHaveBeenCalled()
    expect(after.state()).toMatchObject({ foreign: 1, waiting: 0 })
    expect(after.entries()).toHaveLength(1)
    clearOutbox(storage)
    expect(after.entries()).toHaveLength(0)
  })

  it('keeps a record refused during a replay and says why; stops retrying on its own after many tries', async () => {
    const storage = memoryStorage()
    const queued = createOutbox({ storage, send: offline, locks: noLocks })
    await expect(queued.submit('fluency', { kind: 'round-complete' })).rejects.toThrow()
    const refusing = createOutbox({ storage, send: () => Promise.reject(new ApiError('这一轮还没有完成 10 题。', 400)), locks: noLocks })
    await refusing.retry()
    expect(refusing.state().rejected.map((entry) => entry.rejected)).toEqual(['这一轮还没有完成 10 题。'])
    refusing.discardRejected()
    expect(refusing.entries()).toEqual([])

    const tired = memoryStorage()
    tired.setItem(OUTBOX_KEY, JSON.stringify([{ id: 'old-0001', kind: 'writing', payload: {}, tries: MAX_AUTO_TRIES }]))
    const send = vi.fn(() => Promise.resolve({}))
    const outbox = createOutbox({ storage: tired, send, locks: noLocks })
    expect(outbox.state().stuck).toBe(1)
    await outbox.retry()
    expect(send).not.toHaveBeenCalled()
    await outbox.retry(true)
    expect(send).toHaveBeenCalledOnce()
  })

  it('holds the records behind a stuck one, shown as waiting, until 现在重试 sends them all in order', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    storage.setItem(OUTBOX_KEY, JSON.stringify([{ id: 'old-0001-abcd', kind: 'writing', payload: { n: 1 }, tries: MAX_AUTO_TRIES }]))
    const order: unknown[] = []
    const send = vi.fn((entry: OutboxEntry) => { order.push(entry.payload.n); return Promise.resolve({}) })
    const outbox = createOutbox({ storage, send, locks: noLocks })
    await expect(outbox.submit('writing', { n: 2 })).rejects.toThrow('已排队')
    expect(outbox.state()).toMatchObject({ stuck: 1, waiting: 1 })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(send).not.toHaveBeenCalled()
    await outbox.retry(true)
    expect(order).toEqual([1, 2])
    expect(outbox.state()).toMatchObject({ stuck: 0, waiting: 0 })
  })

  it('says so when localStorage refuses the queue, keeping only its own records in memory', async () => {
    const storage = memoryStorage()
    storage.setItem(OUTBOX_KEY, JSON.stringify([{ id: 'other-0001-abcd', kind: 'flag', payload: {}, tries: 1, directory: '/elsewhere' }]))
    const refusing = { ...storage, setItem: () => { throw new DOMException('full', 'QuotaExceededError') } }
    const onChange = vi.fn()
    const outbox = createOutbox({ storage: refusing, send: offline, locks: noLocks, onChange })
    outbox.setDirectory('/profile/learn')
    await expect(outbox.submit('writing', { text: 'x' })).rejects.toThrow()
    expect(outbox.state()).toMatchObject({ storageFailed: true, waiting: 1, foreign: 1 })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ storageFailed: true }))
    // The other window sends and removes its record: it does not come back from this window's memory.
    storage.removeItem(OUTBOX_KEY)
    expect(outbox.entries().map((entry) => entry.kind)).toEqual(['writing'])
  })

  it('refuses a new record while the queue is full, and says so only while it is', async () => {
    const crowded = memoryStorage()
    crowded.setItem(OUTBOX_KEY, JSON.stringify(Array.from({ length: MAX_ENTRIES }, (_, n) => ({ id: `e-${n}-abcdefgh`, kind: 'flag', payload: { n }, tries: 1 }))))
    const send = vi.fn<(entry: OutboxEntry) => Promise<unknown>>(offline)
    const full = createOutbox({ storage: crowded, send, locks: noLocks })
    await expect(full.submit('writing', { text: 'y' })).rejects.toThrow('现在重试')
    expect(send).not.toHaveBeenCalled()
    expect(full.state().full).toBe(true)
    expect(full.entries()).toHaveLength(MAX_ENTRIES)
    send.mockImplementationOnce(() => Promise.resolve({}))
    await full.retry()
    expect(full.state().full).toBe(false)
  })
})

describe('the record outbox, one sender', () => {
  const noLocks = undefined
  const offline = () => Promise.reject(new Error('offline'))

  it('never sends a record while the one before it is still on its way', async () => {
    const finish: Array<() => void> = []
    let inFlight = 0
    const order: unknown[] = []
    const send = vi.fn((entry: OutboxEntry) => {
      inFlight++; expect(inFlight).toBe(1); order.push(entry.payload.n)
      return new Promise((resolve) => { finish.push(() => { inFlight--; resolve({}) }) })
    })
    const outbox = createOutbox({ storage: memoryStorage(), send, locks: noLocks })
    const first = outbox.submit('fluency', { n: 1 })
    const second = outbox.submit('fluency', { n: 2 })
    const again = outbox.submit('fluency', { n: 1, clientId: (outbox.entries()[0]).id }) // the first one's page saving it again
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    finish.shift()!()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    finish.shift()!()
    await Promise.all([first, second, again])
    expect(order).toEqual([1, 2])
    expect(outbox.size).toBe(0)
  })

  it('stops and empties the queue for a restore, and puts it back if the restore fails', async () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    const send = vi.fn<(entry: OutboxEntry) => Promise<unknown>>(offline)
    const outbox = createOutbox({ storage, send, locks: noLocks })
    await expect(outbox.submit('attempt', { itemId: 'g1' })).rejects.toThrow()
    const held = outbox.hold()
    expect(storage.values.has(OUTBOX_KEY)).toBe(false)
    expect(outbox.entries()).toEqual([])
    await expect(outbox.submit('attempt', { itemId: 'g2' })).rejects.toThrow('恢复')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(send).toHaveBeenCalledOnce() // no timer, no new record sent while held
    send.mockImplementation(() => Promise.resolve({}))
    held.release()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toMatchObject({ payload: { itemId: 'g1' } })
    await vi.waitFor(() => expect(outbox.size).toBe(0))
  })

  it('stays held after a restore succeeds, even with records only in memory', async () => {
    const storage = { ...memoryStorage(), setItem: () => { throw new DOMException('full', 'QuotaExceededError') } }
    const send = vi.fn<(entry: OutboxEntry) => Promise<unknown>>(offline)
    const outbox = createOutbox({ storage, send, locks: noLocks })
    await expect(outbox.submit('writing', { text: 'x' })).rejects.toThrow()
    expect(outbox.entries()).toHaveLength(1)
    outbox.hold()
    expect(outbox.entries()).toEqual([])
    await outbox.retry(true)
    expect(send).toHaveBeenCalledOnce()
  })
})

describe('the record outbox, last fixes', () => {
  const offline = () => Promise.reject(new Error('offline'))

  it('sends the edited content of a queued record under its id, and an edit made after it was saved as a new record', async () => {
    const send = vi.fn<(entry: OutboxEntry) => Promise<unknown>>(offline)
    const outbox = createOutbox({ storage: memoryStorage(), send })
    const piece = { sujetId: 's1', text: 'Premier jet.', clientId: 'piece-0001-abcd' }
    await expect(outbox.submit('writing', piece)).rejects.toThrow('offline')
    // 继续修改 then 保存 again: still one queued entry, now with the new text.
    send.mockImplementation((entry) => Promise.resolve({ ...entry.payload, clientId: entry.id }))
    expect(await outbox.submit('writing', { ...piece, text: 'Version revue.' })).toMatchObject({ text: 'Version revue.', clientId: 'piece-0001-abcd' })
    expect(send.mock.calls.map(([entry]) => entry.payload.text)).toEqual(['Premier jet.', 'Version revue.'])
    expect(outbox.size).toBe(0)
    // Edited again after it was saved: a new record, not taken for a copy of the saved one.
    const again = await outbox.submit<{ clientId: string; text: string }>('writing', { ...piece, text: 'Troisième.' })
    expect(again.text).toBe('Troisième.')
    expect(again.clientId).not.toBe('piece-0001-abcd')
  })

  it('waits for a record being sent before it decides what an edited copy is', async () => {
    let finish!: () => void
    const send = vi.fn((entry: OutboxEntry) => (entry.payload.text === 'A' ? new Promise((resolve) => { finish = () => resolve({ ...entry.payload, clientId: entry.id }) }) : Promise.resolve({ ...entry.payload, clientId: entry.id })))
    const outbox = createOutbox({ storage: memoryStorage(), send })
    const first = outbox.submit('writing', { text: 'A', clientId: 'piece-0002-abcd' })
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    const edited = outbox.submit<{ clientId: string }>('writing', { text: 'B', clientId: 'piece-0002-abcd' })
    finish()
    await first
    expect((await edited).clientId).not.toBe('piece-0002-abcd') // A was saved: B is its own record
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sends nothing before the learning-record folder is known, then only what belongs to it', async () => {
    const storage = memoryStorage()
    storage.setItem(OUTBOX_KEY, JSON.stringify([{ id: 'old-0001-abcd', kind: 'attempt', payload: {}, tries: 1, directory: '/profile/a' }, { id: 'new-0001-abcd', kind: 'attempt', payload: {}, tries: 1, directory: '/profile/b' }]))
    const send = vi.fn(() => Promise.resolve({}))
    const outbox = createOutbox({ storage, send, waitForDirectory: true })
    const stop = outbox.start()
    await outbox.retry(true)
    expect(send).not.toHaveBeenCalled()
    outbox.setDirectory('/profile/b')
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-0001-abcd' }))
    expect(outbox.state()).toMatchObject({ foreign: 1, waiting: 0 })
    stop()
  })

  it('does not send a record again when localStorage cannot drop it, nor hold back the ones behind it', async () => {
    const storage = memoryStorage()
    storage.setItem(OUTBOX_KEY, JSON.stringify([{ id: 'small-0001-abcd', kind: 'flag', payload: {}, tries: 1 }]))
    const refusing = { ...storage, setItem: () => { throw new DOMException('full', 'QuotaExceededError') }, removeItem: () => { throw new DOMException('full', 'QuotaExceededError') } }
    const send = vi.fn<(entry: OutboxEntry) => Promise<unknown>>(offline)
    const outbox = createOutbox({ storage: refusing, send })
    await expect(outbox.submit('writing', { text: 'grand' })).rejects.toThrow('已排队')
    send.mockImplementation(() => Promise.resolve({}))
    await outbox.retry()
    expect(send.mock.calls.map(([entry]) => entry.kind)).toEqual(['flag', 'flag', 'writing'])
    await outbox.retry()
    expect(send).toHaveBeenCalledTimes(3)
    expect(outbox.size).toBe(0)
    expect(outbox.state().storageFailed).toBe(true)
  })
})
