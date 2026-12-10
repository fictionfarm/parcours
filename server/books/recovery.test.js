// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { recoverPageLayout, recoverExamples, recoverAnswer, recoverCommaKey } from '../../scripts/content/books/recovery.mjs'
import { splitItems, splitExercises, splitAnswers, normalizeBlanks } from '../../scripts/content/books/parsers.mjs'
import { alignExercise, alignmentSummary } from '../../scripts/content/books/alignment.mjs'
import { pairExercises } from '../../scripts/content/books/pairing.mjs'
import { classifyAnswerType } from '../../scripts/content/books/answer-rules.mjs'
import { runRealign } from '../../scripts/content/books/realign.mjs'
import { readAlignedBook } from '../../scripts/content/books/aligned-input.mjs'
import { writeJson, fileHash } from '../../scripts/content/books/storage.mjs'
import { blindRequest, runBlindCheck } from '../../scripts/content/books/blind-check.mjs'
import { classifyResult } from '../../scripts/content/books/blind-results.mjs'
import { runBank } from '../../scripts/content/books/bank.mjs'

const line = (id, text, x, y, width = 100) => ({ id, text, bbox: { x, y, width, height: 20 } })
const item = (n, text) => ({ n, ...normalizeBlanks(text) })
const exercise = { page: 12, number: 1, kind: 'transform', instruction: 'Transformez selon le modèle.', warnings: [], items: [item(1, 'Je cours.')] }
const answer = { id: 'key', page: 12, number: 1, split: 'numbered', raw: '1. Nous courons.', items: [{ n: 1, text: 'Nous courons.' }] }

