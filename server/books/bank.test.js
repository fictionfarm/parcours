// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { buildBookBank, bankAnswers, bankOutputRoot, runBank, parseBankArgs } from '../../scripts/content/books/bank.mjs'
import { blindRequest, sampleExercises, estimateRemaining, runBlindBatch } from '../../scripts/content/books/blind-check.mjs'
import { classifyResult } from '../../scripts/content/books/blind-results.mjs'
import { chapterForPage, validateToc } from './schema.mjs'
import { digest } from '../../scripts/content/books/storage.mjs'

const roots = []
async function temp() { const root = await mkdtemp(join(tmpdir(), 'book-bank-test-')); roots.push(root); return root }
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const book = 'gp-intermediaire'
function toc(id = book) { return { book: id, title: 'Livre inventé', review: 'approved', reviewedBy: 'Claude',
  chapters: [{ number: 1, title: 'La ville inventée', startPage: 10, endPage: 11, units: ['latelier-a1:1'] },
    { number: 'bilan-1', title: 'Bilan inventé', startPage: 12, endPage: 12, units: [] }] } }
function exercise({ number = 1, page = 10, kind = 'fill-blank', text = 'Elle visite ___.', answer = 'Oslo', instruction = 'Complétez.', choices = [], units, bookId = book } = {}) {
  return { id: `${bookId}:p${page}:e${number}`, kind, page, number, sourceRef: { kind: 'book', id: bookId, label: 'Livre inventé', page },
    itemAlignment: { status: 'items-aligned', instruction, context: [{ text: 'Un voyage inventé.' }], examples: [{ text: 'Je visite Riga.' }], choices,
      items: [{ n: 1, text }], units: units ?? [{ id: '1', item: 1, mode: 'item', answer }] } }
}
function batch(exercises, batchName = 'second') {
  return { version: 3, answerRulesVersion: 2, book: exercises[0]?.sourceRef.id ?? book, batch: batchName, model: 'authored-stub', complete: true,
    sampling: { selected: exercises.map((e) => e.id) },
    results: exercises.map((e) => {
      const completion = { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ status: 'answered', answers: e.itemAlignment.units.map((u) => ({ id: u.id, answer: u.answer })) }) } }] }
      return { exerciseId: e.id, question: JSON.parse(blindRequest(e).messages[1].content), expected: e.itemAlignment.units, ...classifyResult(e, completion) }
    }) }
}
function build(exercises, batches = [batch(exercises)], table = toc()) { return buildBookBank({ book, exercises, toc: table, batches }) }

