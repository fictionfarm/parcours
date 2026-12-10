// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createLibraryCovers, joinTextItems, libraryCoversDirectory, renderFirstPage, toCoverJpeg } from './libraryCovers.mjs'

// Every image and PDF here is made by the test; the cache is a temporary folder.
const made = []
const cacheFolder = () => { const root = mkdtempSync(join(tmpdir(), 'parcours-covers-')); made.push(root); return join(root, 'library-covers') }
afterEach(() => { for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true }) })

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const later = () => { let release; const promise = new Promise((resolve) => { release = resolve }); return { promise, release } }

/** A one-page PDF with one line of text, written by hand (pdf.js reads it). */
function pdf(text) {
  const stream = `BT /F1 24 Tf 60 700 Td (${text}) Tj ET`
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let out = '%PDF-1.4\n'; const offsets = []
  objects.forEach((object, index) => { offsets.push(out.length); out += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

describe('cover cache', () => {
  it('lives under PARCOURS_CACHE_DIR, else the Mac’s Caches folder, never in the learn or books folders', () => {
    expect(libraryCoversDirectory({ PARCOURS_CACHE_DIR: '/tmp/x' })).toBe('/tmp/x/library-covers')
    if (process.platform === 'darwin') expect(libraryCoversDirectory({})).toBe(join(homedir(), 'Library', 'Caches', 'Parcours', 'library-covers'))
  })
  it('makes a cover once, then answers from the cache', async () => {
    const covers = createLibraryCovers({ directory: cacheFolder() })
    let calls = 0
    const make = async () => { calls++; return { jpeg: JPEG, meta: { editor: 'Claire Martin' } } }
    expect(await covers.get('cahiers-aaaaaaaaaaaa', { fingerprint: 'f1', make })).toEqual(JPEG)
    expect(await covers.get('cahiers-aaaaaaaaaaaa', { fingerprint: 'f1', make })).toEqual(JPEG)
    // A new catalogue (server restart) still finds it on disk.
    expect(await createLibraryCovers({ directory: covers.directory }).get('cahiers-aaaaaaaaaaaa', { fingerprint: 'f1', make })).toEqual(JPEG)
    expect(calls).toBe(1)
    expect(await covers.meta('cahiers-aaaaaaaaaaaa')).toMatchObject({ editor: 'Claire Martin' })
    expect(covers.has('cahiers-aaaaaaaaaaaa')).toBe(true)
  })
  it('makes it again when the source changes, and drops the old file', async () => {
    const covers = createLibraryCovers({ directory: cacheFolder() })
    let calls = 0
    const make = async () => { calls++; return { jpeg: Buffer.concat([JPEG, Buffer.from([calls])]) } }
    await covers.get('textbook-latelier-a1', { fingerprint: 'size:1', make })
    const second = await covers.get('textbook-latelier-a1', { fingerprint: 'size:2', make })
    expect(calls).toBe(2)
    expect(second.at(-1)).toBe(2)
    expect(readdirSync(covers.directory).filter((name) => name.endsWith('.jpg'))).toHaveLength(1)
  })
  it('answers nothing when the cover cannot be made, and does not try the same source again', async () => {
    const covers = createLibraryCovers({ directory: cacheFolder() })
    let calls = 0
    const make = async () => { calls++; throw new Error('illisible') }
    expect(await covers.get('edito-student', { fingerprint: 'f', make })).toBeUndefined()
    expect(await covers.get('edito-student', { fingerprint: 'f', make })).toBeUndefined()
    expect(calls).toBe(1)
    expect(await covers.get('../etc', { fingerprint: 'f', make })).toBeUndefined()
  })
  it('shares one making between requests for the same id and makes at most two at a time', async () => {
    const covers = createLibraryCovers({ directory: cacheFolder() })
    const gate = later()
    let running = 0, most = 0, calls = 0
    const make = async () => { calls++; running++; most = Math.max(most, running); await gate.promise; running--; return { jpeg: JPEG } }
    const requests = [covers.get('book-0000000000000001', { fingerprint: 'a', make }), covers.get('book-0000000000000001', { fingerprint: 'a', make }),
      covers.get('book-0000000000000002', { fingerprint: 'a', make }), covers.get('book-0000000000000003', { fingerprint: 'a', make })]
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(running).toBe(2)
    gate.release()
    expect((await Promise.all(requests)).every((jpeg) => jpeg?.equals(JPEG))).toBe(true)
    expect(calls).toBe(3)
    expect(most).toBe(2)
  })
  it('renders a PDF’s first page and scales any image to a 300 px JPEG', async () => {
    const png = await renderFirstPage({ bytes: pdf('Une revue inventee') })
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
    const jpeg = await toCoverJpeg(png)
    expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8])
    const { loadImage } = await import('@napi-rs/canvas')
    const image = await loadImage(jpeg)
    expect(image.width).toBe(300)
    expect(Math.abs(image.height - 792 * 300 / 612)).toBeLessThanOrEqual(2)
  })
})

describe('text items (12-04)', () => {
  const item = (str, x, y, width, hasEOL = false) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10, hasEOL })
  it('joins a word set as two items, spaces items apart, and breaks lines', () => {
    expect(joinTextItems([item('Réd', 0, 100, 18), item('acteur', 18.5, 100, 30), item('en chef', 60, 100, 35, true), item('Marc', 0, 88, 22), item('Lenoir', 25, 88, 30)]))
      .toBe('Rédacteur en chef\nMarc Lenoir')
    expect(joinTextItems([item('Paul ', 0, 50, 25), item('Roux', 25, 50, 20), item('Page', 0, 20, 20)])).toBe('Paul Roux\nPage')
  })
  it('keeps an empty page empty', () => {
    expect(joinTextItems([])).toBe('')
    expect(joinTextItems([{ type: 'beginMarkedContent' }])).toBe('')
  })
})
