import { describe, expect, it } from 'vitest'
import { countFrenchWords } from '@/lib/frenchWordCount'

describe('French word count', () => {
  it('supports accents and both apostrophes', () => {
    expect(countFrenchWords("J'apprends aujourd’hui à écrire en français.")).toBe(6)
  })

  it('keeps a hyphenated expression as one token by documented policy', () => {
    expect(countFrenchWords("C'est-à-dire : très bien !")).toBe(3)
  })

  it('does not produce NaN for empty content', () => expect(countFrenchWords('')).toBe(0))
})
