import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Writable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { cahiersArticleSource } from './private-library.mjs'
import { extractCahiersArticleLayout } from './cahiers-layout.mjs'
import { getCahiersMaterialCatalog, getCahiersMaterialLesson, streamCahiersMaterialDocument } from './cahiers-materials.mjs'
import { PRIVATE_CAHIERS_LESSONS } from './cahiers-materials-manifest.mjs'

vi.mock('./private-library.mjs', async (original) => ({ ...await original(), cahiersArticleSource: vi.fn() }))
vi.mock('./cahiers-layout.mjs', async (original) => ({ ...await original(), extractCahiersArticleLayout: vi.fn(), renderCahiersPage: vi.fn() }))
const roots = []
const hash = (value) => createHash('sha256').update(value).digest('hex')
afterEach(() => { vi.resetAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

// All body text and PDF bytes are authored test fixtures, never the private article.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-cahiers-material-')); roots.push(root)
  const fileName = 'Cahiers Synthetic.pdf'
  const documentId = `cahiers-${createHash('sha1').update(fileName).digest('hex').slice(0, 12)}`
  const pdf = '%PDF-synthetic-content-for-range-tests', path = join(root, fileName)
  const text = 'Dans notre revue inventée, Léa défend un jardin ouvert. Elle reconnaît toutefois le coût de son entretien.'
  const article = { id: 'article-11111111111111', title: 'Un jardin inventé', author: 'Auteur fictif', pages: [5], spreads: [{ page: 5, text }] }
  const issue = { id: documentId, number: '1', title: 'Revue fictive', fileName, articles: [article] }
  const archive = { schemaVersion: 2, issues: [issue] }, indexPath = join(root, 'index.json')
  writeFileSync(path, pdf); writeFileSync(indexPath, JSON.stringify(archive))
  const ref = (startOffset, endOffset) => ({ page: 5, startOffset, endOffset, sha256: hash(text.slice(startOffset, endOffset)) })
  const sentenceEnd = text.indexOf(' Elle'), termStart = text.indexOf('un jardin ouvert')
  const manifest = {
    id: 'synthetic-cahiers', version: 1, title: 'Read an invented argument', level: 'B2', weekIds: [49, 50], minutes: 18, outcome: 'Distinguer une proposition de sa limite.',
    identity: { articleId: article.id, documentId, fileName, page: 5, articleTitle: article.title, author: article.author, issueNumber: '1', pdfSha256: hash(pdf), canonicalTextCharacters: text.length, canonicalTextSha256: hash(text) },
    source: { resourceId: 'drive-cahiers', title: article.title, edition: 'fixture', localPath: '/api/library/materials/document?id=synthetic-cahiers', url: '/api/library/materials/document?id=synthetic-cahiers', sha256: hash(pdf), license: 'Authored fixture', attribution: 'Not a real article' },
    blocks: [{ id: 'first', page: 5, title: 'Lire', exercise: 'Fiction', provenance: 'source-verbatim', textRef: ref(0, text.length) }],
    questions: [{ id: 'q1', blockId: 'first', kind: 'choice', provenance: 'authored-from-source', prompt: 'Que défend Léa ?', options: ['Un jardin ouvert.', 'Un jardin fermé.'], answers: ['Un jardin ouvert.'], explanation: 'La première phrase indique sa proposition.', evidenceRef: ref(0, sentenceEnd) }],
    steps: [{ id: 'read', title: 'Lire', instruction: 'Lire.', kind: 'read', blockIds: ['first'] }, { id: 'understand', title: 'Comprendre', instruction: 'Choisir.', kind: 'questions', blockIds: ['first'], questionIds: ['q1'] }],
    phrases: [{ id: 'p1', blockId: 'first', termRef: ref(termStart, termStart + 'un jardin ouvert'.length), exampleRef: ref(0, sentenceEnd), meaning: '开放花园', recallPrompt: '以 un 开头回忆花园及其状态，三个词。', register: 'neutral' }],
    output: { minimumLines: 2, prompt: 'Écrire deux paragraphes.', support: 'Sauvegarde seulement.' },
  }
  const response = { issue: { ...issue, documentId }, article }
  const direct = { spreads: article.spreads, detectedTitle: article.title, detectedAuthor: article.author }
  vi.mocked(cahiersArticleSource).mockImplementation(async () => structuredClone(response))
  vi.mocked(extractCahiersArticleLayout).mockImplementation(async () => structuredClone(direct))
  return { root, path, pdf, text, article, issue, archive, indexPath, response, direct, manifest, options: { root, indexPath, manifests: [manifest] } }
}
const saveIndex = (f) => writeFileSync(f.indexPath, JSON.stringify(f.archive))
function mediaResponse() {
  const chunks = []
  const response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers }
  return { response, chunks }
}