it('uses printed boundary pages and assigns summaries without mapping them to units', () => {
  const table = validateToc(toc(), book)
  expect([9, 10, 11, 12, 13].map((p) => chapterForPage(table, p)?.number)).toEqual([undefined, 1, 1, 'bilan-1', undefined])
  const es = [exercise(), exercise({ page: 11 }), exercise({ page: 12 }), exercise({ page: 13 })]
  const { report, bank } = build(es)
  expect(report.chapters.map((c) => [c.exercises, c.questions])).toEqual([[2, 2], [1, 1]])
  expect(report.byUnit).toEqual({ 'latelier-a1:1': 2 })
  expect(report.unassigned).toEqual([{ id: es[3].id, page: 13 }])
  expect(bank[2].chapter.number).toBe('bilan-1')
  const empty = exercise(); empty.itemAlignment.items = []; empty.itemAlignment.units = []
  expect(build([empty], []).report.withoutItems).toEqual([{ id: empty.id, page: 10, reason: 'needsImage' }])
  table.chapters[1].units = ['latelier-a1:1']
  expect(() => validateToc(table, book)).toThrow('附录')
  const overlap = toc(); overlap.chapters[1].startPage = 11
  expect(() => validateToc(overlap, book)).toThrow('重叠')
})
it('admits only closed agree subitems; image/open/accent/disagreement/unclear are excluded independently', () => {
  const es = Array.from({ length: 6 }, (_, i) => exercise({ number: i + 1 }))
  es[4].itemAlignment.instruction = 'Imaginez une ville.'
  es[5].itemAlignment.instruction = 'Regardez la photo et complétez.'
  const state = batch(es)
  for (const [i, status] of ['close-accent', 'disagree', 'unclear'].entries()) state.results[i + 1].items[0].status = status
  const { bank, report } = build(es, [state])
  expect(bank).toHaveLength(1)
  expect(report.excludedItems).toEqual({ 'close-accent': 1, disagree: 1, unclear: 1, open: 1, needsImage: 1 })
})
it('retains original context and examples, stable IDs, cloze fragments and complete sentence keys', () => {
  const es = [exercise({ text: 'Elle ___ à Oslo.', answer: 'Elle voyage à Oslo.' }),
    exercise({ number: 2, kind: 'transform', instruction: 'Réécrivez au futur.', text: 'Il marche.', answer: 'Il marchera.' })]
  const { bank } = build(es)
  expect(bank[0]).toMatchObject({ id: 'book:gp-intermediaire:p10:e1:1', type: 'cloze', prompt: 'Elle ___ à Oslo.', answers: ['voyage'], context: ['Un voyage inventé.', '→ 本题'], examples: ['Je visite Riga.'], accuracy: 'blind-agreed' })
  expect(bank[1]).toMatchObject({ type: 'sentence', prompt: 'Il marche.', answers: ['Il marchera'] })
  expect(build(es.toReversed()).bank.map((q) => q.id).sort()).toEqual(bank.map((q) => q.id).sort())
  expect(bankAnswers(' ... étonné(e) / surpris(e) ... ')).toEqual(['étonné', 'étonnée', 'surpris', 'surprise'])
  expect(bankAnswers('un/une')).toEqual(['un', 'une'])
  expect(bankAnswers('1/2')).toEqual(['1/2'])
})
it('splits proven ordered blanks without putting another blank answer in the prompt', () => {
  const e = exercise({ text: 'Elle ___ ici et il ___ là.', units: [{ id: '1:b1', item: 1, blank: 1, mode: 'blank', answer: 'reste' }, { id: '1:b2', item: 1, blank: 2, mode: 'blank', answer: 'travaille' }] })
  const { bank } = build([e])
  expect(bank.map((q) => q.id)).toEqual(['book:gp-intermediaire:p10:e1:1:1', 'book:gp-intermediaire:p10:e1:1:2'])
  expect(bank.map((q) => q.prompt)).toEqual(['Elle ___ ici et il … là.', 'Elle … ici et il ___ là.'])
  expect(bank.map((q) => q.answers)).toEqual([['reste'], ['travaille']])
  expect(bank.every((q) => q.context.at(-1) === '→ 本题')).toBe(true)
  const wrong = batch([e]); wrong.results[0].items[0].comparisons[1].status = 'disagree'
  expect(build([e], [wrong]).bank).toEqual([])
  const grouped = exercise({ text: e.itemAlignment.items[0].text, answer: 'reste ... travaille' })
  expect(build([grouped]).bank.map((q) => q.answers)).toEqual([['reste'], ['travaille']])
})
it('accepts structured single options, never inline guesses or multiple selections', () => {
  const es = [exercise({ kind: 'choose', text: 'Lequel est une ville ?', instruction: 'Choisissez une réponse.', answer: 'Oslo', choices: [{ text: 'Oslo' }, { text: 'demain' }] }),
    exercise({ number: 2, kind: 'choose', text: 'Elle vient demain Oslo hier.', answer: 'Oslo' }),
    exercise({ number: 3, kind: 'choose', text: 'Deux villes ?', instruction: 'Choisissez les deux réponses.', answer: 'Oslo / Riga', choices: [{ text: 'Oslo' }, { text: 'Riga' }] }),
    exercise({ number: 4, kind: 'match', text: 'Il reste ici.', answer: 'b', choices: [{ text: 'a. Il part.' }, { text: 'b. Il ne part pas.' }] })]
  const { bank, report } = build(es)
  expect(bank.map((q) => q.type)).toEqual(['choice', 'choice'])
  expect(bank[1].answers).toEqual(['b. Il ne part pas.'])
  expect(report.excludedItems).toMatchObject({ 'unstructured-choice': 1, 'multiple-choice': 1 })
})
it('keeps approved B2-C1 questions in the bank with empty unit mapping and the correct book level', () => {
  const id = 'vp-b2c1', e = exercise({ bookId: id }), table = toc(id)
  table.chapters[0].units = []
  e.itemAlignment.context[0].text = 'Un voyage ___.'
  e.itemAlignment.items.push({ n: 2, text: 'Son ami visite ___.' })
  e.itemAlignment.units.push({ id: '2', item: 2, mode: 'item', answer: 'Riga' })
  const result = buildBookBank({ book: id, exercises: [e], toc: table, batches: [batch([e], 'fourth')] })
  expect(result.bank).toHaveLength(2)
  expect(result.bank[0]).toMatchObject({ bookLevel: 'B2-C1', context: ['Un voyage ….', '→ 本题', '2. Son ami visite ….'] })
  expect(result.bank[1].context).toEqual(['Un voyage ….', '1. Elle visite ….', '→ 本题'])
  expect(result.report.byUnit).toEqual({})
})
it('refuses stale snapshots, duplicate results and unrescored first-batch results', () => {
  const e = exercise(), s = batch([e])
  e.itemAlignment.items[0].text = 'Une autre question ___.'
  expect(() => build([e], [s])).toThrow('题面或答案不符')
  expect(() => build([exercise()], [s, s])).toThrow('重复')
  s.batch = 'first'
  expect(() => build([exercise()], [s])).toThrow('离线重算')
  s.rescore = { newRequests: 0 }
  expect(build([exercise()], [s]).bank).toHaveLength(1)
})
it('selects all rest candidates, estimates from actual second usage and makes no request for an empty rest batch', async () => {
  const es = Array.from({ length: 260 }, (_, i) => exercise({ number: i + 1 }))
  const sampling = sampleExercises(es, 'all', { excludeIds: es.slice(0, 2).map((e) => e.id) })
  expect(sampling.selected).toHaveLength(258)
  expect(estimateRemaining(sampling, { usage: { requests: 100, inputTokens: 10000, outputTokens: 2000, missingUsage: 0, estimateUsd: { offPeak: 1, peak: 2 } } })).toMatchObject({ exercises: 258, items: 258, estimateUsd: { offPeak: 2.58, peak: 5.16 } })
  const output = await temp(), complete = vi.fn(() => { throw new Error('must not request') })
  const result = await runBlindBatch({ book, exercises: es, directory: output, output, batch: 'rest', batchSize: 'all', excludeIds: es.map((e) => e.id), complete })
  expect(result).toMatchObject({ version: 3, complete: true, usage: { requests: 0 } }); expect(complete).not.toHaveBeenCalled()
})
it('refuses repositories, private/real profiles, overlapping sources and symlinks; only the bank writer permits trial content', async () => {
  const root = await temp(), source = join(root, 'input'); await mkdir(source)
  await mkdir(join(root, 'repo/.git'), { recursive: true })
  for (const path of ['repo/content', 'repo/tmp/content', 'private-data/content', 'Library/Application Support/Parcours/content']) await expect(bankOutputRoot(join(root, path))).rejects.toThrow()
  await expect(bankOutputRoot(join(root, 'Library/Application Support/Parcours-Trial/home/Library/Application Support/Parcours/content'))).resolves.toContain('Parcours-Trial')
  await expect(bankOutputRoot(join(source, 'child'), [source])).rejects.toThrow('相互包含')
  await symlink(source, join(root, 'link'))
  await expect(bankOutputRoot(join(root, 'link/out'))).rejects.toThrow('符号链接')
})
it('writes only the selected destination with matching persisted hashes and leaves all sources byte-identical', async () => {
  const root = await temp(), fromContent = join(root, 'source'), results = [join(root, 'results')], table = join(root, 'toc')
  const originals = new Map()
  for (const id of ['gp-intermediaire', 'vp-a2b1']) {
    const e = exercise({ bookId: id }), state = batch([e])
    for (const [path, data] of [[join(fromContent, 'books', id, 'exercises.json'), [e]], [join(fromContent, 'books', id, 'answers.json'), []],
      [join(table, `${id}.json`), toc(id)], [join(results[0], 'books/.blind-check', id, 'second/blind-check.json'), state]]) {
      await mkdir(join(path, '..'), { recursive: true }); const raw = JSON.stringify(data); await writeFile(path, raw); originals.set(path, raw)
    }
  }
  const to = join(root, 'out'), result = await runBank({ fromContent, results, toc: table, to })
  for (const entry of result.manifest.books) {
    expect(digest(await readFile(join(to, 'books', entry.id, 'bank.json')))).toBe(entry.bankSha256)
    expect(digest(await readFile(join(table, `${entry.id}.json`)))).toBe(entry.tocSha256)
  }
  for (const [path, raw] of originals) expect(await readFile(path, 'utf8')).toBe(raw)
  expect(parseBankArgs(['--from-content', fromContent, '--results', ...results, 'extra', '--toc', table, '--to', to]).results).toEqual([...results, 'extra'])
  const correctionPath = join(to, 'books/instruction-corrections.json')
  const corrections = JSON.stringify({ version: 1, entries: [{ book, exerciseId: `${book}:p10:e1`, ocrInstruction: 'Complétez.', correctedInstruction: 'Utilisez un lieu.' }] })
  await writeFile(correctionPath, corrections)
  await runBank({ fromContent, results, toc: table, to, instructionCorrections: correctionPath })
  expect(JSON.parse(await readFile(join(to, 'books', book, 'bank.json'), 'utf8'))[0].instruction).toBe('Utilisez un lieu.')
  await runBank({ fromContent, results, toc: table, to })
  expect(JSON.parse(await readFile(join(to, 'books', book, 'bank.json'), 'utf8'))[0].instruction).toBe('Utilisez un lieu.')
  expect(await readFile(correctionPath, 'utf8')).toBe(corrections)
  await expect(runBank({ fromContent, results, toc: table, to, instructionCorrections: join(to, 'books/instruction-review.json') })).rejects.toThrow('不能被建库输出覆盖')
})

