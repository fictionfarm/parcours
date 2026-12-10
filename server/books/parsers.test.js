// @vitest-environment node
import { expect, it } from 'vitest'
import { exerciseMarker, normalizeBlanks, splitItems, splitExercises, splitAnswers, splitAnswerItems, collectChapters, exerciseKind, compareExerciseCounts } from '../../scripts/content/books/parsers.mjs'
import { makeReport } from '../../scripts/content/books/report.mjs'
import { numberPages } from '../../scripts/content/books/numbering.mjs'
import { pairExercises } from '../../scripts/content/books/pairing.mjs'
import { candidateMappings } from '../../scripts/content/books/candidates.mjs'

// Every sentence and page here is authored for this test, not transcribed from a book.
const line = (text, y, x = 50, extra = {}) => ({ id: `l-${x}-${y}`, text, confidence: 0.9, bbox: { x, y, width: 200, height: 16 }, ...extra })
const page = (lines, extra = {}) => ({ width: 600, height: 800, pdfPage: 1, page: 31, accuracy: 'ocr', lines, ...extra })
const book = { book: 'gp-intermediaire', title: 'Authored test book' }

it.each(['①', '❶', '➊', '(1)', '[1]', '1'])('recognizes an exercise marker %s without confusing a numbered subitem', (mark) => {
  expect(exerciseMarker(`${mark} Complétez le jardin.`)).toMatchObject({ number: 1, rest: 'Complétez le jardin.' })
  expect(exerciseMarker('1. Le jardin est ouvert.')).toBeNull()
  expect(exerciseMarker('1. Que préférez-vous ?')).toBeNull()
})
it('finds the instruction after quoted options without treating dotted subquestions as exercise headings', () => {
  expect(exerciseMarker('2 « ici » ou « là ». Complétez.')).toMatchObject({ number: 2 })
  expect(exerciseMarker('2. Répondez ensuite.')).toBeNull()
})
it('normalizes underscore runs and counts separate blanks', () => {
  expect(normalizeBlanks('Elle ____ ici, puis ＿＿＿ ailleurs; _ _ _ demain.')).toEqual({ text: 'Elle ___ ici, puis ___ ailleurs; ___ demain.', blanks: 3 })
})
it('merges continuations within columns and orders the items numerically', () => {
  const result = splitItems([line('1. Le vélo ___', 100), line('3. La tasse ___', 100, 340), line('dans le jardin.', 120), line('sur la table.', 120, 340), line('2. Le sac ___ ici.', 145), line('4. Le livre ___ là.', 145, 340)])
  expect(result.items.map((i) => i.n)).toEqual([1, 2, 3, 4])
  expect(result.items[0].text).toBe('Le vélo ___\ndans le jardin.')
  expect(result.items[2].text).toBe('La tasse ___\nsur la table.')
  expect(result.unassigned).toEqual([])
})
it('separates a tagged printed example and retains its source lines', () => {
  const result = splitExercises([page([line('① Complétez les phrases.', 70), line('Le jardin est calme.', 100, 50, { role: 'printed-example' }), line('2. La maison ____ calme.', 130)])], book)
  expect(result.exercises[0]).toMatchObject({ id: 'gp-intermediaire:p31:e1', accuracy: 'ocr', gradingEligible: false, example: { text: 'Le jardin est calme.', source: 'printed-example' }, items: [{ n: 2, text: 'La maison ___ calme.', blanks: 1 }] })
})
it('flags an inferred completed first example, and does not remove completed choice items', () => {
  const body = [line('1. La maison est ici.', 120), line('2. Le vélo ___ ici.', 150)]
  const result = splitExercises([page([line('① Complétez les phrases.', 70), ...body])], book).exercises[0]
  expect(result.example.review).toBe('pending-image-check')
  expect(result.warnings).toContain('example-inferred')
  expect(splitExercises([page([line('① Choisissez le mot.', 70), ...body])], book).exercises[0].items).toHaveLength(2)
})
it('uses coordinates to join a plain disk number with its instruction', () => {
  const result = splitExercises([page([line('1', 70, 50, { bbox: { x: 50, y: 70, width: 15, height: 16 } }), line('Complétez le texte.', 70, 90), line('1. La rivière ___ ici.', 100)])], book)
  expect(result.exercises[0].number).toBe(1)
  expect(result.exercises[0].items[0].blanks).toBe(1)
})
it('keeps entire side-by-side exercises separate before a full-width exercise', () => {
  const result = splitExercises([page([line('① Complétez ici.', 60), line('② Complétez là.', 60, 330),
    line('1. Le vélo ___ .', 100), line('1. Le sac ___ .', 100, 330), line('2. Le banc ___ .', 130), line('2. Le bol ___ .', 130, 330),
    line('③ Complétez le reste.', 220), line('1. Le lac ___ .', 260), line('2. La mer ___ .', 260, 330)])], book)
  expect(result.exercises.map((e) => [e.number, e.items.length])).toEqual([[1, 2], [2, 2], [3, 2]])
  expect(result.exercises[0].items[0].text).toContain('vélo')
  expect(result.exercises[1].items[0].text).toContain('sac')
})
it('keeps uncertain kinds as other and recognizes explicit free expression', () => {
  expect(exerciseKind('Observez ce dessin.')).toBe('other')
  expect(exerciseKind('Continuez librement.')).toBe('free')
  expect(exerciseKind('Associez les mots.')).toBe('match')
  expect(exerciseKind('Transformez selon le modèle.')).toBe('transform')
})
it('splits numbered answers without inventing items from omitted phrases or alternatives', () => {
  expect(splitAnswerItems('2. près du lac. – 3. dans le parc / au jardin.').items).toEqual([{ n: 2, text: 'près du lac.' }, { n: 3, text: 'dans le parc / au jardin.' }])
  expect(splitAnswerItems('… au lac. … au jardin.')).toMatchObject({ items: [], split: 'raw' })
  expect(splitAnswerItems('Réponses possibles : 1. au lac. – 2. au jardin.').items).toHaveLength(2)
  expect(splitAnswerItems('1. au lac. – 1. au jardin.').split).toBe('raw-ambiguous-numbering')
})
it('retains answer context across adjacent pages, but resets at a gap or a chapter boundary', () => {
  const a = page([line('Chapitre 2 Le jardin', 30), line('Exercices p. 31', 65), line('① 1. au lac. – 2. au parc.', 100)], { pdfPage: 4 })
  const b = page([line('② 1. sous la table.', 60), line('Chapitre 3 La cuisine', 150), line('③ 1. une tasse.', 180)], { pdfPage: 5 })
  const c = page([line('① 1. une fleur.', 60)], { pdfPage: 8 })
  const { answers } = splitAnswers([a, b, c], book)
  expect(answers.map((r) => r.page)).toEqual([31, 31, null, null])
  expect(answers[0].items).toHaveLength(2)
  expect(answers[2].chapter.number).toBe(3)
  expect(answers[3].chapter.number).toBeNull()
})
it('collects chapters from lesson headers and answer references without using answer TOC pages as question pages', () => {
  const result = collectChapters([page([line('2 LE JARDIN', 40)])], [page([line('Chapitre 2 Le jardin', 40), line('Exercices p. 33', 70)])])
  expect(result.chapters).toMatchObject([{ number: 2, startPage: 31, endPage: 33, rangeBasis: 'observed-pages-only', review: 'pending-claude' }])
})
it('infers footer offset, records unknown fronts, and quarantines a supplied-rule conflict', () => {
  const pages = [page([], { pdfPage: 1 }), page([line('trente et un • 31', 760)], { pdfPage: 4 }), page([line('32 • trente-deux', 760)], { pdfPage: 5 })]
  const numbered = numberPages(pages)
  expect(numbered.pages.map((p) => p.page)).toEqual([null, 31, 32])
  expect(numbered.printedPageOffset.offset).toBe(27)
  const conflict = numberPages(pages, { offset: 2, validFromPdfPage: 4, evidence: 'authored fixture' })
  expect(conflict.pages[1].page).toBeNull()
  expect(conflict.issues[0].type).toBe('printed-page-conflict')
})
it('accepts the rule page among footer candidates and applies range-specific offsets', () => {
  const pages = [page([line('3', 750), line('14', 760)], { pdfPage: 13 }), page([], { pdfPage: 27 }), page([line('29', 760)], { pdfPage: 28 }), page([], { pdfPage: 30 })]
  const numbered = numberPages(pages, [{ offset: 1, validFromPdfPage: 1, validToPdfPage: 27, evidence: 'authored fixture' }, { offset: 1, validFromPdfPage: 28, validToPdfPage: 40, evidence: 'authored fixture' }])
  expect(numbered.pages.map((p) => [p.page, p.pageEvidence])).toEqual([[14, 'footer'], [28, 'offset'], [29, 'footer'], [31, 'offset']])
  const shifted = numberPages([page([], { pdfPage: 20 }), page([line('30', 760)], { pdfPage: 29 })], [{ offset: 0, validFromPdfPage: 1, validToPdfPage: 27, evidence: 'a' }, { offset: 1, validFromPdfPage: 28, evidence: 'b' }])
  expect(shifted.pages.map((p) => p.page)).toEqual([20, 30])
  expect(shifted.printedPageOffset.rule).toContain('PDF 28–末页')
  expect(numberPages([page([line('3', 750), line('9', 760)], { pdfPage: 13 })], { offset: 1, validFromPdfPage: 1, evidence: 'a' }).pages[0].page).toBeNull()
})
it('does not mistake a footer year or conflicting duplicated page numbers for usable pagination', () => {
  expect(numberPages([page([line('Copyright 2026', 760)])]).pages[0].page).toBeNull()
  const result = numberPages([page([line('31', 760)], { pdfPage: 1 }), page([line('31', 760)], { pdfPage: 2 })])
  expect(result.pages.map((p) => p.page)).toEqual([null, null])
})

