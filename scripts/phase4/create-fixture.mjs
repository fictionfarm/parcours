// Authored-only scanned textbook. Reuses phase 3's guarded temporary writer.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { createFixture, drawnWidth, fixtureSentence } from '../phase3/create-fixture.mjs'
import acfleExercises from '../../server/acfle/fixtures/mainline.json' with { type: 'json' }
import bookExercises from '../../server/books/fixtures/mainline.json' with { type: 'json' }

const exercises = [...acfleExercises, {
  id: 'acfle:phase4-invente:5', kind: 'blank', prompt: "Il aime {{1}} hiver.",
  blindCheck: { status: 'agree' }, instruction: 'Complétez avec un article.', blanks: 1, answers: [["l'", 'l’']],
  sourceRef: { kind: 'acfle', id: 'phase4-invente', label: 'ac-fle · Exemple inventé' }, level: 'A1',
}]

function wave(seconds = 2) {
  const rate = 8000, samples = rate * seconds, bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(Math.sin(i / rate * Math.PI * 440) * 1000), 44 + i * 2)
  return bytes
}
export async function createPhase4Fixture(destination) {
  const root = await createFixture(destination), dir = join(root, 'textbooks'), original = join(dir, 'latelier-a1')
  const base = JSON.parse(await readFile(join(original, 'manifest.json'), 'utf8'))
  for (const id of ['latelier-a1']) {
    const folder = join(dir, id), sourceRef = { kind: 'textbook', id, label: 'Livre inventé A1' }
    for (const sub of ['pages', 'text', 'media']) await mkdir(join(folder, sub), { recursive: true })
    const numbers = Array.from({ length: 18 }, (_, index) => index + 2)
    const pages = numbers.map((page) => ({ key: String(page), page, order: page, width: 600, height: 800, sourceRef: { ...sourceRef, unit: page < 16 ? '0' : '1', page } }))
    for (const page of pages) {
      if (id !== 'latelier-a1' || page.page > 4) await copyFile(join(original, 'pages/2.png'), join(folder, `pages/${page.key}.png`))
      await writeFile(join(folder, `text/${page.key}.json`), JSON.stringify({ ...page,
        lines: [{ id: 'line-1', text: fixtureSentence, bbox: { x: 40, y: 80, width: drawnWidth(fixtureSentence), height: 20 }, accuracy: 'ocr' }], paragraphs: [], images: [] }))
    }
    const units = [{ unit: '0', title: 'Bonjour inventé', startPage: 2, endPage: 15, sections: [] }, { unit: '1', title: 'Suite inventée', startPage: 16, endPage: 19, sections: [] }]
    const media = [{ id: 'phase4-audio', kind: 'audio', file: 'phase4.wav', title: 'Bonjour inventé', piste: 1, unit: '0', page: 2, locations: [{ page: 2 }] }]
    await writeFile(join(folder, 'manifest.json'), JSON.stringify({ ...base, id, sourceRef, title: sourceRef.label, pages, units, sections: [], media, pageCount: pages.length }))
    await writeFile(join(folder, 'transcripts.json'), JSON.stringify([
      { page: 2, text: 'Camille regarde le jardin avec son amie.', accuracy: 'ocr-verified', gradingEligible: true },
      { page: 16, text: 'Le prochain chapitre présente une autre famille inventée.', accuracy: 'ocr-verified', gradingEligible: true },
    ]))
    await writeFile(join(folder, 'media/phase4.wav'), wave())
  }
  // Entirely authored mapping: this long U0 is deliberately unlike the real textbook.
  const acfle = join(root, 'acfle'), raw = `${JSON.stringify(exercises, null, 2)}\n`
  await mkdir(acfle, { recursive: true })
  await writeFile(join(acfle, 'exercises.json'), raw)
  await writeFile(join(acfle, 'unit-map.json'), JSON.stringify({ schemaVersion: 1, status: 'approved', reviewedBy: 'Claude',
    reviewedAt: '2026-10-29T00:00:00Z', exercisesSha256: createHash('sha256').update(raw).digest('hex'),
    units: { 'latelier-a1:0': exercises.map((item) => item.id) } }))
  const books = join(root, 'books'), bookDirectory = join(books, 'gp-intermediaire')
  const bookRaw = JSON.stringify(bookExercises), tocRaw = JSON.stringify({ book: 'gp-intermediaire', review: 'approved', reviewedBy: 'Claude',
    chapters: [{ number: 1, title: 'Un cadeau inventé', startPage: 10, endPage: 10, units: ['latelier-a1:0'] }] })
  await mkdir(bookDirectory, { recursive: true })
  await writeFile(join(bookDirectory, 'bank.json'), bookRaw)
  await writeFile(join(bookDirectory, 'toc.json'), tocRaw)
  await writeFile(join(books, 'manifest.json'), JSON.stringify({ schemaVersion: 1, books: [{ id: 'gp-intermediaire',
    bankSha256: createHash('sha256').update(bookRaw).digest('hex'), tocSha256: createHash('sha256').update(tocRaw).digest('hex') }] }))
  // tests/e2e/support/contentFixture.ts: phase4-mainline runs only on this fixture.
  await writeFile(join(root, '.parcours-phase4-fixture'), 'authored-only\n')
  return root
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { to: { type: 'string' } } })
  if (!values.to) throw new Error('必须指定 --to 临时目录')
  console.log(await createPhase4Fixture(values.to))
}
