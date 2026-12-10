// @vitest-environment node
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { scanReadingOrder, scanTranscriptHeader, splitScanTranscripts, scanTranscriptPages, answerSectionPages, scanPageNumber, loadScanToc } from '../../scripts/content/textbooks/scan-structure.mjs'
import { splitAnswers } from '../../scripts/content/textbooks/parsers.mjs'

const line = (text, x = 50, y = 80, width = 260, height = 20) => ({ id: `row-${x}-${y}`, text, bbox: { x, y, width, height }, confidence: 0.99, accuracy: 'ocr' })
const page = (lines, extra = {}) => ({ page: 160, pdfPage: 162, order: 162, width: 1000, height: 1400, lines, ...extra })
const roots = []
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }) })

it.each([2, 3])('orders %i columns top-to-bottom and rejoins detached page markers', (count) => {
  const lines = Array.from({ length: count }, (_, i) => [line(`Piste ${i + 1} Activité 1 ...`, 40 + i * 320, 60), line(`p. ${10 + i}`, 280 + i * 320, 63, 40), line(`Une phrase ${i}.`, 40 + i * 320, 95)]).flat()
  const result = scanReadingOrder([...lines].reverse(), 1000, 1400)
  expect(result.map((l) => l.text)).toEqual(Array.from({ length: count }, (_, i) => [`Piste ${i + 1} Activité 1 ... p. ${10 + i}`, `Une phrase ${i}.`]).flat())
})

it.each([
  ['Piste 3 Activité 1 .... p. 12', 3, 12],
  ['• Piste 4 Activité 2', 4, null],
  ['• 5 Situation 2 … p. 14', 5, 14],
  ['D 6 Atelier 1 .. p. 18', 6, 18],
  ['® 7 Phonétique .. p. 20', 7, 20],
  ['* 8 DELF .. p. 21', 8, 21],
  ['L] 9 Les voyelles', 9, null],
  ['10 Activité 2 p. 25', 10, 25],
])('recognizes a scan heading: %s', (text, piste, printed) => {
  expect(scanTranscriptHeader(text)).toMatchObject({ piste, page: printed })
})

it.each(['0 Activité 1 p. 4', '201 Activité 1 p. 4', '27 étudiants viennent au jardin.', '12. La classe ouvre à neuf heures.', '15 jours de vacances', '3. Une activité plaisante'])('does not recognize body numbers: %s', (text) => {
  expect(scanTranscriptHeader(text)).toBeNull()
})

it('requires increasing numbers, records gaps and keeps rejected numbers in the body', () => {
  const result = splitScanTranscripts([page([
    line('• Piste 2 Activité 1 p. 12', 50, 50), line('Le jardin est grand.', 50, 80),
    line('1 Activité calme dans le jardin.', 50, 110), line('28 étudiants arrivent.', 50, 140),
    line('• Piste 4 Activité 2 p. 14', 50, 170), line('Nous regardons les arbres.', 50, 200),
  ])])
  expect(result.transcripts.map((t) => t.piste)).toEqual([2, 4])
  expect(result.transcripts[0].text).toContain('1 Activité calme')
  expect(result.transcripts[0].text).toContain('28 étudiants')
  expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'transcript-number-gap', after: 2, next: 4 }), expect.objectContaining({ type: 'transcript-number-not-increasing' })]))
})

it('resolves a page reference within two continuation rows and excludes unit headings', () => {
  const result = splitScanTranscripts([page([
    line('Nouveau départ', 50, 30), line('• Piste 2 Les sons du jardin', 50, 70), line('Activité a ...', 50, 95), line('...p. 14', 50, 120),
    line('Nous chantons doucement.', 50, 150), line('Unité 1', 50, 180), line('Piste 3 Activité 1', 50, 210), line('p. 18', 50, 235), line('Bonjour à tous.', 50, 265),
  ])])
  expect(result.transcripts.map((t) => [t.piste, t.page, t.text])).toEqual([[2, 14, 'Nous chantons doucement.'], [3, 18, 'Bonjour à tous.']])
  expect(result.transcripts.every((t) => t.accuracy === 'ocr')).toBe(true)
})

it('does not consume dialogue while searching for a missing page reference or cross a skipped page', () => {
  const result = splitScanTranscripts([
    page([line('Piste 2 Activité 1', 50, 50), line('Le jardin attend.', 50, 80), line('p. 14', 50, 110)]),
    page([line('Une page a été sautée.', 50, 60), line('Piste 3 Activité 2 p. 16', 50, 90), line('Le soleil brille.', 50, 120)], { order: 164, page: 162 }),
  ])
  expect(result.transcripts[0]).toMatchObject({ page: null, text: 'Le jardin attend.', incomplete: true })
  expect(result.transcripts[1].text).toBe('Le soleil brille.')
  expect(result.issues.some((i) => i.type === 'orphan-transcript-line')).toBe(true)
})

it('splits a cross-column OCR box containing a dotted page reference and the next header', () => {
  const result = splitScanTranscripts([page([
    line('Piste 2 Activité 1', 50, 50, 180), line('........ 14 D Piste 3 Les sons', 270, 50, 650),
    line('Nous chantons.', 50, 100), line('La voix monte.', 50, 130),
    line('du jardin ... p. 15', 550, 80), line('Les oiseaux répondent.', 550, 110), line('Le vent souffle.', 550, 140),
  ])])
  expect(result.transcripts.map((t) => t.piste)).toEqual([2, 3])
  expect(result.transcripts[0].page).toBe(14)
  expect(result.transcripts[1].page).toBe(15)
  expect(result.transcripts[0].text).not.toContain('Piste 3')
})

