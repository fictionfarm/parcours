import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readBodyBytes, readBodyText } from './requestBody.mjs'

// Authored text: French accents, guillemets and Chinese, repeated past 200 KB.
const sample = () => {
  const line = '« Où est la bibliothèque ? » — Ça dépend, répondit-elle. 图书馆在哪里？ Œuvre, naïve, déjà. '
  return { notes: line.repeat(Math.ceil(200_000 / Buffer.byteLength(line))) }
}
// Split every 7 bytes so many multi-byte characters straddle chunk boundaries.
const chunked = (bytes, size = 7) => Readable.from(Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size)))

describe('request body', () => {
  it('restores a ~200 KB JSON body with French and Chinese characters split across chunks', async () => {
    const payload = sample(), bytes = Buffer.from(JSON.stringify(payload))
    expect(bytes.length).toBeGreaterThan(200_000)
    const text = await readBodyText(chunked(bytes), 600_000)
    expect(text).not.toContain('�')
    expect(JSON.parse(text)).toEqual(payload)
  })
  it('rejects bodies over the byte limit with the caller\'s error', async () => {
    const error = new Error('自编：过大')
    await expect(readBodyBytes(chunked(Buffer.alloc(1_001)), 1_000, () => error)).rejects.toBe(error)
    expect((await readBodyBytes(chunked(Buffer.alloc(1_000)), 1_000)).length).toBe(1_000)
  })
})
