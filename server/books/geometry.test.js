// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { matchGeometry, applyGeometry, runGeometry } from '../../scripts/content/books/geometry.mjs'
import { writeJson, readJson, fileHash } from '../../scripts/content/books/storage.mjs'

const bbox = { x: 40, y: 100, width: 100, height: 20 }
const line = { id: 'questions:1:line-1', text: 'Elle lit.', rawText: 'Elle lit.', bbox }
const tokens = [{ start: 0, end: 4, text: 'Elle', bbox: { ...bbox, width: 40 } }, { start: 5, end: 9, text: 'lit.', bbox: { ...bbox, x: 90, width: 50 } }]
const page = { pdfPage: 1, role: 'questions', width: 600, height: 800, pngHash: 'png-hash', lines: [line] }
it('adds measured boxes only for an identical transcript in the same region', () => {
  const result = { width: 600, height: 800, lines: [{ text: line.text, bbox, tokens }] }
  expect(matchGeometry(page, result)).toEqual([{ id: line.id, text: line.text, tokens }])
  expect(matchGeometry(page, { ...result, lines: [{ ...result.lines[0], text: 'Elle rit.' }] })).toEqual([])
  expect(matchGeometry(page, { ...result, lines: [{ ...result.lines[0], bbox: { ...bbox, y: 300 } }] })).toEqual([])
  expect(matchGeometry(page, { ...result, lines: [{ ...result.lines[0], tokens: [tokens[0]] }] })).toEqual([])
  expect(matchGeometry(page, { ...result, lines: [result.lines[0], result.lines[0]] })).toEqual([])
})
it('rejects stale PNG/text provenance and malformed ranges without mutating the source', () => {
  const source = { manifest: { id: 'vp-b2c1', documents: { questions: { pages: [{ pdfPage: 1, text: 'text/1.json' }] } }, files: { 'text/1.json': 'text-hash' } }, manifestSha256: 'source-hash', pages: [page], answerPages: [] }
  const geometry = { version: 1, book: 'vp-b2c1', sourceManifestSha256: 'source-hash', pages: [{ role: 'questions', pdfPage: 1, pngHash: 'png-hash', textHash: 'text-hash', lines: [{ id: line.id, text: line.text, tokens }] }] }
  expect(applyGeometry(source, geometry).pages[0].lines[0].tokens).toEqual(tokens)
  expect(source.pages[0].lines[0].tokens).toBeUndefined()
  expect(() => applyGeometry(source, { ...geometry, sourceManifestSha256: 'changed' })).toThrow('源清单')
  const bad = structuredClone(geometry); bad.pages[0].lines[0].tokens[0].end = 50
  expect(() => applyGeometry(source, bad)).toThrow('token')
  bad.pages[0].textHash = 'changed'
  expect(() => applyGeometry(source, bad)).toThrow('页指纹')
})
const roots = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
it('recognizes only unresolved pages into a new output and resumes without another call', async () => {
  const root = await mkdtemp(join(tmpdir(), 'books-geometry-test-')); roots.push(root)
  const book = 'vp-b2c1', fromContent = join(root, 'source'), directory = join(fromContent, 'books', book), report = join(root, 'report.json')
  await writeJson(join(directory, 'pages/1.png'), { authored: 'not a real PNG; fake recognizer only' })
  const imageHash = await fileHash(join(directory, 'pages/1.png'))
  await writeJson(join(directory, 'text/1.json'), { ...page, pngHash: imageHash })
  const textHash = await fileHash(join(directory, 'text/1.json'))
  await writeJson(join(directory, 'manifest.json'), { id: book, documents: { questions: { pages: [{ pdfPage: 1, text: 'text/1.json', image: 'pages/1.png', pngHash: imageHash }] } }, files: { 'text/1.json': textHash } })
  const sourceHash = await fileHash(join(directory, 'manifest.json'))
  await writeJson(report, { [book]: { unresolved: [{ pdfPage: 1, cause: 'overlap', reasons: ['underline-position-ambiguous'], closedTextOnly: true }, { pdfPage: 2, cause: 'example', reasons: [], closedTextOnly: true }] } })
  const recognize = vi.fn(async () => ({ width: 600, height: 800, lines: [{ text: line.text, bbox, tokens }] }))
  const opts = { fromContent, report, to: join(root, 'geometry'), recognize }
  await runGeometry(opts); await runGeometry(opts)
  expect(recognize).toHaveBeenCalledTimes(1)
  expect((await readJson(join(opts.to, 'books', book, 'geometry.json'))).pages).toHaveLength(1)
  expect(await fileHash(join(directory, 'manifest.json'))).toBe(sourceHash)
})
