import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bundledContentRoot, contentItemRoot, contentLayers, contentSectionRoot, listContentItems, modelDirectories } from './contentLibrary.mjs'
import { createTextbookRoutes } from './textbooks/index.mjs'
import { examCatalogue } from './exams/content.mjs'
import { editoContentLocation, discoverEditoLibrary } from './edito.mjs'
import { mergeCahiersArchives } from './private-library.mjs'
import { refreshCahiersIndex } from './cahiersIndex.mjs'
import { transcriptionStatus } from './transcription.mjs'

// Placeholder content only: every folder is a fresh temporary directory filled with invented files.
const directories = []
const previous = process.env.PARCOURS_BUNDLED_CONTENT
function temp(prefix) { const path = mkdtempSync(join(tmpdir(), prefix)); directories.push(path); return path }
function put(root, path, value) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value)) }
beforeEach(() => { delete process.env.PARCOURS_BUNDLED_CONTENT })
afterEach(() => {
  if (previous === undefined) delete process.env.PARCOURS_BUNDLED_CONTENT; else process.env.PARCOURS_BUNDLED_CONTENT = previous
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
})

async function request(handler, path) {
  const chunks = [], response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status) => { response.status = status; response.headersSent = true }
  await handler({ url: path, method: 'GET', headers: {} }, new URL(path, 'http://localhost'), response)
  await new Promise((resolve) => (response.writableFinished ? resolve() : response.on('finish', resolve)))
  return { status: response.status, text: Buffer.concat(chunks).toString() }
}

describe('content library layers', () => {
  it('has no bundled layer unless PARCOURS_BUNDLED_CONTENT names an existing absolute folder', () => {
    const local = temp('content-local-')
    expect(bundledContentRoot({})).toBeUndefined()
    expect(bundledContentRoot({ PARCOURS_BUNDLED_CONTENT: 'relative/path' })).toBeUndefined()
    expect(bundledContentRoot({ PARCOURS_BUNDLED_CONTENT: join(local, 'missing') })).toBeUndefined()
    expect(contentLayers(local, {})).toEqual([local])
  })

  it('reads the library first, falls back to the local archive, and lets the library win for the same id', () => {
    const bundled = temp('content-bundled-'), local = temp('content-local-'), env = { PARCOURS_BUNDLED_CONTENT: bundled }
    put(bundled, 'textbooks/latelier-a1/manifest.json', { id: 'latelier-a1', title: 'Livre inventé (bundled)' })
    put(local, 'textbooks/latelier-a1/manifest.json', { id: 'latelier-a1', title: 'Livre inventé (local)' })
    put(local, 'textbooks/latelier-a2/manifest.json', { id: 'latelier-a2', title: 'Livre inventé A2' })
    expect(listContentItems(local, 'textbooks', env)).toEqual([
      { name: 'latelier-a1', root: join(bundled, 'textbooks') },
      { name: 'latelier-a2', root: join(local, 'textbooks') },
    ])
    expect(contentItemRoot(local, 'textbooks', 'latelier-a1', env)).toBe(join(bundled, 'textbooks'))
    expect(contentItemRoot(local, 'textbooks', 'latelier-a2', env)).toBe(join(local, 'textbooks'))
    expect(contentItemRoot(local, 'textbooks', 'latelier-b9', env)).toBe(join(local, 'textbooks'))
    expect(contentItemRoot(local, 'textbooks', '../escape', env)).toBe(join(local, 'textbooks'))

    put(local, 'acfle/exercises.json', '[]')
    expect(contentSectionRoot(local, 'acfle', 'exercises.json', env)).toBe(join(local, 'acfle'))
    put(bundled, 'acfle/exercises.json', '[]')
    expect(contentSectionRoot(local, 'acfle', 'exercises.json', env)).toBe(join(bundled, 'acfle'))
  })

  it('serves textbooks and exams from both layers through the existing routes', async () => {
    const bundled = temp('content-bundled-'), local = temp('content-local-')
    process.env.PARCOURS_BUNDLED_CONTENT = bundled
    put(bundled, 'textbooks/latelier-a1/manifest.json', { id: 'latelier-a1', title: 'Bundled A1' })
    put(bundled, 'textbooks/latelier-a1/transcripts.json', '[]')
    put(local, 'textbooks/latelier-a1/manifest.json', { id: 'latelier-a1', title: 'Local A1' })
    put(local, 'textbooks/latelier-b1/manifest.json', { id: 'latelier-b1', title: 'Local B1' })
    const routes = createTextbookRoutes({ directory: local })
    const list = await request(routes, '/api/textbooks')
    expect(list.status).toBe(200)
    expect(JSON.parse(list.text).map((book) => [book.id, book.title])).toEqual([['latelier-a1', 'Bundled A1'], ['latelier-b1', 'Local B1']])
    expect((await request(routes, '/api/textbooks/latelier-a1/transcripts')).text).toBe('[]')
    expect(JSON.parse((await request(routes, '/api/textbooks/latelier-b1/manifest')).text).title).toBe('Local B1')

    const exam = (id, title) => ({ schemaVersion: 1, id, title, sections: {}, fingerprint: 'f', files: [] })
    put(bundled, 'exams/delf-b2-sujet-1/manifest.json', exam('delf-b2-sujet-1', 'Bundled'))
    put(local, 'exams/delf-b2-sujet-1/manifest.json', exam('delf-b2-sujet-1', 'Local'))
    put(local, 'exams/delf-b2-sujet-2/manifest.json', exam('delf-b2-sujet-2', 'Local 2'))
    expect((await examCatalogue(local)).map((m) => [m.id, m.title])).toEqual([['delf-b2-sujet-1', 'Bundled'], ['delf-b2-sujet-2', 'Local 2']])
  })

  it('keeps reading the local archive alone when there is no library (older profiles, trial builds)', async () => {
    const local = temp('content-local-')
    put(local, 'textbooks/latelier-a2/manifest.json', { id: 'latelier-a2', title: 'Local A2' })
    const list = await request(createTextbookRoutes({ directory: local }), '/api/textbooks')
    expect(JSON.parse(list.text).map((book) => book.id)).toEqual(['latelier-a2'])
  })
})

