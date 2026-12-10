import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync, renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Writable } from 'node:stream'
import { JSDOM } from 'jsdom'
import { afterEach, expect, it } from 'vitest'
import { documentTextFromDocument } from './documentText.mjs'
import { getPersonalNotesMaterialCatalog, getPersonalNotesMaterialLesson, streamPersonalNotesMaterialDocument } from './personal-notes-materials.mjs'
import { PRIVATE_PERSONAL_NOTES_LESSONS } from './personal-notes-materials-manifest.mjs'

const roots = []
const hash = (value) => createHash('sha256').update(value).digest('hex')
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

// Entirely authored synthetic HTML; never reads the learner's private library.
function fixture({ duplicate = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'parcours-personal-notes-')); roots.push(root)
  const fileName = 'Notes inventées.html', path = join(root, fileName.normalize('NFD'))
  const html = `<html><body><h1>2025-01-01</h1><p>Lina compte deux tasses. Elle en compte deux.</p><p>Un autre exemple inventé.</p>${duplicate ? '<p>Lina compte deux tasses. Elle en compte deux.</p>' : ''}<script>throw new Error('must never execute')</script></body></html>`
  writeFileSync(path, html)
  const dom = new JSDOM(html), text = documentTextFromDocument(dom.window.document); dom.window.close()
  const ref = (value) => { const startOffset = text.indexOf(value); return { startOffset, endOffset: startOffset + value.length, sha256: hash(value) } }
  const first = ref('Lina compte deux tasses. Elle en compte deux.'), second = ref('Un autre exemple inventé.')
  const manifest = {
    id: 'synthetic-notes', version: 1, title: 'Invented lesson', level: 'A2', weekIds: [15, 16], minutes: 18, outcome: 'Refer to a quantity.', sourceLabel: '2025-01-01 · synthetic',
    identity: { fileName, fileBytes: Buffer.byteLength(html), fileSha256: hash(html), canonicalTextCharacters: text.length, canonicalTextSha256: hash(text) },
    source: { resourceId: 'drive-a2-notes', title: 'Synthetic notes', edition: 'fixture', documentFormat: 'html', localPath: '/api/library/materials/document?id=synthetic-notes', url: '/api/library/materials/document?id=synthetic-notes', sha256: hash(html), license: 'Authored fixture', attribution: 'Not private notes' },
    blocks: [{ id: 'b1', sourceLabel: '2025-01-01 · examples', title: 'Lire', exercise: 'Synthetic', provenance: 'source-verbatim', textRefs: [first, second], anchorRef: first }],
    questions: [{ id: 'q1', blockId: 'b1', kind: 'choice', provenance: 'authored-from-source', prompt: 'Which quantity?', options: ['deux', 'cinq'], answers: ['deux'], evidenceRef: first, explanation: 'Read the quantity.' }, { id: 'q2', blockId: 'b1', kind: 'fill', provenance: 'authored-from-source', prompt: 'How many?', answers: ['deux', '2'], evidenceRef: first, explanation: 'Keep the quantity.' }],
    phrases: [{ id: 'p1', blockId: 'b1', termRef: ref('Elle en compte deux'), exampleRef: first, meaning: 'She counts two of them.', recallPrompt: 'Lina is counting cups; recall her count.', register: 'neutral' }],
    steps: [{ id: 'read', kind: 'read', title: 'Read', instruction: 'Read.', blockIds: ['b1'] }, { id: 'questions', kind: 'questions', title: 'Answer', instruction: 'Answer.', blockIds: ['b1'], questionIds: ['q1', 'q2'] }],
    output: { minimumLines: 4, prompt: 'Write four lines.', support: 'Saving is not grading.' },
  }
  return { root, path, html, text, manifest, options: { root, manifests: [manifest] }, first, second }
}
function mediaResponse() {
  const chunks = []
  const response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers }
  return { response, chunks }
}

