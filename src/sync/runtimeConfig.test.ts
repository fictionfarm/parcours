import { describe, expect, it } from 'vitest'
import { DEFAULT_SYNC_PORT, parseSyncPort, syncAPIURL } from '@/sync/runtimeConfig'

describe('macOS runtime sync configuration', () => {
  it('accepts only valid TCP ports', () => {
    expect(parseSyncPort('43810')).toBe(43_810)
    expect(parseSyncPort('0')).toBeUndefined()
    expect(parseSyncPort('65536')).toBeUndefined()
    expect(parseSyncPort('12.5')).toBeUndefined()
    expect(parseSyncPort('not-a-port')).toBeUndefined()
  })

  it('uses same-origin on the sync service and loopback otherwise', () => {
    expect(syncAPIURL('43810', 43_810)).toBe('/api/sync/state')
    expect(syncAPIURL('43811', 43_810)).toBe('http://127.0.0.1:43810/api/sync/state')
    expect(DEFAULT_SYNC_PORT).toBe(43_781)
  })
})
