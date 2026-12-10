// @vitest-environment node
import { createCanvas } from '@napi-rs/canvas'
import { expect, it } from 'vitest'
import { detectUnderlines, insertUnderlines } from '../../scripts/content/books/underlines.mjs'
import { alignExercise, ellipsisAnswers } from '../../scripts/content/books/alignment.mjs'
import { normalizeBlanks } from '../../scripts/content/books/parsers.mjs'

const item = (n, text) => ({ n, ...normalizeBlanks(text), layout: { lineIds: [`q${n}`] } })
const exercise = (items, extra = {}) => ({ page: 41, number: 3, kind: 'fill-blank', instruction: 'Complétez.', items, warnings: [], ...extra })
const answer = (texts, extra = {}) => ({ id: 'key', page: 41, number: 3, items: texts.map((text, i) => ({ n: i + 1, text })), split: 'numbered', raw: '', ...extra })

it('requires both an answer starting at 2 and evidence of a completed first item', () => {
  const e = exercise([item(1, 'Le chat dort.'), item(2, 'Le chien ___.')]), a = answer(['joue'], { items: [{ n: 2, text: 'joue' }] })
  const aligned = alignExercise(e, [a])
  expect(aligned.status).toBe('items-aligned'); expect(aligned.items.map((i) => i.n)).toEqual([2])
  expect(aligned.examples[0]).toMatchObject({ n: 1, role: 'example' })
  expect(e.items).toHaveLength(2)
  expect(alignExercise(exercise([item(1, 'Le chat dort'), item(2, 'Le chien ___.')]), [a]).status).toBe('items-aligned')
  expect(alignExercise(exercise([item(1, 'Le chat ...'), item(2, 'Le chien ___.')]), [a]).status).toBe('items-partial')
  expect(alignExercise(exercise([item(1, 'Le chat ___.'), item(2, 'Le chien ___.')]), [a]).status).toBe('items-partial')
  expect(alignExercise(exercise([item(1, 'Où est le chat ?'), item(2, 'Le chien ___.')]), [a]).status).toBe('items-partial')
})
it('handles a recognized handwritten example and a completed model above empty response lines', () => {
  const a = answer([], { items: [{ n: 2, text: 'Nous jouons' }] })
  expect(alignExercise(exercise([{ ...item(1, 'Nous lisons'), handwritten: true }, item(2, 'Nous ___')]), [a]).status).toBe('items-aligned')
  expect(alignExercise(exercise([item(1, 'Nous lisons'), item(2, '___')], { kind: 'transform' }), [a]).examples[0].role).toBe('example')
})
it('restores the old inferred example when the key actually includes item 1', () => {
  const e = exercise([item(2, 'Le chien ___')], { examples: [{ ...item(1, 'Le chat dort.'), evidence: 'completed-first-item', review: 'pending-image-check' }] })
  const aligned = alignExercise(e, [answer(['dort', 'joue'])])
  expect(aligned.items).toHaveLength(2); expect(aligned.examples).toHaveLength(0)
  expect(aligned.reasons).toContain('blanks-not-recognized')
})
it('maps ellipsis-separated answers to each image/OCR blank, retaining exact order', () => {
  const a = answer([], { raw: '. ici … là ... demain ...', split: 'raw' })
  const aligned = alignExercise(exercise([item(1, 'Je suis ___ et tu es ___.'), item(2, 'Nous partons ___.')]), [a])
  expect(aligned.status).toBe('items-aligned')
  expect(aligned.units.map((u) => [u.id, u.answer])).toEqual([['1:b1', 'ici'], ['1:b2', 'là'], ['2:b1', 'demain']])
  expect(alignExercise(exercise([item(1, 'Je suis ___.')]), [a]).reasons).toContain('different-blank-counts')
  expect(ellipsisAnswers('une phrase sans séparateur')).toBeNull()
  expect(ellipsisAnswers('ici … (ou : là)')).toBeNull()
})
it.each([
  ['free-expression', (e) => { e.kind = 'free' }, (a) => a],
  ['duplicate-answer-key', () => {}, (a) => [a, { ...a, id: 'second' }]],
  ['different-item-numbers', () => {}, (a) => ({ ...a, items: [{ n: 4, text: 'ici' }] })],
  ['exercise-structure-ambiguous', (e) => { e.warnings = ['unassigned-body-lines'] }, (a) => a],
])('keeps %s partial instead of accepting equal counts', (reason, change, answers) => {
  const e = exercise([item(1, 'Nous sommes ___.')]); change(e)
  expect(alignExercise(e, [answers(answer(['ici']))].flat()).reasons).toContain(reason)
})
it('detects authored thin dark/grey lines and rejects dashes, text, thick blocks and frame edges', () => {
  const c = createCanvas(600, 400), ctx = c.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 600, 400)
  ctx.fillStyle = '#333'; ctx.fillRect(100, 80, 90, 2); ctx.fillStyle = '#aaa'; ctx.fillRect(300, 120, 120, 2)
  ctx.fillStyle = 'black'; ctx.fillRect(80, 170, 9, 2); ctx.fillRect(100, 200, 150, 30)
  ctx.fillRect(30, 250, 520, 2); ctx.fillRect(30, 230, 2, 80); ctx.fillRect(548, 230, 2, 80)
  ctx.font = '18px serif'; ctx.fillText('abc DEF 123', 50, 350)
  const found = detectUnderlines(ctx.getImageData(0, 0, 600, 400), { lineHeight: 20 })
  expect(found.map((b) => [b.x, b.y, b.width])).toEqual([[100, 80, 90], [300, 120, 120]])
})
it('inserts two separate adjacent blanks, preserves original text, and refuses unknown character offsets', () => {
  const p = { role: 'questions', pdfPage: 1, pngHash: 'hash', lines: [{ id: 'q1', text: '1. Nous', bbox: { x: 30, y: 30, width: 70, height: 20 } },
    { id: 'q2', text: 'Texte fusionné entier', bbox: { x: 30, y: 90, width: 280, height: 20 } }] }
  const d = insertUnderlines(p, [{ x: 110, y: 46, width: 45, height: 2 }, { x: 165, y: 46, width: 45, height: 2 }, { x: 110, y: 106, width: 60, height: 2 }])
  expect(d.segments.map((s) => s.status)).toEqual(['inserted', 'inserted', 'text-overlap'])
  expect(normalizeBlanks(d.lines[0].text).blanks).toBe(2)
  expect(d.lines[1].text).toBe(p.lines[1].text); expect(p.lines[0].text).toBe('1. Nous')
  expect(alignExercise(exercise([item(2, 'Texte fusionné entier ___')]), [answer(['ici'], { items: [{ n: 2, text: 'ici' }] })], { page: { blankDetection: d } }).reasons).toContain('underline-position-ambiguous')
  const merged = { ...p, lines: [{ ...p.lines[1], text: 'Une ligne ___ avec un autre trou' }] }
  expect(insertUnderlines(merged, [{ x: 110, y: 106, width: 45, height: 2 }, { x: 210, y: 106, width: 45, height: 2 }]).segments.every((s) => s.status === 'text-overlap')).toBe(true)
})
