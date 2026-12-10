// Entirely authored text, question families and mappings. Never read the private corpus.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { noSymlinks } from '../../server/textbooks/paths.mjs'
import { acfleItemId } from '../../src/learn/acfle.mjs'
import { sha256 } from './families.mjs'
import fixtureTopics from '../../tests/fixtures/rotation-topics.json' with { type: 'json' }

export const reviewed = { schemaVersion: 1, reviewedBy: 'Claude', reviewedAt: '2026-11-05' }
export { fixtureTopics }
export const fixtureIds = { x: acfleItemId('acfle:rotation-choice:1', 0), y: acfleItemId('acfle:rotation-blank:1', 1), z: acfleItemId('acfle:rotation-alone:1', 0) }
const ref = { kind: 'textbook', id: 'latelier-a1', unit: '0', label: 'Livre inventé' }
export const authoredQuestions = [
  { id: 'acfle:rotation-choice:1', kind: 'choice', prompt: 'Nora ___ ici.', choices: ['habite', 'habitent'], answers: [['habite']], blanks: 0, correctChoiceIndex: 0 },
  ...Array.from({ length: 10 }, (_, index) => ({ id: `acfle:rotation-filler:${index + 1}`, kind: 'blank', prompt: `Atelier inventé ${index + 1} : Nora {{1}} ici.`, answers: [['habite']], blanks: 1 })),
  { id: 'acfle:rotation-blank:1', kind: 'blank', prompt: 'Chaque matin, Nora {{1}} ici.', answers: [['habite']], blanks: 1 },
  { id: 'acfle:rotation-alone:1', kind: 'choice', prompt: 'Hier, Nora ___ ici.', choices: ['a travaillé', 'travaillent'], answers: [['a travaillé']], blanks: 0, correctChoiceIndex: 0 },
].map((q) => ({ ...q, level: 'A1', instruction: 'Complétez.', blindCheck: { status: 'agree' }, sourceRef: { kind: 'acfle', id: q.id.split(':')[1], label: 'Page inventée' } }))
export const authoredBook = { id: 'book:gp-intermediaire:p10:e1:1', type: 'sentence', prompt: 'Présentez Nora.', instruction: 'Écrivez une phrase.', context: [], examples: [],
  answers: ['Nora habite ici.'], chapter: { number: 1, title: 'Chapitre inventé' }, page: 10,
  sourceRef: { kind: 'book', id: 'gp-intermediaire', page: 10, label: 'Livre inventé' }, bookLevel: 'A1', accuracy: 'blind-agreed', blindCheck: { status: 'agree' } }
const json = (value) => `${JSON.stringify(value, null, 2)}\n`
async function freshDirectory(directory) {
  const root = resolve(directory)
  if (![resolve(tmpdir()) + sep, '/private/tmp/', '/tmp/'].some((prefix) => root.startsWith(prefix))) throw new Error('夹具只能写临时目录')
  await noSymlinks(root, { missing: true })
  const entries = await readdir(root).catch((e) => { if (e.code === 'ENOENT') return []; throw e })
  if (entries.length) throw new Error('夹具需要空目录')
  await mkdir(root, { recursive: true })
  return root
}
export async function createRotationFixture(content, learn) {
  const root = await freshDirectory(content)
  const acfle = join(root, 'acfle'), textbook = join(root, 'textbooks/latelier-a1'), book = join(root, 'books/gp-intermediaire')
  for (const directory of [acfle, textbook, book]) await mkdir(directory, { recursive: true })
  const raw = json(authoredQuestions)
  await writeFile(join(acfle, 'exercises.json'), raw)
  await writeFile(join(acfle, 'unit-map.json'), json({ ...reviewed, status: 'approved', exercisesSha256: sha256(raw), units: { 'latelier-a1:0': authoredQuestions.map((q) => q.id) } }))
  await writeFile(join(acfle, 'manifest.json'), json({ pages: [...new Set(authoredQuestions.map((q) => q.sourceRef.id))].map((slug) => ({ slug, title: 'Page inventée' })) }))
  await writeFile(join(acfle, 'topic-map.json'), json({ ...reviewed, source: 'acfle', exercisesSha256: sha256(raw), mappings: [
    { familyId: 'acfle:rotation-choice', topic: 'present' }, { familyId: 'acfle:rotation-blank', topic: 'present' },
    { familyId: 'acfle:rotation-alone', topic: 'passe-compose' }, { familyId: 'acfle:rotation-filler', topic: null, reason: '练习夹具，不轮换' },
  ] }))
  const bankRaw = json([authoredBook]), tocRaw = json({ book: 'gp-intermediaire', review: 'approved', reviewedBy: 'Claude',
    chapters: [{ number: 1, title: 'Chapitre inventé', startPage: 10, endPage: 10, units: ['latelier-a1:0'] }] })
  await writeFile(join(book, 'bank.json'), bankRaw); await writeFile(join(book, 'toc.json'), tocRaw)
  const hashes = { bankSha256: sha256(bankRaw), tocSha256: sha256(tocRaw) }
  await writeFile(join(root, 'books/manifest.json'), json({ schemaVersion: 1, books: [{ id: 'gp-intermediaire', ...hashes }] }))
  await writeFile(join(book, 'topic-map.json'), json({ ...reviewed, source: 'books', bookId: 'gp-intermediaire', ...hashes, mappings: [{ familyId: 'gp-intermediaire:1', topic: 'present' }] }))
  await writeFile(join(textbook, 'manifest.json'), json({ schemaVersion: 1, id: ref.id, sourceRef: ref, title: 'Livre inventé', format: 'scan', pageCount: 2,
    pages: [2, 3].map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...ref, page } })),
    units: [{ unit: '0', title: 'Unité inventée', startPage: 2, endPage: 3, sections: [] }], sections: [], media: [] }))
  if (learn) {
    const directory = await freshDirectory(learn)
    await writeFile(join(directory, '.phase9a-fixture'), 'authored-only\n')
    await seedRotationLearning(directory)
  }
  return root
}
export async function seedRotationLearning(directory, scenario = 'rotation', now = new Date()) {
  await noSymlinks(directory)
  if (await readFile(join(directory, '.phase9a-fixture'), 'utf8') !== 'authored-only\n') throw new Error('只能重置本次自编夹具档案')
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1)
  const itemId = scenario === 'rotation' ? fixtureIds.x : fixtureIds.z
  const attempt = { at: yesterday.toISOString(), itemId, answer: '夹具答案', correct: true, kind: 'first', ms: 100, sessionId: 'fixture-prior', unitRef: ref }
  await writeFile(join(directory, 'attempts.jsonl'), `${JSON.stringify(attempt)}\n`)
  for (const file of ['mainline.jsonl', 'flags.jsonl']) await writeFile(join(directory, file), '')
}