it('bounds audio transcripts before video transcripts and credits', () => {
  const pages = [page([line('Transcriptions des enregistrements')]), page([line('Piste 3 Activité 1 p. 8')], { order: 163, pdfPage: 163 }), page([line('Transcriptions des vidéos')], { order: 164, pdfPage: 164 }), page([line('Références des images')], { order: 165, pdfPage: 165 })]
  expect(scanTranscriptPages(pages, { transcripts: { startPdfPage: 162 } }).map((p) => p.order)).toEqual([162, 163])
})

it('locates Corrigés from a top heading or reviewed range, never from the contents entry', () => {
  const pages = [
    page([line('Corrigés p. 100', 50, 500), line('Une ligne de cours.', 50, 550)], { page: 3, order: 2 }),
    page([line('Unité 1', 50, 100), line('Activité 1', 50, 150)], { page: 4, order: 3 }),
    page([line('CORRIGÉS', 50, 60), line('Unité 1', 50, 100), line('Activité 1 ...p. 4', 50, 140), line('La bonne réponse.', 50, 170)], { page: 100, order: 99 }),
    page([line('Activité 2 p. 5', 50, 60), line('La suite.', 50, 100)], { page: 101, order: 100 }),
    page([line('Transcriptions', 50, 60), line('Piste 2 Activité 1 p. 4', 50, 100)], { page: 114, order: 113 }),
  ]
  expect(answerSectionPages(pages).map((p) => p.page)).toEqual([100, 101])
  expect(answerSectionPages(pages, { answers: { startPrintedPage: 100, endPrintedPage: 113 } }).map((p) => p.page)).toEqual([100, 101])
  const answers = splitAnswers(pages)
  expect(answers.answers.map((a) => [a.exercise, a.text])).toEqual([[1, 'La bonne réponse.'], [2, 'La suite.']])
  expect(answers.issues).toEqual([])
})

it('applies reviewed PDF offsets, preserves footer conflicts and leaves front matter unnumbered', () => {
  const rule = { basis: 'pdfPage', offset: -2, validFrom: 3 }
  expect(scanPageNumber({ order: 1, pdfPage: 1, height: 1000, lines: [] }, rule).page).toBeNull()
  expect(scanPageNumber({ order: 14, pdfPage: 14, height: 1000, lines: [line('12 douze', 50, 970)] }, rule)).toMatchObject({ page: 12, observed: [12], conflict: false })
  expect(scanPageNumber({ order: 14, pdfPage: 14, height: 1000, lines: [line('treize 13', 50, 970)] }, rule)).toMatchObject({ page: 12, observed: [13], conflict: true })
  const cut = { basis: 'order', offset: 1, validFrom: 1 }
  expect(scanPageNumber({ order: 3, pdfPage: 2, height: 1000, lines: [line('4 quatre', 50, 870)] }, cut, { split: true })).toMatchObject({ page: 4, observed: [4], conflict: false })
  expect(scanPageNumber({ order: 4, pdfPage: 2, height: 1000, lines: [] }, cut, { split: true }).page).toBe(5)
})

it('validates the reviewed TOC book and ranges before importing, and records its fingerprint', async () => {
  await mkdir(resolve('tmp'), { recursive: true }); const root = await mkdtemp(resolve('tmp/scan-toc-')); roots.push(root)
  const path = join(root, 'toc.json'), toc = { book: 'latelier-a2', units: [{ unit: '0', title: 'Le jardin', startPage: 12, endPage: 15 }], printedPageOffset: { rule: 'printed = pdfPage - 2', validFromPdfPage: 3 } }
  await writeFile(path, JSON.stringify(toc))
  const loaded = await loadScanToc(path, 'latelier-a2')
  expect(loaded.review).toBe('claude-reviewed'); expect(loaded.fingerprint).toMatch(/^[a-f0-9]{64}$/u)
  expect(loaded.pageRule).toMatchObject({ basis: 'pdfPage', offset: -2, validFrom: 3 })
  await expect(loadScanToc(path, 'latelier-a1')).rejects.toThrow('教材编号')
  await writeFile(path, JSON.stringify({ ...toc, units: [...toc.units, { unit: '1', title: 'Le parc', startPage: 14, endPage: 20 }] }))
  await expect(loadScanToc(path, 'latelier-a2')).rejects.toThrow('重叠')
})

it('quarantines a damaged boundary without letting an impossible number swallow later tracks', () => {
  const result = splitScanTranscripts([page([
    line('Piste 2 Activité 1 p. 12', 50, 50), line('Le parc attend.', 50, 80),
    line('195 Activité 2 p. 14', 50, 110), line('Une autre voix.', 50, 140),
    line('Piste 3 Activité 3 p. 16', 50, 170), line('Nous revenons.', 50, 200),
  ])], { maxPiste: 97 })
  expect(result.transcripts.map((t) => t.piste)).toEqual([2, 3])
  expect(result.transcripts[0]).toMatchObject({ incomplete: true, reviewReason: 'unresolved-transcript-boundary' })
  expect(result.transcripts[1].incomplete).toBeUndefined()
  expect(result.issues.some((i) => i.type === 'transcript-number-out-of-range')).toBe(true)
})

it('keeps spoken text that happens to repeat a unit title', () => {
  const result = splitScanTranscripts([page([
    line('Piste 2 Activité 1 p. 12', 50, 50), line('- Tu es qui ?', 50, 80), line('Tu es qui ?', 50, 110),
  ])], { unitTitles: ['Tu es qui ?'] })
  expect(result.transcripts[0].text).toBe('- Tu es qui ?\nTu es qui ?')
})
