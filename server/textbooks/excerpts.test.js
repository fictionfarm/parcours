// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { pageBodyBlocks, assessTranscript, supplementEpubTranscripts, EXCERPT_MINIMUM } from '../../scripts/content/textbooks/excerpts.mjs'
import { matchTranscripts } from '../../scripts/content/textbooks/manifest.mjs'
import { reviewSamples } from '../../scripts/content/textbooks/report.mjs'

const line = (id, text, x, y, size = 20) => ({ id, text, fontSize: size, bbox: { x, y, width: 200, height: size } })
const body = [line('a', 'Dans le jardin, une lumière apparaît.', 50, 160), line('b', 'Nous regardons les feuilles danser.', 50, 190), line('c', 'Le vent chante une chanson lente.', 50, 220), line('d', 'Les oiseaux sont revenus au matin.', 330, 160), line('e', 'Ils se posent près de la maison.', 330, 190), line('f', 'Puis tout le village se réveille.', 330, 220)]
const page = { key: '23', page: 23, width: 600, height: 800, rawLines: [...body, line('h', 'L’EXTRAIT', 50, 50, 36), line('title', 'Un matin', 50, 110, 24), line('num', '5', 30, 190, 15), line('author', 'Lou Exemple (écrivaine), livre inventé', 330, 265, 17), line('source', 'Éditions Test, 2026.', 330, 290, 17), line('exercise', '1. DÉCOUVERTE', 50, 400, 28), line('question', 'Que voyez-vous dans le village ?', 50, 440), line('question2', 'Racontez une autre histoire.', 50, 470)] }
const expected = body.map((l) => l.text).join(' ')
it('selects the continuous literary body across columns, excluding title, line numbers, author and exercises', () => {
  expect(pageBodyBlocks(page, { excerpt: true })).toEqual([{ text: expected, lineIds: ['a', 'b', 'c', 'd', 'e', 'f'], page: 23, key: '23' }])
})
it('excludes the adjacent exercise column on a B1-style excerpt page', () => {
  const b1 = { ...page, rawLines: [...body.slice(0, 3), line('heading', '1. OBSERVER', 330, 140, 28), ...body.slice(3)] }
  expect(pageBodyBlocks(b1, { excerpt: true })[0].lineIds).toEqual(['a', 'b', 'c'])
})
it('restores a line-end split and includes a longer enlarged opening, without taking a short title', () => {
  const p = { ...page, rawLines: [line('title', 'Les feuilles', 50, 110, 28), line('opening', 'Dans le jardin nous regardons une lu-', 50, 150, 24), line('a', 'mière qui danse dans le vent.', 50, 180), line('b', 'Cette lumière nous accompagne.', 50, 210), line('c', 'Elle se pose sur les feuilles.', 50, 240)] }
  expect(pageBodyBlocks(p, { excerpt: true })[0].text).toBe('Dans le jardin nous regardons une lumière qui danse dans le vent. Cette lumière nous accompagne. Elle se pose sur les feuilles.')
})
it('keeps prose that starts with agir/comprendre, inline styles, superscripts and overprinted duplicates', () => {
  const p = { ...page, rawLines: [
    { ...line('one', 'Nous sommes au 18', 50, 150), bbox: { x: 50, y: 150, width: 150, height: 20 } },
    { ...line('sup', 'e', 201, 151, 12), bbox: { x: 201, y: 151, width: 7, height: 12 } },
    { ...line('end', 'jour.', 210, 150), leadingSpace: true },
    line('two', 'agir. Nous faisons ce que nous pouvons.', 50, 180),
    line('three', 'comprendre le monde reste essentiel.', 50, 210),
    line('duplicate', 'comprendre le monde reste essentiel.', 50, 210),
    ...body.slice(3),
  ] }
  const result = pageBodyBlocks(p, { excerpt: true })[0]
  expect(result.text).toContain('18e jour.')
  expect(result.text).toContain('agir. Nous faisons')
  expect(result.text.match(/comprendre/gu)).toHaveLength(1)
  expect(result.lineIds).toContain('f')
})
it('removes smaller publication credits without an author-role label and preserves lexical hyphens', () => {
  const p = { ...page, rawLines: [line('a', 'Nous allons voir notre grand-', 50, 150), line('b', 'mère au jardin de la maison.', 50, 180), line('c', 'Elle nous attend avec un sourire.', 50, 210), line('credit', 'Dr Lou Exemple et Camille Exemple,', 80, 250, 17), line('source', 'Un livre inventé, Maison Test, 2026.', 80, 275, 17)] }
  const result = pageBodyBlocks(p, { excerpt: true })[0]
  expect(result.text).toContain('grand-mère')
  expect(result.text).not.toContain('Dr Lou')
  expect(result.lineIds).toEqual(['a', 'b', 'c'])
})
it('uses the scan gate, aligned agreement and truncation/undecoded guards', () => {
  expect(EXCERPT_MINIMUM).toBe(0.62)
  expect(assessTranscript(expected, { text: expected }).accepted).toBe(true)
  expect(assessTranscript(expected, { text: 'Bonjour le train part.' }).reason).toBe('below-agreement-threshold')
  expect(assessTranscript(expected, { text: expected, truncated: true }).reason).toBe('asr-truncated')
  expect(assessTranscript('Une \ue000gure.', { text: 'Une figure.' }).reason).toBe('undecoded-glyphs')
  expect(assessTranscript(expected, { text: '' }).reason).toBe('empty-asr')
  const all = Array.from({ length: 100 }, (_, i) => `mot${i}`).join(' ')
  const sufficient = Array.from({ length: 80 }, (_, i) => `mot${i}`).join(' ')
  const insufficient = Array.from({ length: 61 }, (_, i) => `mot${i}`).join(' ')
  expect(assessTranscript(all, { text: sufficient }).accepted).toBe(true)
  expect(assessTranscript(all, { text: insufficient }).accepted).toBe(false)
})