const exercise = (number, options = {}) => ({ id: `e${number}`, page: 31, number, kind: 'fill-blank', items: [{ n: 1, text: '___', blanks: 1 }], layout: { image: 'pages/1.png' }, ...options })
const answer = (number, options = {}) => ({ id: `a${number}`, page: 31, number, items: [{ n: 1, text: 'ici' }], layout: { images: ['answer-pages/1.png'] }, ...options })
it('reports all five pairing states, with no grading eligibility implied by paired', () => {
  const es = [exercise(1), exercise(2), exercise(3), exercise(4, { kind: 'free' })]
  const as = [answer(1), answer(2, { items: [] }), answer(5)]
  const result = pairExercises(es, as)
  expect(result.statistics).toEqual({ paired: 1, 'count-mismatch': 1, 'no-answer': 1, 'no-exercise': 1, free: 1 })
  expect(es[1].pairing.reasons).toContain('answer-items-unsplit')
})
it('accepts per-blank counts, refuses duplicate keys and mismatched explicit item numbers', () => {
  expect(pairExercises([exercise(1, { items: [{ n: 1, blanks: 2 }] })], [answer(1, { items: [{ n: 1 }, { n: 2 }] })]).statistics.paired).toBe(1)
  expect(pairExercises([exercise(1)], [answer(1), answer(1, { id: 'duplicate' })]).statistics['count-mismatch']).toBe(1)
  expect(pairExercises([exercise(1)], [answer(1, { items: [{ n: 2 }] })]).statistics['count-mismatch']).toBe(1)
})
it('separates sample out-of-scope answers from genuinely missing exercises', () => {
  const result = pairExercises([exercise(1)], [answer(1), answer(2), answer(3, { page: 95 })], { scopePages: [31] })
  expect(result.statistics['no-exercise']).toBe(1)
  expect(result.excludedAnswers).toEqual(['a3'])
})
it('writes only reviewable lexical candidates, leaving unsupported chapters unmapped', () => {
  const result = candidateMappings([{ number: 1, title: 'Le futur simple' }, { number: 2, title: 'Les papillons' }], [{ key: 'futur-simple', label: 'future', level: 'A2' }], [{ book: 'latelier-a2', unit: '1', title: 'Demain', evidence: [{ text: 'Le futur simple', page: 23, lineId: 'line-3' }] }])
  expect(result[0]).toMatchObject({ applied: false, review: 'pending-claude', grammarPoints: [{ key: 'futur-simple' }], textbookUnits: [{ unit: '1' }] })
  expect(result[1].grammarPoints).toEqual([])
  expect(result[1].textbookUnits).toEqual([])
})

