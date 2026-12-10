import { describe, expect, it } from 'vitest'
import { isExactFrenchAnswer, normalizeFrenchAnswer } from './answerValidation'

describe('French answer validation', () => {
  it('normalizes punctuation, apostrophes, casing, and whitespace', () => {
    expect(normalizeFrenchAnswer('  L’AMI,  ')).toBe("l'ami")
    expect(isExactFrenchAnswer('Elle est prête !', 'elle est prête')).toBe(true)
  })

  it('does not erase accents or accept an empty answer', () => {
    expect(isExactFrenchAnswer('elle est prete', 'elle est prête')).toBe(false)
    expect(isExactFrenchAnswer('   ', 'être')).toBe(false)
  })
})