it('resolves only source-bound text, evidence and phrase context, with metadata-only catalog', async () => {
  const f = fixture()
  const catalog = await getCahiersMaterialCatalog(f.options)
  expect(catalog.lessons).toEqual([{ id: f.manifest.id, title: f.manifest.title, resourceId: 'drive-cahiers', level: 'B2', weekIds: [49, 50], minutes: 18, pages: [5], available: true }])
  const lesson = await getCahiersMaterialLesson(f.manifest.id, f.options)
  expect(lesson.blocks[0].text).toBe(f.text)
  const q = lesson.steps[1].questions[0]
  expect(q.evidence).toBe(f.text.slice(0, f.text.indexOf(' Elle')))
  expect(q.options).toContain(q.answers[0])
  expect(lesson.phrases[0].term).toBe('un jardin ouvert')
  expect(lesson.blocks[0].text).toContain(lesson.phrases[0].example)
  expect(lesson.audio).toBeUndefined()
  expect(lesson.source.localPath).toContain('/materials/document?id=')
  expect(cahiersArticleSource).toHaveBeenCalledExactlyOnceWith(f.article.id)
  expect(extractCahiersArticleLayout).toHaveBeenCalledExactlyOnceWith(f.path, f.article)
  // Cached source is not re-extracted for every metadata request, and consumer mutations do not poison it.
  lesson.blocks[0].text = 'consumer mutation'
  expect((await getCahiersMaterialLesson(f.manifest.id, f.options)).blocks[0].text).toBe(f.text)
  expect(extractCahiersArticleLayout).toHaveBeenCalledOnce()
})

it.each(['pdf', 'index', 'article'])('reports missing %s recoverably without hiding the catalog entry', async (kind) => {
  const f = fixture()
  if (kind === 'pdf') rmSync(f.path)
  if (kind === 'index') rmSync(f.indexPath)
  if (kind === 'article') { f.issue.articles = []; saveIndex(f) }
  const result = await getCahiersMaterialCatalog(f.options)
  expect(result.lessons[0]).toMatchObject({ available: false, issue: expect.stringMatching(/恢复|重试/) })
  await expect(getCahiersMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ statusCode: 409 })
  writeFileSync(f.path, f.pdf); f.issue.articles = [f.article]; saveIndex(f)
  expect((await getCahiersMaterialCatalog(f.options)).lessons[0].available).toBe(true)
})

it.each(['title', 'author', 'pages', 'documentId'])('rejects changed article identity: %s', async (field) => {
  const f = fixture()
  if (field === 'documentId') f.issue.id = 'cahiers-000000000000'
  else f.article[field] = field === 'pages' ? [6] : 'Different article'
  saveIndex(f)
  await expect(getCahiersMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ statusCode: 409 })
  expect(cahiersArticleSource).not.toHaveBeenCalled()
})

it.each(['fallback', 'extract-failed', 'neighbor', 'wrong-response'])('rejects %s rather than accepting unverified canonical text', async (kind) => {
  const f = fixture()
  if (kind === 'fallback') f.response.article = { ...f.article, spreads: [{ page: 5, text: `HEADER ${f.text} AUTHOR` }] }
  if (kind === 'extract-failed') vi.mocked(extractCahiersArticleLayout).mockRejectedValue(new Error('offline'))
  if (kind === 'neighbor') f.direct.spreads = [{ page: 5, text: `${f.text} Other article.` }]
  if (kind === 'wrong-response') f.response.article = { ...f.article, id: 'article-22222222222222' }
  await expect(getCahiersMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ statusCode: 409 })
})

