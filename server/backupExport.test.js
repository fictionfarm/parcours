import { describe, expect, it, vi } from 'vitest'
import { createMaintenanceLock, createPausedExport } from './backupExport.mjs'

describe('exporting a backup while writes are paused', () => {
  it('refuses writes from the moment it starts (while the writes under way are waited for), and lifts the pause whether the zip is written or not', async () => {
    const order = []
    let finish
    const resume = vi.fn(() => order.push('resume'))
    let backup
    // New writes are already refused while the pause waits for those under way, so they cannot starve it.
    const quiesce = vi.fn(async () => { order.push('pause'); expect(backup.exporting()).toBe(true); return resume })
    const exportBackup = vi.fn(() => { order.push('zip'); return new Promise((resolve, reject) => { finish = { resolve, reject } }) })
    backup = createPausedExport({ exportBackup, quiesce })
    const first = backup.run()
    await vi.waitFor(() => expect(exportBackup).toHaveBeenCalledOnce())
    expect(backup.exporting()).toBe(true)
    finish.resolve({ name: 'a.zip' })
    expect(await first).toEqual({ name: 'a.zip' })
    expect(order).toEqual(['pause', 'zip', 'resume'])
    expect(backup.exporting()).toBe(false)

    const second = backup.run()
    await vi.waitFor(() => expect(exportBackup).toHaveBeenCalledTimes(2))
    finish.reject(new Error('ditto failed'))
    await expect(second).rejects.toThrow('ditto failed')
    expect(resume).toHaveBeenCalledTimes(2)
    expect(backup.exporting()).toBe(false)
  })

  it('does not zip when the pause is refused', async () => {
    const exportBackup = vi.fn()
    const backup = createPausedExport({ exportBackup, quiesce: async () => { throw new Error('还有写入') } })
    await expect(backup.run()).rejects.toThrow('还有写入')
    expect(exportBackup).not.toHaveBeenCalled()
    expect(backup.exporting()).toBe(false)
  })
})

describe('one export or restore at a time', () => {
  it('is taken synchronously, refuses the other with 409 and releases once', () => {
    const lock = createMaintenanceLock()
    const release = lock.acquire('export')
    expect(() => lock.acquire('restore')).toThrow(expect.objectContaining({ statusCode: 409 }))
    release()
    const again = lock.acquire('restore')
    release() // a second release of the first holder does nothing
    expect(lock.holder()).toBe('restore')
    again()
    expect(lock.holder()).toBeUndefined()
  })
})