it('recovers complete numbered items after an unnumbered preamble, preserving it as context', () => {
  const e = { ...exercise, examples: [{ text: 'Il lit, ils lisent.', evidence: 'leading-model', review: 'pending-image-check' }] }
  const prepared = recoverExamples(e, answer)
  expect(prepared.context).toEqual([{ text: 'Il lit, ils lisent.', lineIds: [] }])
  expect(alignExercise(prepared, [answer]).status).toBe('items-aligned')
  expect(e.examples).toHaveLength(1)
  expect(recoverExamples(e, { ...answer, items: [{ n: 2, text: 'x' }] })).toEqual(e)
})
it('confirms a completed dialogue example even when a typographic ellipsis follows its question', () => {
  const e = { ...exercise, items: [item(2, '- Tu dors ? - ___')], examples: [{ n: 1, text: '- Il lit ?... - Oui, il lit.', evidence: 'completed-first-item', review: 'pending-image-check' }] }
  const key = { ...answer, items: [{ n: 2, text: 'Oui, je dors.' }] }
  expect(alignExercise(recoverExamples(e, key), [key]).status).toBe('items-aligned')
  e.examples[0].text = '- Il lit ?'
  expect(alignExercise(recoverExamples(e, key), [key]).status).toBe('items-partial')
})
it('places cached blank fragments in their own column without hiding the following item number', () => {
  const page = { lines: [line('a', '1. Ici', 40, 100), line('b', '2. Là', 400, 100)], blankDetection: { segments: [
    { id: 'blank-a', status: 'inserted', lineIds: ['b'], side: 'before', bbox: { x: 150, y: 116, width: 200, height: 2 } },
    { id: 'blank-b', status: 'no-text-anchor', lineIds: [], bbox: { x: 600, y: 116, width: 180, height: 2 } },
  ] } }
  const parsed = splitItems(recoverPageLayout(page).lines)
  expect(parsed.unassigned).toEqual([])
  expect(parsed.items.map((i) => [i.n, i.text, i.blanks])).toEqual([[1, 'Ici\n___', 1], [2, 'Là\n___', 1]])
  expect(page.lines).toHaveLength(2)
})
it('uses cached standalone response lines; neither duplicates one OCR underscore nor guesses an overlapping stroke', () => {
  const page = { lines: [line('a', '1. Ici _', 40, 100)], blankDetection: { segments: [
    { id: 'blank-a', status: 'no-text-anchor', lineIds: [], bbox: { x: 138, y: 116, width: 100, height: 2 } },
    { id: 'overlap', status: 'text-overlap', lineIds: ['a'], bbox: { x: 80, y: 116, width: 50, height: 2 } },
  ] } }
  expect(recoverPageLayout(page).lines).toEqual(page.lines)
})
it('repairs colon numbering and avoids reading an answer reference number as a subquestion', () => {
  expect(recoverAnswer({ ...answer, raw: '1. V-2:F-3. V.', items: [] }).items.map((i) => [i.n, i.text])).toEqual([[1, 'V'], [2, 'F'], [3, 'V.']])
  expect(recoverAnswer({ ...answer, raw: '1. carte n° 3 - 2. carte n° 1.', items: [] }).items.map((i) => i.text)).toEqual(['carte n° 3', 'carte n° 1.'])
  const ambiguous = { ...answer, raw: '1. V-3:F', items: [] }
  expect(recoverAnswer(ambiguous)).toEqual(ambiguous)
})
it('maps a comma answer list only to the exact number of visible blanks in one continuous fill-in passage', () => {
  const e = { ...exercise, kind: 'fill-blank', instruction: 'Complétez le texte.', items: [item(1, 'Il ___ et elle ___.')] }
  const key = { ...answer, split: 'raw', items: [], raw: 'part, reste.' }
  const aligned = alignExercise(e, [recoverCommaKey(e, key)])
  expect(aligned.status).toBe('items-aligned')
  expect(aligned.units.map((u) => u.answer)).toEqual(['part', 'reste'])
  expect(recoverCommaKey(e, { ...key, raw: 'part, reste, vient' }).items).toEqual([])
  expect(recoverCommaKey({ ...e, instruction: 'Complétez le tableau.' }, key)).toEqual(key)
})

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function fixture({ fourth = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'books-recovery-test-')); roots.push(root)
  const source = join(root, 'source'), toc = join(root, 'toc'), results = join(root, 'results')
  const originals = []
  for (const book of ['gp-intermediaire', 'vp-a2b1', ...(fourth ? ['vp-b2c1'] : [])]) {
    const directory = join(source, 'books', book)
    const p = { role: 'questions', page: 12, pdfPage: 1, width: 600, height: 800, accuracy: 'ocr', lines: [
      line('header', '① Transformez selon le modèle.', 40, 50, 400), line('model', 'Il lit, ils lisent.', 40, 90, 300),
      line('q1', '1. Elle marche.', 40, 130, 300), line('q2', '② Choisissez une réponse.', 40, 200, 350), line('q3', '1. Le train arrive ici ou là.', 40, 240, 350),
      ...(fourth ? [line('q4', '③ Réécrivez au futur.', 40, 300, 350), line('q5', '1. Elle part', 40, 340, 100), line('q6', 'demain.', 400, 370, 100)] : []),
    ] }
    const ap = { ...p, role: 'answers', lines: [line('heading', 'Exercices p. 12', 40, 40), line('a', '① 1. Elles marchent.', 40, 100, 400), line('b', '② 1. ici.', 40, 200, 300),
      ...(fourth ? [line('c', '③ 1. Elle partira demain.', 40, 300, 350)] : [])] }
    const exercises = splitExercises([p], { book, title: 'Livre inventé' }).exercises
    const answers = splitAnswers([ap], { book, title: 'Livre inventé' }).answers
    const pairing = pairExercises(exercises, answers)
    for (const e of exercises) { e.itemAlignment = alignExercise(e, answers); Object.assign(e, classifyAnswerType(e, answers)) }
    expect(exercises[0].itemAlignment.status).toBe('items-partial')
    const old = exercises[1], request = JSON.parse(blindRequest(old).messages[1].content)
    const completion = { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'answered', answers: [{ id: '1', answer: 'ici' }] }) } }] }
    const record = { exerciseId: old.id, question: request, expected: old.itemAlignment.units, ...classifyResult(old, completion) }
    for (const batch of book === 'vp-b2c1' ? [] : ['first', 'second', ...(fourth ? ['third'] : [])]) await writeJson(join(results, 'books/.blind-check', book, batch, 'blind-check.json'), {
      book, batch, version: 3, answerRulesVersion: 2, model: 'authored-stub', complete: true,
      ...(batch === 'first' ? { rescore: { newRequests: 0 } } : {}), sampling: { selected: batch === 'first' ? [old.id] : [] }, results: batch === 'first' ? [record] : [],
      usage: { requests: 1, inputTokens: 100, outputTokens: 10, missingUsage: 0, estimateUsd: { offPeak: 0.01, peak: 0.02 } },
    })
    const report = { statistics: pairing.statistics, itemStatistics: alignmentSummary(exercises) }
    for (const [name, data] of Object.entries({ 'exercises.json': exercises, 'answers.json': answers, 'chapters.json': [], 'report.json': report, 'text/1.json': p })) await writeJson(join(directory, name), data)
    await mkdir(join(directory, 'pages')); await writeFile(join(directory, 'pages/1.png'), 'authored-image-placeholder')
    const files = Object.fromEntries(await Promise.all(['exercises.json', 'answers.json', 'chapters.json', 'report.json', 'text/1.json', 'pages/1.png'].map(async (name) => [name, await fileHash(join(directory, name))])))
    await writeJson(join(directory, 'manifest.json'), { id: book, title: 'Livre inventé', schemaVersion: 1, gradingEligible: false, files,
      documents: { questions: { pages: [{ pdfPage: 1, text: 'text/1.json' }] } }, statistics: pairing.statistics, itemStatistics: report.itemStatistics,
      answerRulesVersion: 2, itemAlignmentVersion: 1, underlineVersion: 1, importMode: 'full' })
    await writeJson(join(toc, `${book}.json`), { book, title: 'Livre inventé', review: 'approved', reviewedBy: 'Claude', chapters: [{ number: 1, title: 'Les actions', startPage: 12, endPage: 12, units: book === 'vp-b2c1' ? [] : ['latelier-a1:1'] }] })
    for (const name of ['manifest.json', ...Object.keys(files)]) originals.push([join(directory, name), await fileHash(join(directory, name))])
  }
  return { root, source, toc, results, originals }
}
it('round-trips a fresh offline overlay, preserves old batch snapshots, dry-runs only third candidates and rejects tampering', async () => {
  const f = await fixture(), to = join(f.root, 'aligned')
  const result = await runRealign({ fromContent: f.source, toc: f.toc, to })
  expect(result.books['gp-intermediaire']).toEqual({ before: { closedExercises: 1, closedItems: 1 }, after: { closedExercises: 2, closedItems: 2 } })
  const complete = vi.fn(() => { throw new Error('no requests') })
  const plan = await runBlindCheck({ fromContent: to, results: [f.results], to: join(f.root, 'third'), batch: 'third', dryRun: true, complete })
  expect(plan.map((p) => [p.sampling.selected, p.estimate.items])).toEqual([
    [['gp-intermediaire:p12:e1'], 1], [['vp-a2b1:p12:e1'], 1],
  ])
  expect(complete).not.toHaveBeenCalled()
  await runBank({ fromContent: to, results: [f.results], toc: f.toc, to: join(f.root, 'bank') })
  for (const [path, hash] of f.originals) expect(await fileHash(path)).toBe(hash)
  await expect(runRealign({ fromContent: f.source, toc: f.toc, to })).rejects.toThrow()
  const path = join(to, 'books/gp-intermediaire/exercises.json')
  await writeFile(path, (await readFile(path, 'utf8')) + ' ')
  await expect(readAlignedBook(join(to, 'books/gp-intermediaire'))).rejects.toThrow('哈希')
})
it('plans fourth across three books, excludes all older batches and admits the new book without earlier results', async () => {
  const f = await fixture({ fourth: true }), to = join(f.root, 'aligned')
  await runRealign({ fromContent: f.source, toc: f.toc, to })
  const complete = vi.fn(() => { throw new Error('no requests') })
  const options = { fromContent: to, results: [f.results], to: join(f.root, 'fourth'), batch: 'fourth', dryRun: true, complete }
  const plan = await runBlindCheck(options)
  expect(plan.map((p) => [p.book, p.sampling.selected.length])).toEqual([['gp-intermediaire', 1], ['vp-a2b1', 1], ['vp-b2c1', 3]])
  expect(plan[0].sampling.selected).toEqual(['gp-intermediaire:p12:e3'])
  expect(plan[2].estimate).toMatchObject({ exercises: 3, referenceRequests: 1, inputTokens: 300 })
  expect(plan[2].estimate.basis).toContain('vp-a2b1')
  expect(complete).not.toHaveBeenCalled()
  await expect(runBlindCheck({ ...options, batchSize: 101 })).rejects.toThrow('最多 100')
  const third = join(f.results, 'books/.blind-check/gp-intermediaire/third/blind-check.json')
  const state = JSON.parse(await readFile(third)); state.complete = false; await writeJson(third, state)
  await expect(runBlindCheck(options)).rejects.toThrow('third')
  state.complete = true; await writeJson(third, state)
  const bank = await runBank({ fromContent: to, results: [f.results], toc: f.toc, to: join(f.root, 'bank') })
  expect(bank.manifest.books.map((b) => b.id)).toContain('vp-b2c1')
  expect(bank.reports['vp-b2c1'].byUnit).toEqual({})
})