it.each(['full-text', 'block', 'evidence', 'phrase', 'outside-block', 'page', 'open-answer'])('rejects invalid %s source contract', async (kind) => {
  const f = fixture()
  if (kind === 'full-text') f.manifest.identity.canonicalTextSha256 = '0'.repeat(64)
  if (kind === 'block') f.manifest.blocks[0].textRef.sha256 = '0'.repeat(64)
  if (kind === 'evidence') f.manifest.questions[0].evidenceRef.sha256 = '0'.repeat(64)
  if (kind === 'phrase') f.manifest.phrases[0].termRef.sha256 = '0'.repeat(64)
  if (kind === 'outside-block') f.manifest.questions[0].evidenceRef.endOffset = f.text.length + 1
  if (kind === 'page') f.manifest.phrases[0].exampleRef.page = 6
  if (kind === 'open-answer') f.manifest.questions[0].answers = ['Something else.']
  await expect(getCahiersMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ statusCode: 409 })
})

it('rejects unknown IDs before any private source is accessed', async () => {
  const f = fixture()
  await expect(getCahiersMaterialLesson('../another-file', f.options)).rejects.toMatchObject({ statusCode: 404 })
  expect(cahiersArticleSource).not.toHaveBeenCalled()
})

it.each(['GET', 'HEAD', 'Range'])('rechecks replacement before actual %s document request, then recovers', async (method) => {
  const f = fixture()
  await getCahiersMaterialLesson(f.manifest.id, f.options)
  const replacement = join(f.root, 'replacement.pdf'); writeFileSync(replacement, 'x'.repeat(f.pdf.length)); renameSync(replacement, f.path)
  const failed = mediaResponse()
  const request = { method: method === 'HEAD' ? 'HEAD' : 'GET', headers: method === 'Range' ? { range: 'bytes=2-5' } : {} }
  await expect(streamCahiersMaterialDocument(request, failed.response, f.manifest.id, f.options)).rejects.toMatchObject({ code: 'SOURCE_MISMATCH', statusCode: 409 })
  expect(failed.response.status).toBeUndefined(); expect(failed.chunks).toEqual([])
  writeFileSync(f.path, f.pdf)
  const { response, chunks } = mediaResponse(); const finished = once(response, 'finish')
  await streamCahiersMaterialDocument({ ...request, url: '/?id=untrusted&root=/untrusted', body: { path: '/untrusted' } }, response, f.manifest.id, f.options)
  await finished
  expect(response.status).toBe(method === 'Range' ? 206 : 200)
  expect(response.headers['Content-Type']).toBe('application/pdf')
  expect(Buffer.concat(chunks).toString()).toBe(method === 'HEAD' ? '' : method === 'Range' ? f.pdf.slice(2, 6) : f.pdf)
  expect(extractCahiersArticleLayout).toHaveBeenCalledTimes(2)
})

it('invalidates extracted lesson cache after an index changes instead of reusing a stale article', async () => {
  const f = fixture()
  await getCahiersMaterialLesson(f.manifest.id, f.options)
  f.article.author = 'New author'; saveIndex(f)
  await expect(getCahiersMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ code: 'ARTICLE_MISMATCH' })
})

it('keeps the real manifest source-free and its four closed questions tied to the verified page', () => {
  const manifest = PRIVATE_CAHIERS_LESSONS[0]
  expect(manifest.weekIds).toEqual([49, 50]); expect(manifest.source.resourceId).toBe('drive-cahiers')
  expect(manifest.identity.canonicalTextCharacters).toBe(3840)
  expect(manifest.questions).toHaveLength(4); expect(manifest.phrases).toHaveLength(4)
  for (const block of manifest.blocks) { expect(block).not.toHaveProperty('text'); expect(block.page).toBe(5); expect(block.textRef.sha256).toMatch(/^[a-f0-9]{64}$/) }
  for (const q of manifest.questions) {
    const block = manifest.blocks.find((item) => item.id === q.blockId)
    expect(q.answers).toHaveLength(1); expect(q.options).toContain(q.answers[0])
    expect(q.options.every((option) => option.length <= 90)).toBe(true)
    expect(q.evidenceRef.startOffset).toBeGreaterThanOrEqual(block.textRef.startOffset)
    expect(q.evidenceRef.endOffset).toBeLessThanOrEqual(block.textRef.endOffset)
    expect(q).not.toHaveProperty('evidence')
  }
  for (const phrase of manifest.phrases) { expect(phrase).not.toHaveProperty('term'); expect(phrase).not.toHaveProperty('example'); expect(phrase.recallPrompt).toBeTruthy() }
  expect(manifest.output.minimumLines).toBe(2)
})