it('resolves inert HTML through shared canonical extraction, normalizes filenames, and returns metadata-only catalog', async () => {
  const f = fixture()
  const catalog = await getPersonalNotesMaterialCatalog(f.options)
  expect(catalog.lessons).toEqual([{ id: f.manifest.id, title: f.manifest.title, resourceId: 'drive-a2-notes', level: 'A2', weekIds: [15, 16], minutes: 18, pages: [], sourceLabel: f.manifest.sourceLabel, available: true }])
  const lesson = await getPersonalNotesMaterialLesson(f.manifest.id, f.options)
  expect(lesson.blocks[0].text).toBe(`${f.text.slice(f.first.startOffset, f.first.endOffset)}\n\n${f.text.slice(f.second.startOffset, f.second.endOffset)}`)
  expect(lesson.blocks[0].page).toBeUndefined()
  expect(f.text.indexOf(lesson.blocks[0].textAnchor)).toBe(f.first.startOffset)
  expect(lesson.steps[1].questions.map((q) => q.kind)).toEqual(['choice', 'fill'])
  expect(lesson.blocks[0].text).toContain(lesson.steps[1].questions[0].evidence)
  expect(lesson.blocks[0].text).toContain(lesson.phrases[0].term)
  expect(lesson.blocks[0].text).toContain(lesson.phrases[0].example)
  expect(JSON.stringify(lesson)).not.toMatch(/textRefs|anchorRef|evidenceRef|startOffset|must never execute/)
  expect(JSON.stringify(catalog)).not.toContain('Lina')
  lesson.steps[1].questions[0].answers[0] = 'consumer mutation'
  expect((await getPersonalNotesMaterialLesson(f.manifest.id, f.options)).steps[1].questions[0].answers).toEqual(['deux'])
})

it.each(['missing', 'changed', 'replacement'])('fails closed for %s file, stays listed and recovers when restored', async (kind) => {
  const f = fixture()
  await getPersonalNotesMaterialLesson(f.manifest.id, f.options)
  if (kind === 'missing') rmSync(f.path)
  else if (kind === 'replacement') { const temp = join(f.root, 'replacement.html'); writeFileSync(temp, f.html.replace('Lina', 'Mina')); renameSync(temp, f.path) }
  else writeFileSync(f.path, f.html.replace('Lina', 'Mina'))
  const catalog = await getPersonalNotesMaterialCatalog(f.options)
  expect(catalog.lessons[0]).toMatchObject({ available: false, issue: expect.stringMatching(/恢复|重试/) })
  await expect(getPersonalNotesMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ code: kind === 'missing' ? 'SOURCE_MISSING' : 'SOURCE_MISMATCH' })
  writeFileSync(f.path, f.html)
  expect((await getPersonalNotesMaterialCatalog(f.options)).lessons[0].available).toBe(true)
})

it.each(['file-identity', 'canonical-hash', 'canonical-length', 'block-hash', 'block-range', 'evidence-hash', 'evidence-outside', 'phrase-hash', 'phrase-outside', 'anchor-hash', 'page', 'label', 'choice-answer', 'empty-fill', 'step-block', 'step-question', 'duplicate-id'])('rejects invalid %s binding', async (kind) => {
  const f = fixture(), m = f.manifest
  if (kind === 'file-identity') m.source.sha256 = '0'.repeat(64)
  if (kind === 'canonical-hash') m.identity.canonicalTextSha256 = '0'.repeat(64)
  if (kind === 'canonical-length') m.identity.canonicalTextCharacters += 1
  if (kind === 'block-hash') m.blocks[0].textRefs[1].sha256 = '0'.repeat(64)
  if (kind === 'block-range') m.blocks[0].textRefs[1].endOffset = f.text.length + 1
  if (kind === 'evidence-hash') m.questions[0].evidenceRef = { ...f.first, sha256: '0'.repeat(64) }
  if (kind === 'evidence-outside') m.questions[0].evidenceRef = { startOffset: 0, endOffset: 10, sha256: hash(f.text.slice(0, 10)) }
  if (kind === 'phrase-hash') m.phrases[0].termRef.sha256 = '0'.repeat(64)
  if (kind === 'phrase-outside') m.phrases[0].exampleRef = { startOffset: 0, endOffset: 10, sha256: hash(f.text.slice(0, 10)) }
  if (kind === 'anchor-hash') m.blocks[0].anchorRef = { ...f.first, sha256: '0'.repeat(64) }
  if (kind === 'page') m.blocks[0].page = 1
  if (kind === 'label') m.blocks[0].sourceLabel = ''
  if (kind === 'choice-answer') m.questions[0].answers = ['six']
  if (kind === 'empty-fill') m.questions[1].answers = []
  if (kind === 'step-block') m.steps[0].blockIds = ['missing']
  if (kind === 'step-question') m.steps[1].questionIds = ['missing']
  if (kind === 'duplicate-id') m.questions[1].id = 'q1'
  await expect(getPersonalNotesMaterialLesson(m.id, f.options)).rejects.toMatchObject({ statusCode: 409 })
})

