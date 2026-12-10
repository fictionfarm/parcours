// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import { fixtureBook, emptyRecords } from '../../src/learn/mainlineFixture'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { levelOf } from '../../src/learn/unitSteps.mjs'
import { rotateExample, exampleId } from '../../src/learn/examples.mjs'
import { createExamplesStore } from '../examples.mjs'
import { createMainlineStore } from '../mainline.mjs'
import { textbookExamples } from './examples.mjs'
import { adaptAcfle } from '../../src/learn/acfle.mjs'

const folders = [], at = '2026-10-29T10:00:00Z', date = '2026-10-29'
const input = { mainline: true, date, at, sessionId: 'authored-daily' }
const sentence = 'Camille regarde le jardin avec son amie.'
const transcript = (page, text = sentence, extra = {}) => ({ page, text, accuracy: 'ocr-verified', gradingEligible: true, ...extra })
afterEach(async () => { await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))) })
async function fixture(books = [fixtureBook()]) {
  const root = await mkdtemp(join(tmpdir(), 'parcours-daily-textbook-')); folders.push(root)
  const options = { directory: join(root, 'learn'), content: join(root, 'content') }
  for (const book of books) {
    const folder = join(options.content, 'textbooks', book.id)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'manifest.json'), JSON.stringify(book))
  }
  const write = (book, transcripts) => writeFile(join(options.content, 'textbooks', book.id, 'transcripts.json'), JSON.stringify(transcripts))
  return { ...options, books, write, store: createExamplesStore(options) }
}
const chosen = (state) => state.examples.find((example) => example.exampleId === state.daily[date])

it('uses mainline unit order, not numeric unit labels, and excludes future units and higher books', async () => {
  const books = [fixtureBook('latelier-a1', ['0', '10', '2']), fixtureBook('latelier-a2')]
  const { content, write } = await fixture(books)
  await write(books[0], [transcript(2), transcript(6, 'Le matin, nous préparons le repas ensemble.'), transcript(10, 'Cette phrase appartient au prochain chapitre inventé.')])
  await write(books[1], [transcript(2, 'La phrase de ce livre reste pour plus tard.')])
  const candidates = await textbookExamples(content, books, { bookId: 'latelier-a1', unit: '10', level: 'A1' })
  expect(candidates.map((item) => item.sourceRef)).toEqual([
    { kind: 'textbook', id: 'latelier-a1', label: books[0].title, unit: '0', page: 2 },
    { kind: 'textbook', id: 'latelier-a1', label: books[0].title, unit: '10', page: 6 },
  ])
  expect(rotateExample(candidates, date)).toEqual(rotateExample(candidates, date))
  expect(rotateExample(candidates, '2026-10-30')).not.toEqual(rotateExample(candidates, date))
})

it('checks exact A1/A2 word limits, eligibility and per-word OCR accuracy', async () => {
  const { content, books: [book], write } = await fixture()
  const words = (count) => `Camille ${'regarde '.repeat(count - 2)}ici.`
  const mixed = `${sentence} Cette phrase contient un mot douteux.`
  await write(book, [
    ...[2, 3, 5, 6, 15, 16, 20, 21].map((count) => transcript(2, words(count))),
    transcript(2, 'Une phrase non vérifiée reste hors des exemples.', { gradingEligible: false }),
    ...['ocr', 'asr'].map((accuracy) => transcript(2, 'Ce texte ne doit jamais devenir une recommandation.', { accuracy })),
    transcript(2, mixed, { tokens: [{ start: mixed.indexOf('douteux'), end: mixed.length - 1, accuracy: 'ocr' }] }),
  ])
  const a1 = await textbookExamples(content, [book], { bookId: book.id, unit: '0', level: 'A1' })
  expect(a1.map((item) => item.text)).toEqual([words(3), words(5), words(6), words(15), sentence])
  const a2 = fixtureBook('latelier-a2', ['1'])
  const higher = await fixture([book, a2])
  await higher.write(book, [transcript(2, words(5)), transcript(2, words(6))])
  await higher.write(a2, [transcript(2, words(20)), transcript(2, words(21))])
  expect((await textbookExamples(higher.content, [a2, book], { bookId: a2.id, unit: '1', level: 'A2' })).map((item) => item.text)).toEqual([words(6), words(20)])
})

it('replaces an old B1 daily choice for A1 once, retaining favorites/translations and fixed selection after reload', async () => {
  const f = await fixture(), book = f.books[0]
  const sourceRef = { kind: 'literature', id: 'authored', label: 'Récit inventé', paragraph: 0 }
  const text = 'Elle regarde la rivière et pense aux amis qui sont partis vers la grande ville.'
  const id = await exampleId(sourceRef, text)
  const old = { sourceRef, exampleId: id, itemId: id, at, sessionId: 'old', text, anchor: text }
  await f.store.add({ ...old, type: 'collect', style: 'highlight', translationZh: '自编旧译文' })
  await f.store.add({ ...old, type: 'favorite' })
  await f.store.daily({ ...input, mainline: false })
  const before = await readFile(join(f.directory, 'examples.jsonl'), 'utf8')
  await f.write(book, [transcript(2), transcript(6, 'Ce texte appartient au prochain chapitre inventé.')])
  const states = await Promise.all([f.store.daily(input), f.store.daily(input)])
  expect(states.map(chosen)).toEqual([expect.objectContaining({ text: sentence, sourceRef: { kind: 'textbook', id: book.id, label: book.title, unit: '0', page: 2 } }), expect.objectContaining({ text: sentence })])
  expect(states[0].examples.find((item) => item.exampleId === id)).toMatchObject({ favorite: true, translationZh: '自编旧译文' })
  const after = await readFile(join(f.directory, 'examples.jsonl'), 'utf8')
  expect(after.startsWith(before)).toBe(true)
  expect(after.slice(before.length).trim().split('\n')).toHaveLength(1)
  expect(JSON.parse(after.slice(before.length))).toMatchObject({ replaces: id })
  await f.write(book, [transcript(2, 'Une autre phrase est maintenant disponible dans ce chapitre.'), transcript(2)])
  expect(chosen(await createExamplesStore(f).daily(input))?.exampleId).toBe(chosen(states[0]).exampleId)
})

