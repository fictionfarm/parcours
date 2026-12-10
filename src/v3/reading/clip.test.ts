import { expect, test } from 'vitest'
import { clip } from './clip'

test('a short quote is kept whole; a long one is cut between words', () => {
  expect(clip('  Elle marche.  ')).toBe('Elle marche.')
  const long = 'Les enfants assoupis près du feu '.repeat(10)
  const cut = clip(long)
  expect(cut.length).toBeLessThanOrEqual(221)
  expect(cut.endsWith('…')).toBe(true)
  expect(long.startsWith(cut.slice(0, -1) + ' ')).toBe(true)
})