const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function options(p = page, { excerpt = true, piste = 15, text = expected } = {}) {
  await mkdir(resolve('tmp'), { recursive: true }); const root = await mkdtemp(resolve('tmp/excerpt-test-')); roots.push(root)
  const target = join(root, 'output'); await mkdir(join(target, 'media'), { recursive: true }); await writeFile(join(target, 'media/audio.mp3'), 'authored audio placeholder')
  return { book: { id: excerpt ? 'latelier-b2' : 'latelier-b1' }, samples: [p], media: [{ kind: 'audio', piste, page: p.page, file: 'audio.mp3', locations: [{ page: p.page }], sourceRef: { kind: 'textbook', id: 'latelier-b1', page: p.page } }], candidates: [], navigation: { units: [{ sections: excerpt ? [{ title: "L'extrait", startPage: p.page, endPage: p.page }] : [] }] }, target, cache: join(root, 'cache'), transcribe: async () => ({ segmentation: 'chunked-v2', text }), noAsr: false }
}
const ref = ({ page }) => ({ kind: 'textbook', id: 'latelier-b1', page })
it('publishes verified page text as joined, with source line IDs and pending manual review', async () => {
  const opts = await options(), result = await supplementEpubTranscripts(opts)
  const matched = matchTranscripts(result.candidates, opts.media, ref)
  expect(matched.quarantined).toHaveLength(0)
  expect(matched.published[0]).toMatchObject({ accuracy: 'joined', agreement: 1, text: expected, review: 'pending-human-review', gradingEligible: false, origin: 'page-excerpt' })
})
it.each([
  ['no-asr', { noAsr: true }, 'asr-not-run'],
  ['failure', { transcribe: async () => { throw new Error('fixture unavailable') } }, 'asr-failed'],
  ['mismatch', { transcribe: async () => ({ segmentation: 'chunked-v2', text: 'Un autre sujet.' }) }, 'below-agreement-threshold'],
  ['truncated', { transcribe: async () => ({ segmentation: 'chunked-v2', text: expected, truncated: true }) }, 'asr-truncated'],
])('quarantines %s with a specific reason', async (_, override, reason) => {
  const opts = { ...await options(), ...override }, result = await supplementEpubTranscripts(opts)
  expect(matchTranscripts(result.candidates, opts.media, ref).quarantined[0].reason).toBe(reason)
})
it('uses asr only for a special B1 track with no printed body, never marks it dual-source verified', async () => {
  const opts = await options({ ...page, page: 13, rawLines: [line('instruction', 'Écoutez le dialogue.', 50, 200)] }, { excerpt: false, piste: 5, text: 'Bonjour, le café est ouvert.' })
  const result = await supplementEpubTranscripts(opts), matched = matchTranscripts(result.candidates, opts.media, ref)
  expect(matched.published[0]).toMatchObject({ accuracy: 'asr', origin: 'local-whisper', gradingEligible: false, review: 'asr-only' })
})
it('keeps a printed but mismatched dialogue in review instead of silently replacing it with asr', async () => {
  const opts = await options({ ...page, page: 135, rawLines: body }, { excerpt: false, piste: 95, text: 'Le train part dans dix minutes.' })
  const result = await supplementEpubTranscripts(opts)
  expect(matchTranscripts(result.candidates, opts.media, ref).published).toHaveLength(0)
  expect(result.candidates[0].accuracy).toBe('joined')
})
it('reuses ASR cache without invoking Whisper twice', async () => {
  const opts = await options(); let calls = 0
  opts.transcribe = async () => { calls++; return { segmentation: 'chunked-v2', text: expected } }
  await supplementEpubTranscripts(opts); await supplementEpubTranscripts(opts)
  expect(calls).toBe(1)
})
it('retains fifteen samples including all required content categories', () => {
  const titles = ['Tableau des contenus', 'Situation 1', 'La fabrique', "L'extrait", 'Mémo', 'Mission', 'Transcriptions des audios', 'Transcriptions des vidéos']
  const data = { samples: Array.from({ length: 20 }, (_, i) => ({ order: i + 1, page: i + 1, key: `${i + 1}`, text: 'Inventé' })), sections: titles.map((title, i) => ({ title, startPage: i + 1 })), units: Array.from({ length: 10 }, (_, i) => ({ startPage: i + 9, sections: [] })) }
  const samples = reviewSamples(data)
  expect(samples).toHaveLength(15)
  for (const title of titles) expect(samples.some((p) => p.category === title)).toBe(true)
  expect(samples.some((p) => p.category === '单元标题')).toBe(true)
})