describe('Édito, Cahiers and models from the library', () => {
  it('reads Édito, its transcript index and the practice sheet from the library layout', () => {
    const bundled = temp('content-bundled-'), environment = { PARCOURS_BUNDLED_CONTENT: bundled }
    put(bundled, 'edito/Édito B2 inventé 学生用书.pdf', '%PDF-placeholder')
    put(bundled, 'edito/Édito B2 inventé 学生用书音频/edito_b2_piste001.mp3', 'placeholder')
    put(bundled, 'edito/Édito B2 inventé 练习册音频/01_Edito_B2_Cahier.mp3', 'placeholder')
    put(bundled, 'edito/student-transcripts.json', { schemaVersion: 1, tracks: [{ trackNumber: 1, transcript: 'Texte inventé.' }] })
    put(bundled, 'personal/资料/打印/练习题-打印单面/练习题.pdf', '%PDF-placeholder')
    const location = editoContentLocation({ environment })
    expect(location.root).toBe(join(bundled, 'edito'))
    expect(location.transcriptIndex).toBe(join(bundled, 'edito', 'student-transcripts.json'))
    expect(location.materialsRoot).toBe(join(bundled, 'personal', '资料'))
    // An explicit root (tests, PARCOURS_LIBRARY_ROOT) still wins over the library.
    expect(editoContentLocation({ root: '/tmp/edito-explicit', environment }).root).toBe('/tmp/edito-explicit')

    process.env.PARCOURS_BUNDLED_CONTENT = bundled
    const library = discoverEditoLibrary()
    expect(library.collections.student.map((file) => file.trackNumber)).toEqual([1])
    expect(library.collections.workbook.map((file) => file.trackNumber)).toEqual([1])
    expect(library.transcripts.get(1)?.transcript).toBe('Texte inventé.')
    expect(library.documents.practice).toBe(join(bundled, 'personal', '资料', '打印', '练习题-打印单面', '练习题.pdf'))
  })

  it('merges the bundled and local Cahiers indexes, the bundled issue winning', () => {
    const issue = (id, fileName, articles, label) => ({ id, fileName, title: label, articles: Array.from({ length: articles }, (_, index) => ({ id: `${id}-${index}`, cadenceDays: 1 })) })
    const bundled = { schemaVersion: 2, generatedAt: '2026-12-01T00:00:00.000Z', issues: [issue('a', 'Cahiers 2025_04.pdf', 2, 'bundled')], counts: { issues: 1, articles: 2, readingDays: 2 } }
    const local = { schemaVersion: 2, generatedAt: '2026-12-03T00:00:00.000Z', issues: [issue('a', 'Cahiers 2025_04.pdf', 9, 'local'), issue('b', 'Cahiers 2026_01.pdf', 1, 'new')], counts: { issues: 2, articles: 10, readingDays: 10 } }
    const merged = mergeCahiersArchives([bundled, local])
    expect(merged.issues.map((item) => [item.id, item.title])).toEqual([['b', 'new'], ['a', 'bundled']])
    expect(merged.counts).toEqual({ issues: 2, articles: 3, readingDays: 3 })
    expect(merged.generatedAt).toBe('2026-12-03T00:00:00.000Z')
    expect(mergeCahiersArchives([undefined, local])).toBe(local)
    expect(mergeCahiersArchives([undefined, { schemaVersion: 1 }])).toBeUndefined()
  })

  it('refreshes only into the local index and treats bundled issues as known', async () => {
    const bundled = temp('content-bundled-'), local = temp('content-local-'), issues = join(bundled, 'magazines/cahiers/issues')
    put(bundled, 'magazines/cahiers/issues/Cahiers du Cinema 2025_04_fr.pdf', '%PDF-placeholder')
    put(bundled, 'magazines/cahiers/issues/Cahiers du Cinema 2025_05_fr.pdf', '%PDF-placeholder')
    const bundledIndex = join(bundled, 'magazines/cahiers/articles.json')
    put(bundled, 'magazines/cahiers/articles.json', { schemaVersion: 2, issues: [{ id: 'x', fileName: 'Cahiers du Cinema 2025_04_fr.pdf', articles: [{ cadenceDays: 1 }] }], counts: { articles: 1 } })
    const before = readFileSync(bundledIndex, 'utf8')
    chmodSync(join(bundled, 'magazines/cahiers'), 0o555)
    const extracted = []
    const indexPath = join(local, 'private-data', 'cahiers-articles.json')
    const result = await refreshCahiersIndex({ roots: [issues], indexPath, knownIndexPaths: [bundledIndex], now: new Date('2026-12-04T00:00:00Z'),
      extract: async (_path, fileName) => { extracted.push(fileName); return { id: 'y', fileName, title: 'invented', articles: [{ cadenceDays: 1 }] } } })
    expect(extracted).toEqual(['Cahiers du Cinema 2025_05_fr.pdf'])
    expect(result.added).toHaveLength(1)
    expect(JSON.parse(readFileSync(indexPath, 'utf8')).issues.map((item) => item.fileName)).toEqual(['Cahiers du Cinema 2025_05_fr.pdf'])
    expect(readFileSync(bundledIndex, 'utf8')).toBe(before)
    chmodSync(join(bundled, 'magazines/cahiers'), 0o755)
  })

  it('reports a bundled whisper model as installed without writing to the library', async () => {
    const bundled = temp('content-bundled-'), local = temp('models-local-')
    const model = Buffer.alloc(1_100_000); model.write('GGUF', 0, 'ascii')
    mkdirSync(join(bundled, 'models'))
    writeFileSync(join(bundled, 'models', 'whisper-large-v3-turbo-Q5_K_M.gguf'), model)
    process.env.PARCOURS_BUNDLED_CONTENT = bundled
    expect(modelDirectories(local)).toEqual([join(bundled, 'models'), local])
    const status = await transcriptionStatus({ directory: local, engineProbe: () => ({ available: true }), audioDecoderProbe: () => ({ available: true }) })
    const large = status.models.find((item) => item.fileName === 'whisper-large-v3-turbo-Q5_K_M.gguf')
    expect(large).toMatchObject({ installed: true, bundled: true })
    expect(status.modelDirectory).toBe(local)
    expect(existsSync(join(local, 'whisper-large-v3-turbo-Q5_K_M.gguf'))).toBe(false)
  })
})
