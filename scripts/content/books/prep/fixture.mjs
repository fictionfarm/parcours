// All text, pages and recordings here are authored fixtures, unrelated to either book.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { createCanvas } from '@napi-rs/canvas'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cacheRoot } from '../prepare.mjs'
import { digest, writeJson, fileHash } from '../storage.mjs'
import { splitBook } from './import.mjs'
import { blind, review } from './blind.mjs'
import { buildBank } from './bank.mjs'

export const fixtureBook = 'abc-delf-b2'
export const fixtureExamId = 'abc-delf-b2-co-part-1'
export const fixtureTexts = {
  questions: [
    'Activité 8\nChoisissez les réponses.\n1. Quels objets sont ronds ? Choisissez plusieurs réponses.\na. Une bille\nb. Un disque\nc. Une règle\n2. Le disque est rouge. Vrai / Faux / On ne sait pas\n3. Notez un autre objet.',
    'Activité 9\nChoisissez.\n1. Où se trouve la bille ?\na. Dans une boîte\nb. Sur le toit\nc. Dans le jardin',
  ],
  answers: ['Activité 8\n1. a, b – 2. On ne sait pas – 3. Une idée personnelle.\nActivité 9\n1. a', 'Document sonore n° 1 page 21 (activités 8 à 9)\nUne bille et un disque se trouvent dans une boîte. Personne ne décrit leur couleur.'],
}
export function ocrPage(role, pdfPage, text) {
  const lines = text.split('\n').map((text, i) => ({ id: `${role}:${pdfPage}:line-${i + 1}`, text, confidence: 0.98, bbox: { x: 90, y: 60 + i * 36, width: 580, height: 25 } }))
  lines.push({ id: `${role}:${pdfPage}:footer`, text: String(pdfPage + 20), confidence: 0.99, bbox: { x: 350, y: 950, width: 35, height: 20 } })
  return { width: 800, height: 1000, role, pdfPage, origin: 'vision', lines }
}
export async function writePrepFixture(root, { media = false, book = fixtureBook, section = 'co', qa17 = false } = {}) {
  const work = join(root, 'work'), cache = cacheRoot(work, book)
  const texts = structuredClone(fixtureTexts), activities = qa17 ? ['5', '8', '9', '10', '11'] : ['8', '9']
  if (qa17) {
    texts.questions[0] = `Activité 5\nNotez trois objets imaginaires.\n${texts.questions[0].replace('3. Notez', 'Justification\n3. Notez')}`
    texts.questions[1] += '\nActivité 10\n1. Choisissez un objet.\na. Un cube\nb. Une bille\nActivité 11\n1. Choisissez une forme.\na. Un cercle\nb. Un carré'
    texts.answers[0] = `Activité 5\na., b. et c. Trois idées personnelles.\n${texts.answers[0]}\nActivité 10\n1. a\nActivité 11\n1. a`
    texts.answers[1] = texts.answers[1].replace('activités 8 à 9', 'activités 5 à 11')
  }
  const inventory = { schemaVersion: 1, book, documents: {}, audio: [], skipped: [] }
  const recognized = { schemaVersion: 1, book, documents: {} }
  for (const role of ['questions', 'answers']) {
    const sourceHash = digest(`${role}-authored-fixture`), entries = []
    for (let i = 0; i < texts[role].length; i++) {
      const textContent = role === 'questions' && i === 0 && section === 'ce' ? `Une bille et un disque sont dans une boîte. Leur couleur reste inconnue.\n${texts[role][i]}` : texts[role][i]
      const pdfPage = i + 1, page = ocrPage(role, pdfPage, textContent), image = `${role}-${pdfPage}.png`, text = `${role}-${pdfPage}.text.json`
      const canvas = createCanvas(800, 1000), ctx = canvas.getContext('2d')
      ctx.fillStyle = '#efebe4'; ctx.fillRect(0, 0, 800, 1000); ctx.fillStyle = '#2e2e2c'; ctx.font = '19px sans-serif'
      for (const line of page.lines) ctx.fillText(line.text, line.bbox.x, line.bbox.y + 20)
      await mkdir(cache, { recursive: true }); await writeFile(join(cache, image), canvas.toBuffer('image/png'))
      page.pngHash = await fileHash(join(cache, image)); await writeJson(join(cache, text), page)
      entries.push({ pdfPage, image, text, pngHash: page.pngHash, textHash: await fileHash(join(cache, text)) })
    }
    inventory.documents[role] = { name: `${role}.pdf`, sha256: sourceHash, pages: entries.length }
    recognized.documents[role] = { sourceHash, totalPages: entries.length, selection: entries.map((e) => e.pdfPage), pages: entries }
  }
  const audioPath = join(root, 'authored-tone.mp3')
  if (media) await promisify(execFile)(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-codec:a', 'libmp3lame', audioPath])
  else await writeFile(audioPath, 'authored audio stub')
  inventory.audio.push({ file: 'authored-tone.mp3', path: audioPath, sha256: await fileHash(audioPath), track: 7, part: 'part-1', activities })
  recognized.fingerprint = digest(JSON.stringify(recognized))
  await writeJson(join(cache, 'recognized.json'), recognized)
  await writeJson(join(work, 'prep-inventory', `${book}.json`), inventory)
  const layout = { book, recognizedFingerprint: recognized.fingerprint,
    numbering: Object.fromEntries(['questions', 'answers'].map((role) => [role, { offset: 20, validFromPdfPage: 1, validToPdfPage: 2, evidence: 'authored fixture footer rule' }])),
    ranges: [{ role: 'questions', from: 1, to: 2, section, part: 'part-1', mode: 'exercises', locked: true }, { role: 'answers', from: 1, to: 1, section, part: 'part-1', mode: 'answers', locked: true }, { role: 'answers', from: 2, to: 2, section, part: 'part-1', mode: section === 'co' ? 'transcript' : 'ignore', locked: true }],
    partLabels: { [`${section}:part-1`]: '第 I 部分' },
    contexts: [{ keys: activities.map((number) => `${section}:part-1:${number}`), role: section === 'co' ? 'answers' : 'questions', lineIds: [section === 'co' ? 'answers:2:line-2' : 'questions:1:line-1'], track: 7, complete: true, evidence: 'authored-fixture' }], annotations: { reviewedPages: ['answers:1'] } }
  const layoutPath = join(root, 'layout.json'); await writeJson(layoutPath, layout)
  await splitBook({ book, fromWork: work, to: join(root, 'paired'), layout: layoutPath })
  return { work, layoutPath, paired: join(root, 'paired') }
}
export function fixtureCompletion(request) {
  const body = JSON.parse(request.messages[1].content)
  return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ answers: body.items.map((i) => ({ id: i.id, status: 'answered', answer: i.type === 'multi' ? 'B,A' : i.type === 'judgement' ? 'On ne sait pas' : 'A', reason: 'authored fixture' })) }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }
}
export async function buildPrepFixture(root, options) {
  const source = await writePrepFixture(root, options), results = join(root, 'blind'), to = join(root, 'content')
  await blind({ from: source.paired, to: results, run: true, complete: fixtureCompletion })
  await review({ from: source.paired, results, to: join(root, 'review') })
  await buildBank({ from: source.paired, results, to })
  return { ...source, results, content: to }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2] ?? await mkdtemp(join(tmpdir(), 'parcours-prep-fixture-'))
  console.log(JSON.stringify(await buildPrepFixture(root, { media: true, qa17: true })))
}
