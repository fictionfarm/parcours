import { describe, expect, it } from 'vitest'
import { SourceRefError, sourceKey, sourceLabel, sourceRef } from './sourceRef.mjs'

describe('sourceRef', () => {
  const page = { kind: 'textbook', id: 'latelier-b2', unit: '3', page: 54, label: "L'atelier B2" } as const

  it('keeps the known fields and drops the rest', () => {
    expect(sourceRef({ ...page, extra: 'x' })).toEqual(page)
  })

  it('builds a stable key and a readable label', () => {
    expect(sourceKey(page)).toBe('textbook:latelier-b2#u3#p54')
    expect(sourceLabel(page)).toBe("L'atelier B2 · U3 · p.54")
    expect(sourceKey({ kind: 'literature', id: 'maupassant-parure', paragraph: 0, label: 'La Parure' })).toBe('literature:maupassant-parure#¶0')
  })

  it('distinguishes two audio tracks on the same page without changing page keys', () => {
    expect(sourceKey({ ...page, media: 'audio-1' })).toBe('textbook:latelier-b2#u3#p54#maudio-1')
    expect(sourceKey({ ...page, media: 'audio-1' })).not.toBe(sourceKey({ ...page, media: 'audio-2' }))
    expect(() => sourceRef({ ...page, media: '../invalid' })).toThrow(SourceRefError)
  })

  it.each([
    { ...page, kind: 'video' },
    { ...page, id: 'Latelier B2' },
    { ...page, page: -1 },
    { ...page, page: 1.5 },
    { ...page, label: ' ' },
    { ...page, unit: 'unit three' },
  ])('rejects %j', (input) => {
    expect(() => sourceRef(input)).toThrow(SourceRefError)
  })
})