it('keeps an agreed subitem even when another subitem of the same exercise disagrees', () => {
  const e = exercise()
  e.itemAlignment.items.push({ n: 2, text: 'Il visite ___.' })
  e.itemAlignment.units.push({ id: '2', item: 2, mode: 'item', answer: 'Riga' })
  const state = batch([e]); state.results[0].status = 'disagree'; state.results[0].items[1].status = 'disagree'
  expect(build([e], [state]).bank.map((q) => q.id)).toEqual(['book:gp-intermediaire:p10:e1:1'])
})

it('cleans display only after strict snapshot validation and applies the private instruction correction', () => {
  const e = exercise({ text: 'Elle arrive\nà ___.', instruction: 'Complétez avec « O% ».' })
  e.itemAlignment.context = [{ text: '- Elle prend\nle train.' }, { text: '– Il reste\nici.' }]
  const original = structuredClone(e), state = batch([e])
  const plain = build([e], [state]).bank[0]
  expect(plain.instruction).toBe('La ville inventée')
  expect(plain.prompt).toBe('Elle arrive à ___.')
  expect(plain.context[0]).toBe('- Elle prend le train.\n– Il reste ici.')
  const corrected = buildBookBank({ book, exercises: [e], toc: toc(), batches: [state], instructionCorrections: [
    { book, exerciseId: e.id, ocrInstruction: e.itemAlignment.instruction, correctedInstruction: 'Complétez avec un lieu.' },
  ] })
  expect(corrected.bank[0].instruction).toBe('Complétez avec un lieu.')
  expect(e).toEqual(original)
})
