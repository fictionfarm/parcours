// @vitest-environment node
import { expect, it } from 'vitest'
import { splitColumnItems, columnAnswer, recoverOverlaps, splitMeasuredLines } from '../../scripts/content/books/layout-recovery.mjs'
import { alignExercise } from '../../scripts/content/books/alignment.mjs'
import { footerAudit, verifyFullScope } from '../../scripts/content/books/run-review7.mjs'
import { recoverPageLayout } from '../../scripts/content/books/recovery.mjs'

const line = (id, text, x, y, width = 160) => ({ id, text, bbox: { x, y, width, height: 20 } })
it('groups measured fragments by column, reading left top-to-bottom before right', () => {
  const input = [line('r2', '4. Nora dort.', 400, 180), line('l2', '3. Sami lit.', 40, 180),
    line('r1', '2. Nora marche', 400, 100), line('l1', '1. Sami court', 40, 100),
    line('lc', 'au parc.', 70, 130), line('rc', 'au bord du lac.', 420, 130)]
  const parsed = splitColumnItems(input)
  expect(parsed.columns).toBe(2)
  expect(parsed.unassigned).toEqual([])
  expect(parsed.items.map((i) => [i.n, i.column, i.text])).toEqual([
    [1, 1, 'Sami court\nau parc.'], [3, 1, 'Sami lit.'], [2, 2, 'Nora marche\nau bord du lac.'], [4, 2, 'Nora dort.'],
  ])
  const e = { page: 12, number: 1, instruction: 'Réécrivez au futur.', kind: 'transform', items: parsed.items, warnings: [] }
  const a = { page: 12, number: 1, split: 'numbered', items: [1, 2, 3, 4].map((n) => ({ n, text: `Réponse ${n}.` })) }
  const mapped = columnAnswer(e, a)
  expect(alignExercise(mapped.exercise, [mapped.answer]).units.map((u) => [u.item, u.answer])).toEqual([[1, 'Réponse 1.'], [3, 'Réponse 3.'], [2, 'Réponse 2.'], [4, 'Réponse 4.']])
})
it('qualifies repeated numbers by independently measured question AND answer columns', () => {
  const ls = [line('l1', '1. Il part.', 40, 100), line('r1', '1. Elle vient.', 400, 100), line('l2', '2. Il court.', 40, 150), line('r2', '2. Elle lit.', 400, 150)]
  const parsed = splitColumnItems(ls)
  const e = { page: 12, number: 1, instruction: 'Réécrivez au futur.', kind: 'transform', items: parsed.items, warnings: ['duplicate-item-number'] }
  const a = { page: 12, number: 1, split: 'raw-ambiguous-numbering', raw: '1. partira 2. courra 1. viendra 2. lira', items: [] }
  const keys = [line('a1', '1. partira', 40, 100), line('a2', '2. courra', 40, 150), line('b1', '1. viendra', 400, 100), line('b2', '2. lira', 400, 150)]
  const mapped = columnAnswer(e, a, keys), aligned = alignExercise(mapped.exercise, [mapped.answer])
  expect(aligned.status).toBe('items-aligned')
  expect(aligned.items.map((i) => [i.n, i.printedNumber, i.column])).toEqual([[1, 1, 1], [2, 2, 1], [3, 1, 2], [4, 2, 2]])
  expect(aligned.units.map((u) => [u.id, u.answer])).toEqual([['1', 'partira'], ['2', 'courra'], ['3', 'viendra'], ['4', 'lira']])
  expect(columnAnswer(e, a, keys.slice(0, 2))).toBeNull()
  expect(columnAnswer(e, { ...a, items: [1, 2, 3, 4].map((n) => ({ n, text: 'x' })), split: 'numbered' })).toBeNull()
  expect(e.items.map((i) => i.n)).toEqual([1, 2, 1, 2])
})
it('does not classify non-overlapping indented paragraphs as two columns', () => {
  expect(splitColumnItems([line('a', '1. Texte.', 40, 100), line('b', '1. Autre texte.', 400, 300)]).columns).toBeUndefined()
})
it('restores a blank using its measured gap between word boxes, preserving an actual text overlap', () => {
  const l = line('a', 'Le train arrive.', 40, 100, 400)
  l.tokens = [{ start: 0, end: 2, text: 'Le', bbox: { x: 40, y: 100, width: 25, height: 20 } },
    { start: 3, end: 8, text: 'train', bbox: { x: 85, y: 100, width: 70, height: 20 } },
    { start: 9, end: 16, text: 'arrive.', bbox: { x: 350, y: 100, width: 90, height: 20 } }]
  const p = { lines: [l], blankDetection: { segments: [{ id: 's', lineIds: ['a'], status: 'text-overlap', bbox: { x: 190, y: 116, width: 130, height: 2 } }] } }
  const restored = recoverOverlaps(p)
  expect(restored.lines[0].text).toBe('Le train ___ arrive.')
  expect(restored.blankDetection.segments[0].status).toBe('recovered-position')
  expect(p.lines[0].text).toBe('Le train arrive.')
  p.blankDetection.segments[0].bbox = { x: 90, y: 116, width: 40, height: 2 }
  expect(recoverOverlaps(p).blankDetection.segments[0].status).toBe('text-overlap')
})
it('recognizes one edge underscore without duplicating it and refuses two strokes for that one blank', () => {
  const p = { lines: [line('a', '_ après.', 300, 100)], blankDetection: { segments: [
    { id: 's', status: 'text-overlap', lineIds: ['a'], bbox: { x: 140, y: 116, width: 175, height: 2 } },
  ] } }
  expect(recoverOverlaps(p).blankDetection.segments[0].status).toBe('recovered-position')
  expect(recoverOverlaps(p).lines).toEqual(p.lines)
  p.blankDetection.segments.push({ ...p.blankDetection.segments[0], id: 's2' })
  expect(recoverOverlaps(p).blankDetection.segments.map((s) => s.status)).toEqual(['text-overlap', 'text-overlap'])
})
it('does not add a detected stroke again when OCR saw its right end as a leading underscore', () => {
  const p = { lines: [line('left', '1. Elle est', 40, 100, 100), line('right', '_ à Lyon.', 300, 100)], blankDetection: { segments: [
    { id: 's', status: 'inserted', lineIds: ['left'], side: 'after', bbox: { x: 150, y: 116, width: 158, height: 2 } },
  ] } }
  const recovered = recoverPageLayout(recoverOverlaps(p)), parsed = splitColumnItems(recovered.lines)
  expect(parsed.items[0].blanks).toBe(1)
  expect(parsed.items[0].text).toBe('Elle est\n___ à Lyon.')
  expect(p.blankDetection.segments[0].status).toBe('inserted')
})
it('splits a cross-column line only with actual token positions, never character-width estimates', () => {
  const l = line('mixed', 'ici 3. Elle court.', 250, 100, 400)
  expect(splitMeasuredLines([l])).toEqual([l])
  l.tokens = [{ start: 0, end: 3, text: 'ici', bbox: { x: 250, y: 100, width: 30, height: 20 } },
    { start: 4, end: 6, text: '3.', bbox: { x: 400, y: 100, width: 20, height: 20 } },
    { start: 7, end: 11, text: 'Elle', bbox: { x: 430, y: 100, width: 45, height: 20 } },
    { start: 12, end: 18, text: 'court.', bbox: { x: 485, y: 100, width: 60, height: 20 } }]
  expect(splitMeasuredLines([l]).map((p) => [p.text, p.bbox.x])).toEqual([['ici', 250], ['3. Elle court.', 400]])
})
it('derives footer offsets from consistent observations and records conflicts without guessing', () => {
  const pages = [7, 8, 9].map((n) => ({ pdfPage: n, height: 800, lines: [line(`p${n}`, String(n - 3), 400, 750)] }))
  expect(footerAudit(pages)).toMatchObject({ printedPageOffset: { offset: -3, evidence: 'footer-consensus' }, footerObservations: 3, consistency: 1 })
  pages[2].lines[0].text = '50'
  expect(footerAudit(pages).printedPageOffset).toBeNull()
  expect(() => verifyFullScope({ documents: {} })).toThrow('209')
})