it('returns no daily choice without eligible transcripts, even with a saved literature choice, without rewriting history', async () => {
  const f = await fixture()
  const fallback = { text: sentence, anchor: sentence, sourceRef: { kind: 'literature', id: 'authored', label: 'Récit inventé', paragraph: 0 } }
  await f.store.daily({ ...input, mainline: false, fallback })
  const before = await readFile(join(f.directory, 'examples.jsonl'), 'utf8')
  expect(chosen(await f.store.daily({ ...input, fallback }))).toBeUndefined()
  await f.write(f.books[0], [transcript(2, sentence, { gradingEligible: false })])
  expect(chosen(await f.store.daily({ ...input, fallback }))).toBeUndefined()
  expect(await readFile(join(f.directory, 'examples.jsonl'), 'utf8')).toBe(before)
})

it.each(['edit', 'remove'])('does not overwrite or repeatedly reselect a textbook suggestion after %s', async (type) => {
  const f = await fixture()
  await f.write(f.books[0], [transcript(2)])
  const example = chosen(await f.store.daily(input))
  await f.store.add({ ...input, type, sourceRef: example.sourceRef, exampleId: example.exampleId, itemId: example.exampleId, text: 'Une modification personnelle.' })
  const before = await readFile(join(f.directory, 'examples.jsonl'), 'utf8')
  expect(chosen(await f.store.daily(input))).toBeUndefined()
  expect(chosen(await f.store.daily(input))).toBeUndefined()
  expect(await readFile(join(f.directory, 'examples.jsonl'), 'utf8')).toBe(before)
})

it('still uses the literature fallback after real mainline records advance to B1', async () => {
  const books = [fixtureBook('latelier-a1', ['0']), fixtureBook('latelier-a2', ['1']), fixtureBook('latelier-b1', ['1'])]
  const f = await fixture(books), records = emptyRecords()
  // A2 has no bundled unit questions yet: supply an authored reviewed source so
  // this fixture can actually finish its language-focus step.
  const acfle = [{ id: 'acfle:daily-invente:1', kind: 'blank', prompt: 'Elle est {{1}}.', blanks: 1, answers: [['prête']],
    instruction: 'Complétez.', level: 'A2', sourceRef: { kind: 'acfle', id: 'daily-invente', label: 'Exercice inventé' } }]
  const raw = JSON.stringify(acfle)
  await mkdir(join(f.content, 'acfle'), { recursive: true })
  await writeFile(join(f.content, 'acfle/exercises.json'), raw)
  await writeFile(join(f.content, 'acfle/unit-map.json'), JSON.stringify({ schemaVersion: 1, status: 'approved', reviewedBy: 'Claude', reviewedAt: at,
    exercisesSha256: createHash('sha256').update(raw).digest('hex'), units: { 'latelier-a2:1': [acfle[0].id] } }))
  for (const book of books.slice(0, 2)) {
    const ref = { ...book.sourceRef, unit: book.units[0].unit }
    records.textbook.push(...book.pages.map((p) => ({ type: 'page-view', sourceRef: p.sourceRef, sessionId: 'read', at })))
    records.mainline.push({ type: 'listened', sourceRef: { ...ref, media: book.media[0].id }, played: 8, duration: 10, sessionId: 'audio', at })
    const exercises = [...unitExerciseSet(book.id, ref.unit, levelOf(book.id)), ...(book.id === 'latelier-a2' ? adaptAcfle(acfle, { level: 'A2' }) : [])]
    records.attempts.push(...exercises.map((item) => ({ itemId: item.id, sourceRef: item.sourceRef, unitRef: ref, kind: 'first', answer: item.answer, correct: true, ms: 100, sessionId: 'answers', at })))
    records.writing.push({ kind: 'piece', sourceRef: ref, mode: 'daily', sujetId: 'test', text: 'Bonjour.', words: 40, seconds: 1, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' }, sessionId: 'writing', at })
    records.speaking.push({ kind: 'debate', sourceRef: ref, documentId: 'test', seconds: 60, transcript: 'Bonjour.', recognized: null, structure: null, followUps: [], sessionId: 'speaking', at })
    records.fluency.push({ kind: 'round-complete', sourceRef: ref, count: 10, sessionId: 'fluency', at })
  }
  await mkdir(f.directory, { recursive: true })
  for (const name of ['textbook', 'mainline', 'attempts', 'writing', 'speaking', 'fluency']) await writeFile(join(f.directory, `${name}.jsonl`), records[name].map((row) => JSON.stringify(row)).join('\n') + '\n')
  // This archive completed its A1/A2 units under the old five-step rule.
  await createMainlineStore(f).ensureQuizPolicy()
  expect((await createMainlineStore(f).position()).current).toMatchObject({ bookId: 'latelier-b1', level: 'B1' })
  const fallback = { text: sentence, anchor: sentence, sourceRef: { kind: 'literature', id: 'authored', label: 'Récit inventé', paragraph: 0 } }
  expect(chosen(await f.store.daily({ ...input, fallback }))).toMatchObject(fallback)
})
