// @vitest-environment node
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { layoutBlocks, deduplicateLines } from '../../scripts/content/textbooks/layout-blocks.mjs'
import { extractPage, paragraphsFromLines, normalizeSmallCaps } from '../../scripts/content/textbooks/layout.mjs'
import { invisibleCharacter } from '../../scripts/content/textbooks/visibility.mjs'
import { alignWords, pairScans } from '../../scripts/content/textbooks/alignment.mjs'
import { matchTranscripts } from '../../scripts/content/textbooks/manifest.mjs'
import { cachedTranscription } from '../../scripts/content/textbooks/asr-cache.mjs'
import { writeJson } from '../../scripts/content/textbooks/files.mjs'
import { auditPage } from '../../scripts/content/textbooks/join-audit.mjs'
const line = (id, text, x, y, width = 180) => ({ id, text, fontSize: 20, accuracy: 'joined', bbox: { x, y, width, height: 20 } })
it('keeps simultaneous photo captions in separate blocks and paragraphs', () => {
  const rows = [line('a', 'Un paysage calme.', 80, 80), line('b', 'Le vent se lève.', 100, 105, 160), line('c', 'Une autre photo.', 285, 80), line('d', 'Le soleil revient.', 285, 105)]
  const result = layoutBlocks(rows, 600), paragraphs = paragraphsFromLines(result.lines)
  expect(result.lines.map((l) => l.id)).toEqual(['a', 'b', 'c', 'd'])
  expect(paragraphs.map((p) => p.text)).toEqual(['Un paysage calme. Le vent se lève.', 'Une autre photo. Le soleil revient.'])
})
it('reads three prose columns from left to right and never merges paragraphs across blocks', () => {
  const rows = [20, 240, 460].flatMap((x, i) => [line(`${i}a`, 'Une longue phrase de notre histoire.', x, 50), line(`${i}b`, 'La suite de cette petite histoire.', x, 75)])
  const result = layoutBlocks(rows.reverse(), 680)
  expect(result.lines.map((l) => l.id)).toEqual(['0a', '0b', '1a', '1b', '2a', '2b'])
  expect(paragraphsFromLines(result.lines)).toHaveLength(3)
})
it('marks stable table cells with tabs and keeps each row outside paragraph merging', () => {
  const rows = [20, 220, 420].flatMap((x, i) => [line(`${i}a`, ['Lieu', 'Jour', 'Prix'][i], x, 50, 60), line(`${i}b`, ['Jardin', 'Lundi', 'Gratuit'][i], x, 80, 60)])
  const result = layoutBlocks(rows, 600)
  expect(result.lines.map((l) => [l.table, l.text])).toEqual([[true, 'Lieu\tJour\tPrix'], [true, 'Jardin\tLundi\tGratuit']])
  expect(paragraphsFromLines(result.lines)).toHaveLength(2)
})
it('splits a positioning gap inside one div before building reading blocks', () => {
  const page = extractPage('<html><head><meta name="viewport" content="width=600,height=800"><style>.t{font-size:20px;height:20px;bottom:600px;left:20px}.g{width:180px}</style></head><body><div class="t">Texte<span class="_ g"> </span>Autre</div></body></html>')
  expect(page.rawLines.map((l) => l.text)).toEqual(['Texte', 'Autre'])
  expect(page.blocks).toHaveLength(2)
  expect(page.lines.every((l) => !l.text.includes('Texte Autre'))).toBe(true)
})
it('deduplicates overprinting above 80% overlap but preserves repeated text elsewhere', () => {
  const a = line('a', 'Une phrase.', 30, 40)
  const result = deduplicateLines([a, line('b', a.text, 31, 41), line('c', a.text, 30, 100)])
  expect(result.lines.map((l) => l.id)).toEqual(['a', 'c'])
  expect(result.removed[0]).toMatchObject({ id: 'b', kept: 'a' })
})
it('removes white text on white, preserves white text on color, and records each removal', () => {
  const canvas = createCanvas(200, 100), ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 200, 100)
  ctx.fillStyle = '#1d5b85'; ctx.fillRect(100, 0, 100, 100)
  const pixels = ctx.getImageData(0, 0, 200, 100)
  expect(invisibleCharacter(pixels, { x: 20, y: 20, width: 10, height: 20 }, [255, 255, 255])).not.toBeNull()
  expect(invisibleCharacter(pixels, { x: 120, y: 20, width: 10, height: 20 }, [255, 255, 255])).toBeNull()
  const page = extractPage('<html><head><meta name="viewport" content="width=200,height=100"><style>.t{font-size:20px;height:20px;bottom:60px;left:20px}.white{color:rgb(255,255,255)}</style></head><body><div class="t">a<span class="white">i</span></div></body></html>', { rendered: { scale: 1, pixels, lines: [{ id: 'line-1', bbox: { x: 20, y: 20, width: 20, height: 20 } }] } })
  expect(page.text).toBe('a')
  expect(page.layoutReview.invisible[0]).toMatchObject({ line: 'line-1', character: 'i', color: [255, 255, 255] })
})
it('normalizes a same-height small-cap run without changing ordinary mixed-case words', () => {
  const metrics = { capHeight: 0.71 }, make = (text, top) => ({ text, metrics, ink: { top, bottom: 0 } })
  const small = [make('x', 0.548), make('I', 0.547), make('x', 0.548)]
  expect(normalizeSmallCaps(small)).toHaveLength(2); expect(small.map((p) => p.text).join('')).toBe('XIX')
  const ordinary = [make('I', 0.71), make('l', 0.74)]
  expect(normalizeSmallCaps(ordinary)).toEqual([])
})
it('uses an accent-only ASR spelling only when Lexique contains ASR but not OCR, retaining offsets', () => {
  const result = alignWords('Il va tres bien, Benoit.', 'Il va très bien, Benoît.', { lexicon: new Set(['très', 'benoît']) })
  expect(result.text).toBe('Il va très bien, Benoît.')
  expect(result.corrections.map((c) => [c.before, c.after])).toEqual([['tres', 'très'], ['Benoit', 'Benoît']])
  expect(result.tokens.every((t) => result.text.slice(t.start, t.end) === t.text)).toBe(true)
  expect(result.accuracy).toBe('ocr-verified')
  expect(alignWords('ou tres', 'où très', { lexicon: new Set(['ou', 'où', 'tres', 'très']) }).corrections).toEqual([])
})
it('accepts a 95% verified paragraph but leaves the unmatched token ineligible', () => {
  const text = Array.from({ length: 20 }, (_, i) => `mot${i}`).join(' '), asr = text.replace('mot19', 'autre')
  const aligned = alignWords(text, asr), ref = () => ({ kind: 'textbook', id: 'latelier-a2' })
  const result = matchTranscripts([{ ...aligned, kind: 'audio', piste: 1, pairingConfirmed: true }], [{ kind: 'audio', piste: 1, file: 'one.mp3' }], ref)
  expect(result.published[0].gradingEligible).toBe(true)
  expect(result.published[0].tokens.at(-1).accuracy).toBe('ocr')
})
it('keeps short repetition paired by number even with competing ASR candidates', () => {
  const transcripts = [{ piste: 1, text: 'Bonjour, bonsoir.' }]
  const weak = pairScans(transcripts, [{ piste: 1, text: 'Bonjour.' }, { piste: 2, text: 'Le train part demain.' }])
  expect(weak.matches[0]).toMatchObject({ oldPiste: 1, newPiste: 1 })
  const ambiguous = pairScans(transcripts, [{ piste: 1, text: 'Bonjour.' }, { piste: 2, text: 'Bonsoir.' }])
  expect(ambiguous.matches[0]).toMatchObject({ newPiste: 1 }); expect(ambiguous.issues).toEqual([])
  const different = pairScans(transcripts, [{ piste: 1, text: 'Le train part demain.' }, { piste: 2, text: 'Bonjour, bonsoir.' }])
  expect(different.matches[0]).toMatchObject({ newPiste: 1, confirmed: false })
  expect(pairScans(transcripts, [{ piste: 1, text: '', comparisonText: '' }]).matches[0]).toMatchObject({ confirmed: false })
})
const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
it('does not reuse the old transcription cache, and rejects legacy output under a new cache key', async () => {
  const cache = await mkdtemp(join(tmpdir(), 'parcours-round4-')); roots.push(cache)
  await writeJson(join(cache, 'asr/key-model.json'), { text: 'Old' })
  await writeJson(join(cache, 'asr/key-model-chunked-v1.json'), { text: 'Old chunked', segmentation: 'chunked-v1' })
  const transcribe = vi.fn(async () => ({ text: 'New', segmentation: 'chunked-v2' })), options = { cache, kind: 'asr', key: 'key', model: 'model', transcribe }
  expect((await cachedTranscription(options)).text).toBe('New')
  await cachedTranscription(options); expect(transcribe).toHaveBeenCalledTimes(1)
  expect(JSON.parse(await readFile(join(cache, 'asr/key-model.json'))).text).toBe('Old')
  expect(JSON.parse(await readFile(join(cache, 'asr/key-model-chunked-v1.json'))).text).toBe('Old chunked')
  await expect(cachedTranscription({ ...options, key: 'old-chunked', transcribe: async () => ({ text: 'Old chunked', segmentation: 'chunked-v1' }) })).rejects.toThrow('版本不匹配')
  await expect(cachedTranscription({ ...options, key: 'other', transcribe: async () => ({ text: 'Legacy' }) })).rejects.toThrow('版本不匹配')
})
it('audits unknown words, trailing letters, mixed case, wide joins and repeated paint layers', () => {
  const a = line('a', 'Bonjour', 20, 40, 70), b = line('b', 'Bonjour', 22, 41, 70)
  const p = { key: '1', lines: [{ ...a, text: 'BonjourBonjour', fragments: [a, b] }, { ...line('wide', 'Un jardin', 20, 100), fragments: [line('x', 'Un', 20, 100, 20), line('y', 'jardin', 300, 100, 60)] }, line('z', 'jardini xIxe mystère', 20, 150)] }
  const result = auditPage(p, { lines: [{ text: 'Bonjour Un jardin XIXe mystère' }] }, new Set(['bonjour', 'un', 'jardin']))
  expect(result.wideLines).toHaveLength(1); expect(result.repeatedLines).toHaveLength(1)
  expect(result.trailingLetters.some((w) => w.word === 'jardini')).toBe(true)
  expect(result.mixedCase.some((w) => w.word === 'xIxe')).toBe(true)
  expect(result.suspicious.some((w) => w.word === 'mystère')).toBe(false)
})
it('removes overprinted characters inside one original line without deleting repeated words elsewhere', () => {
  const page = extractPage('<style>.fs{font-size:20px}._back{margin-left:-20px}</style><div class="t fs">12<span class="_ _back"></span>12</div>')
  expect(page.text).toBe('12')
  expect(page.layoutReview.characterOverprints).toHaveLength(2)
})
it('uses the curved glyph outline when a control-point box extends across a photo edge', () => {
  const c = createCanvas(150, 100), ctx = c.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 150, 100)
  ctx.fillStyle = '#245b86'; ctx.fillRect(70, 0, 80, 100)
  const outline = [['M', 0, 0], ['L', 0, 20], ['C', 60, 20, 60, 0, 0, 0]]
  expect(invisibleCharacter(ctx.getImageData(0, 0, 150, 100), { x: 20, y: 20, width: 60, height: 20 }, [255, 255, 255], outline)).toMatchObject({ method: 'glyph-outline' })
})
it('keeps a wide exercise marker and its heading in one block without making a wide-gap line', () => {
  const rows = [{ ...line('a', '5.', 330, 50, 20), sourceId: 'one' }, { ...line('b', 'À vous !', 420, 50, 100), sourceId: 'one' }, line('c', 'Un paragraphe à lire.', 30, 50), line('d', 'Voici la suite.', 30, 80)]
  const result = layoutBlocks(rows, 600)
  expect(result.lines.map((l) => l.text)).toEqual(['Un paragraphe à lire.', 'Voici la suite.', '5.', 'À vous !'])
  expect(result.lines[2].block).toBe(result.lines[3].block)
})
it('recognizes two-column tables from a ruling, while two unruled menu columns stay separate', async () => {
  const { hasTableRuling } = await import('../../scripts/content/textbooks/visibility.mjs')
  const rows = [20, 160].flatMap((x, i) => [line(`${i}a`, i ? 'Jour' : 'Lieu', x, 20, 60), line(`${i}b`, i ? 'Lundi' : 'Jardin', x, 50, 60)])
  expect(layoutBlocks(rows, 260).lines.some((l) => l.table)).toBe(false)
  const c = createCanvas(260, 100), ctx = c.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 260, 100); ctx.fillStyle = '#444'; ctx.fillRect(120, 10, 2, 80)
  const image = ctx.getImageData(0, 0, 260, 100), result = layoutBlocks(rows, 260, { tableRuling: (a, b) => hasTableRuling(image, a, b) })
  expect(result.lines.map((l) => l.text)).toEqual(['Lieu\tJour', 'Jardin\tLundi'])
})
it('keeps original div IDs and text for the legacy renderer while import splits the same layout', async () => {
  const { bindRenderedLines } = await import('../../scripts/content/textbooks/render-pages.mjs')
  const html = '<style>.fs{font-size:20px}._wide{width:100px}</style><div class="t fs">a<span class="_ _wide"> </span>b</div>'
  const extracted = extractPage(html, { sourceOnly: true }), box = { x: 0, y: 0, width: 120, height: 20 }
  const result = bindRenderedLines(extracted, { key: '1', lines: [{ id: 'line-1', text: 'a b', bbox: box }] }, { lines: [{ id: 'line-1', bbox: box, visible: true }] })
  expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ id: 'line-1', libraryLineId: 'line-1', text: 'a b' })
  expect(extractPage(html).rawLines).toHaveLength(2)
})
it('makes joined transcripts gradable only after the recorded joined-text acceptance', () => {
  const ref = () => ({ kind: 'textbook', id: 'latelier-b1' }), media = [{ kind: 'audio', piste: 1, file: 'one.mp3' }]
  const candidate = { kind: 'audio', piste: 1, text: 'Un texte joint.', accuracy: 'joined' }
  expect(matchTranscripts([candidate], media, ref).published[0]).toMatchObject({ gradingEligible: false, review: 'pending-human-review' })
  expect(matchTranscripts([candidate], media, ref, { joinedAccepted: true }).published[0]).toMatchObject({ gradingEligible: true, review: 'claude-reviewed' })
  expect(matchTranscripts([{ ...candidate, accuracy: 'ocr' }], media, ref, { joinedAccepted: true }).published[0].gradingEligible).toBe(false)
})