it('rejects a nonunique anchor even when file, canonical and fragment hashes all match', async () => {
  const f = fixture({ duplicate: true })
  await expect(getPersonalNotesMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ code: 'ANCHOR_AMBIGUOUS' })
})

it.each(['GET', 'HEAD', 'Range'])('streams verified HTML for %s and rechecks every call', async (mode) => {
  const f = fixture(), { response, chunks } = mediaResponse()
  const request = { method: mode === 'HEAD' ? 'HEAD' : 'GET', headers: mode === 'Range' ? { range: 'bytes=0-9' } : {}, url: '/?path=/untrusted&root=/untrusted' }
  const finished = once(response, 'finish')
  await streamPersonalNotesMaterialDocument(request, response, f.manifest.id, f.options)
  await finished
  expect(response.status).toBe(mode === 'Range' ? 206 : 200)
  expect(response.headers['Content-Type']).toBe('text/html; charset=utf-8')
  expect(response.headers['Cache-Control']).toBe('private, no-store')
  expect(Buffer.concat(chunks).toString()).toBe(mode === 'HEAD' ? '' : mode === 'Range' ? f.html.slice(0, 10) : f.html)
  writeFileSync(f.path, f.html.replace('Lina', 'Mina'))
  const rejected = mediaResponse()
  await expect(streamPersonalNotesMaterialDocument(request, rejected.response, f.manifest.id, f.options)).rejects.toMatchObject({ code: 'SOURCE_MISMATCH' })
  expect(rejected.response.headers).toBeUndefined()
})

it('rejects unknown IDs, traversal filenames and symlinks outside the trusted library', async () => {
  const f = fixture()
  await expect(getPersonalNotesMaterialLesson('../source', f.options)).rejects.toMatchObject({ code: 'UNKNOWN_LESSON' })
  f.manifest.identity.fileName = '../source.html'
  await expect(getPersonalNotesMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ code: 'REFERENCE_INVALID' })
  f.manifest.identity.fileName = 'Notes inventées.html'
  const external = fixture()
  rmSync(f.path); symlinkSync(external.path, f.path)
  await expect(getPersonalNotesMaterialLesson(f.manifest.id, f.options)).rejects.toMatchObject({ code: 'SOURCE_MISSING' })
})

it('ships the bounded A2 teaching contract without private excerpt fields or invented pages', () => {
  const [manifest] = PRIVATE_PERSONAL_NOTES_LESSONS
  expect(manifest.id).toBe('private-a2-notes-pronouns-0214-0215')
  expect(manifest.source).toMatchObject({ resourceId: 'drive-a2-notes', documentFormat: 'html' })
  expect(manifest.weekIds).toEqual([15, 16]); expect(manifest.version).toBe(1)
  expect(manifest.blocks).toHaveLength(4)
  expect(manifest.blocks.every((b) => !('text' in b) && !('textAnchor' in b) && !('page' in b) && b.sourceLabel && b.anchorRef && b.textRefs.length)).toBe(true)
  expect(manifest.questions.filter((q) => q.kind === 'choice')).toHaveLength(2)
  expect(manifest.questions.filter((q) => q.kind === 'fill')).toHaveLength(4)
  expect(manifest.questions.every((q) => !('evidence' in q))).toBe(true)
  expect(manifest.phrases.every((p) => !('term' in p) && !('example' in p))).toBe(true)
  expect(manifest.phrases).toHaveLength(3)
  expect(manifest.phrases[1].recallPrompt).toContain('法语单词')
  expect(manifest.output.minimumLines).toBe(4)
  expect(manifest.output.support).toContain('不代表')
  expect(manifest.steps.map((step) => step.kind)).toEqual(['read', 'questions', 'output', 'collect'])
})
