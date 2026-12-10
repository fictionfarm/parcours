import { expect, test } from 'vitest'
import { cahiersArticleLevel } from './private-library.mjs'
import { inC1Pool } from './taskMaterials.mjs'

test('Cahiers levels: B2 by default, C1 from 1500 words, B1 only for a short letters/news column', () => {
  expect(cahiersArticleLevel({ wordCount: 300 })).toBe('B2')
  expect(cahiersArticleLevel({ wordCount: 300, section: 'Éditorial' })).toBe('B2')
  expect(cahiersArticleLevel({ wordCount: 350, section: 'Courrier des lecteurs' })).toBe('B1')
  expect(cahiersArticleLevel({ wordCount: 450, section: 'Courrier des lecteurs' })).toBe('B2')
  expect(cahiersArticleLevel({ wordCount: 899 })).toBe('B2')
  expect(cahiersArticleLevel({ wordCount: 1500, section: 'Journal' })).toBe('C1')
  expect(inC1Pool({ kind: 'cahiers', level: 'C1', wordCount: 3200, section: '' })).toBe(true)
})