// Review 1: authored examples only; no private book excerpts.
const disk = (number, x, y, extra = {}) => ({ id: `c-${x}-${y}`, bbox: { x, y, width: 36, height: 20 }, recognizedNumber: number, numberSource: number === null ? 'order' : 'vision', ...extra })
it('uses image markers when OCR omitted the exercise numbers, preserving number provenance', () => {
  const p = page([line('Complétez ici.', 80, 100), line('1. Le lac ___ .', 120), line('Transformez ceci.', 250, 100), line('1. La maison est petite.', 290)], {
    circleMarkers: [disk(1, 50, 78), disk(null, 50, 248)],
  })
  const es = splitExercises([p], book).exercises
  expect(es.map((e) => [e.number, e.numberSource])).toEqual([[1, 'vision'], [2, 'order']])
  expect(es[0].instruction).toBe('Complétez ici.')
  expect(es[0].items).toHaveLength(1)
})
it('chooses the closest text baseline on skewed pages, not the smallest x on the next line', () => {
  const p = page([line('Exercices p. 31', 30), line('1. ici - 2. là', 92, 101), line('suite.', 112, 100), line('1. bleu - 2. vert', 200, 100)], {
    circleMarkers: [disk(1, 50, 96), disk(2, 50, 199)],
  })
  const result = splitAnswers([p], book)
  expect(result.answers).toHaveLength(2)
  expect(result.answers[0].raw).toContain('1. ici - 2. là')
  expect(result.answers[0].raw).toContain('suite.')
  expect(result.answers[1].items).toHaveLength(2)
})
it('splits no-circle answer paragraphs starting at 1, resets at a target, and does not mistake V/F for chapters', () => {
  const result = splitAnswers([page([line('Chapitre 2 Le paysage', 25), line('Exercices p. 31', 55),
    line('1. V-2.F-3.V.', 100), line('1. rose / violet - 2. bleu', 155), line('ou vert.', 175), line('Exercices p. 33', 220), line('1. calme - 2. sombre', 255)])], book)
  expect(result.answers.map((a) => [a.page, a.number, a.numberSource])).toEqual([[31, 1, 'order'], [31, 2, 'order'], [33, 1, 'order']])
  expect(result.answers[0].items).toHaveLength(3)
  expect(result.answers[1].items[0].text).toBe('rose / violet')
  expect(collectChapters([], [page([line('1. F-2. V-3. F', 50), line('Exercices p. 33', 100)])]).chapters).toEqual([])
})
it('keeps an answer across a page break and binds the following circle to the same target', () => {
  const a = page([line('Exercices p. 31', 30), line('1. bleu - 2. vert', 100, 100)], { pdfPage: 4, circleMarkers: [disk(1, 50, 100)] })
  const b = page([line('ou jaune.', 35, 100), line('1. sombre - 2. clair', 100, 100), line('Exercices p. 33', 200), line('1. petit - 2. grand', 250, 100)], { pdfPage: 5, circleMarkers: [disk(null, 50, 100), disk(null, 50, 250)] })
  const result = splitAnswers([a, b], book)
  expect(result.answers.map((x) => [x.page, x.number])).toEqual([[31, 1], [31, 2], [33, 1]])
  expect(result.answers[0].layout.images).toEqual(['answer-pages/4.png', 'answer-pages/5.png'])
  expect(result.answers[0].items[1].text).toContain('ou jaune.')
})
it('splits explicit repeated ellipsis/dash lists while preserving alternatives and ambiguous prose raw', () => {
  expect(splitAnswerItems('bleu … vert … rose').items.map((i) => i.text)).toEqual(['bleu', 'vert', 'rose'])
  expect(splitAnswerItems('... bleu ... vert ... rose ...').items.map((i) => i.text)).toEqual(['bleu', 'vert', 'rose'])
  expect(splitAnswerItems('bleu / azur - vert / olive').items).toHaveLength(2)
  expect(splitAnswerItems('… la phrase continue.').items).toEqual([])
})
it('does not split a phone number into a spurious answer item', () => {
  const result = splitAnswerItems('1. Appelez le 02 12 34 56 78. ... 2. Venez ici. ... 3. Restez là.')
  expect(result.items.map((i) => i.n)).toEqual([1, 2, 3])
  expect(result.items[0].text).toContain('02 12 34 56 78')
})
it('cross-checks page circle counts and includes both images for every mismatch', () => {
  const p = page([], { circleMarkers: [disk(1, 50, 100), disk(2, 50, 300)] })
  const result = compareExerciseCounts([p], [{ pdfPage: 1 }], { sections: [{ page: 31, circleIds: ['a'], blocks: 1, images: ['answer-pages/5.png'] }] })
  expect(result.issues[0]).toMatchObject({ type: 'exercise-count-mismatch', questionCircles: 2, answerCircles: 1,
    images: ['pages/1.png', 'answer-pages/5.png'] })
})
it('reports the 90% and 70% gates separately and includes all unmatched records, beyond three examples', () => {
  const pairs = Array.from({ length: 10 }, (_, i) => ({ exerciseId: `e${i}`, status: i < 6 ? 'paired' : 'count-mismatch', page: i < 9 ? i + 1 : 9, images: ['pages/1.png'], reasons: i < 6 ? [] : ['different-counts'] }))
  const manifest = { id: 'gp-intermediaire', documents: { questions: { exercisePages: [1,2,3,4,5,6,7,8,9,10] } }, issues: [], exerciseCounts: [], accuracy: 'ocr' }
  const report = makeReport(manifest, { pairs, excludedAnswers: [], statistics: { paired: 6, 'count-mismatch': 4, 'no-answer': 0, 'no-exercise': 0, free: 0 } }, '/scratch/book')
  expect(report.sampleAcceptance).toMatchObject({ parsedRatio: 0.9, pairedRatio: 0.6, coveragePassed: true, pairingPassed: false, targetPassed: false })
  expect(report.examples['count-mismatch']).toHaveLength(3)
  expect(report.unmatched).toHaveLength(4)
  expect(report.unmatched[0].images).toEqual(['/scratch/book/pages/1.png'])
})
it('rejoins row fragments and inline numbered items without losing source line IDs', () => {
  const result = splitItems([line('1. Le lac ___ . 2. Le port ___ .', 100), line('clair.', 130), line('3. Le bois ___', 170), line('vert.', 170, 290)])
  expect(result.items.map((i) => i.n)).toEqual([1, 2, 3])
  expect(result.items[2].text).toContain('vert.')
  expect(result.items[0].layout.lineIds).toContain('l-50-100')
})
it('keeps matching choices and introductory context separate from numbered questions', () => {
  const es = splitExercises([page([line('① Associez les phrases.', 60), line('Deux visiteurs parlent du jardin.', 90),
    line('1. Il est calme.', 130), line('a. Le jardin.', 130, 320), line('2. Elle est verte.', 160), line('b. La forêt.', 160, 320)])], book).exercises
  expect(es[0].items).toHaveLength(2)
  expect(es[0].choices).toHaveLength(2)
  expect(es[0].context).toHaveLength(1)
  expect(es[0].warnings).not.toContain('unassigned-body-lines')
})
