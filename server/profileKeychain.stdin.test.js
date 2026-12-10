// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { runSecurity } from './profileKeychain.mjs'

describe('runSecurity', () => {
  it('answers when the command exits before reading its input (EPIPE)', async () => {
    // /usr/bin/true stands in for `security`; it never reads stdin. No Keychain is touched.
    const result = await runSecurity([], 'x'.repeat(2_000_000), '/usr/bin/true')
    expect(result.code).toBe(0)
  })
})
