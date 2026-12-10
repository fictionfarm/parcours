// @vitest-environment node
import { expect, it } from 'vitest'
import { cleanBookText, cleanInstruction, instructionFor, instructionReview, validateCorrections } from '../../scripts/content/books/display.mjs'

it('joins print wrapping, keeps dialogue/numbered lines and genuine transformation arrows', () => {
  expect(cleanBookText('La petite ville\nse trouve au nord.')).toBe('La petite ville se trouve au nord.')
  expect(cleanBookText('- Tu prends\nle train ?\n– Oui, à\nneuf heures.\n2. Paul reste.')).toBe('- Tu prends le train ?\n– Oui, à neuf heures.\n2. Paul reste.')
  expect(cleanBookText('un trajet lent => des ___\nune nuit calme → des ___')).toBe('un trajet lent => des ___ une nuit calme → des ___')
  expect(cleanBookText('-→ Il arrive\ndemain.')).toBe('Il arrive demain.')
  expect(cleanBookText('Il part -→ Il partira.')).toBe('Il part → Il partira.')
  expect(cleanBookText('Une décou-\nverte récente.')).toBe('Une découverte récente.')
})
it('repairs quote directions and spacing without guessing corrupt words', () => {
  expect(cleanInstruction('Avec « ici « , » là ».')).toEqual({ text: 'Avec « ici », « là ».', needsReview: false })
  expect(cleanInstruction('Avec « i% » ou #.').needsReview).toBe(true)
  expect(cleanInstruction('Avec « ici.').needsReview).toBe(true)
})
it('uses a matching correction before cleaned OCR; otherwise falls back to the chapter', () => {
  const e = { id: 'gp-intermediaire:p10:e1', page: 10, number: 1, sourceRef: { id: 'gp-intermediaire' }, instruction: 'Avec « i% ».' }
  const chapter = { title: 'La position' }, toc = { book: 'gp-intermediaire', chapters: [{ ...chapter, number: 2, startPage: 10, endPage: 11 }] }
  const review = instructionReview([e], toc)
  expect(review[0]).toMatchObject({ book: toc.book, chapter: 2, page: 10, number: 1, exerciseId: e.id, ocrInstruction: e.instruction, correctedInstruction: null })
  expect(instructionFor(e, chapter)).toBe(chapter.title)
  const corrections = validateCorrections({ version: 1, entries: [{ ...review[0], correctedInstruction: '  Avec « ici ». ' }] })
  expect(instructionFor(e, chapter, corrections)).toBe('Avec « ici ».')
  expect(() => instructionFor({ ...e, instruction: 'changed' }, chapter, corrections)).toThrow('过期')
  expect(() => instructionFor(e, chapter, [{ ...corrections[0], correctedInstruction: 'encore %' }])).toThrow('乱码')
  expect(() => validateCorrections({ version: 1, entries: [...corrections, ...corrections] })).toThrow('重复')
  expect(instructionFor({ ...e, instruction: 'Choisissez « ici « et » là ».' }, chapter)).toBe('Choisissez « ici » et « là ».')
})
