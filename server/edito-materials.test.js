import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Writable } from 'node:stream'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { getPrivateMaterialCatalog, getPrivateMaterialLesson, streamPrivateMaterialAudio, streamPrivateMaterialDocument } from './edito-materials.mjs'
import { PRIVATE_EDITO_LESSONS } from './edito-materials-manifest.mjs'

const roots = []
const digest = (text) => createHash('sha256').update(text).digest('hex')
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

// Entirely authored fixture. No private PDF, audio, transcript, or printed textbook exercise.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'parcours-private-material-'))
  roots.push(root)
  const directory = join(root, 'Fixture 学生用书音频')
  mkdirSync(directory)
  const pdfPath = join(root, 'Fixture 学生用书.pdf'), audioPath = join(directory, 'fixture_piste001.mp3'), transcriptPath = join(root, 'transcripts.json')
  const pdf = 'synthetic-pdf', audio = 'synthetic-mp3', text = 'Dans notre atelier imaginaire, Léa range trois pinceaux. Puis elle écrit une note.'
  writeFileSync(pdfPath, pdf); writeFileSync(audioPath, audio)
  const index = { schemaVersion: 1, tracks: [{ trackNumber: 1, page: 13, title: 'Notre atelier inventé', transcript: text }] }
  const raw = JSON.stringify(index)
  writeFileSync(transcriptPath, raw)
  const ref = (startOffset, endOffset) => ({ startOffset, endOffset, sha256: digest(text.slice(startOffset, endOffset)) })
  const termStart = text.indexOf('trois pinceaux')
  const manifest = {
    id: 'synthetic-lesson', version: 1, title: 'Une note dans notre atelier', level: 'B2', weekIds: [37, 38], minutes: 20,
    outcome: 'Lire puis écrire une note.',
    source: { resourceId: 'drive-edito-b2', title: 'Fixture', edition: 'test', localPath: '/api/library/edito/document?kind=student', sha256: digest(pdf), license: 'synthetic', attribution: 'Authored test fixture', url: '/local-fixture' },
    identity: { pdfBytes: Buffer.byteLength(pdf), pdfSha256: digest(pdf), audioBytes: Buffer.byteLength(audio), audioSha256: digest(audio), indexSha256: digest(raw), transcriptCharacters: text.length, transcriptSha256: digest(text), trackNumber: 1, sourcePage: 13, transcriptPage: 199, trackTitle: index.tracks[0].title },
    audio: { url: '/api/listening/edito/audio?collection=student&track=1', title: 'fixture', expectedDurationSeconds: 12, sha256: digest(audio), sourcePage: 13, transcriptPage: 199 },
    introBlock: { id: 'intro', page: 13, title: 'Listen first', exercise: 'fixture introduction', provenance: 'authored-from-source', text: 'Listen, then read.' },
    blocks: [{ id: 'source', page: 199, title: 'The note', exercise: 'fixture transcript', provenance: 'source-verbatim', textRef: ref(0, text.length) }],
    questions: [{ id: 'q1', blockId: 'source', kind: 'choice', provenance: 'authored-from-source', prompt: 'Que range Léa ?', options: ['Trois pinceaux.', 'Deux crayons.'], answers: ['Trois pinceaux.'], explanation: 'La première phrase indique les objets.', evidenceRef: ref(0, text.indexOf(' Puis')) }],
    steps: [{ id: 'listen', title: 'Listen', kind: 'listen', instruction: 'Listen first.', blockIds: ['intro'] }, { id: 'read', title: 'Read', kind: 'read', instruction: 'Read the source.', blockIds: ['source'] }, { id: 'understand', title: 'Answer', kind: 'questions', instruction: 'Choose.', blockIds: ['source'], questionIds: ['q1'] }],
    phrases: [{ id: 'phrase', blockId: 'source', termRef: ref(termStart, termStart + 'trois pinceaux'.length), exampleRef: ref(0, text.indexOf(' Puis')), meaning: '三支画笔', recallPrompt: '回忆三个画笔的名词短语。', register: 'neutral' }],
    output: { minimumLines: 2, prompt: 'Write two paragraphs.', support: 'Saved without language assessment.' },
  }
  return { root, pdfPath, audioPath, transcriptPath, index, text, manifest, options: { root, transcriptPath, manifests: [manifest] } }
}

function saveIndex(f, { updateWholeHash = false, updateTrackHash = false } = {}) {
  const raw = JSON.stringify(f.index)
  writeFileSync(f.transcriptPath, raw)
  if (updateWholeHash) f.manifest.identity.indexSha256 = digest(raw)
  if (updateTrackHash) {
    f.manifest.identity.transcriptSha256 = digest(f.index.tracks[0].transcript)
    f.manifest.identity.transcriptCharacters = f.index.tracks[0].transcript.length
  }
}

function mediaResponse() {
  const chunks = []
  const response = new Writable({ write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() } })
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers }
  return { response, chunks }
}

describe('private Édito material resolver', () => {
  it.each([
    ['audio', streamPrivateMaterialAudio, 'audioPath'],
    ['document', streamPrivateMaterialDocument, 'pdfPath'],
  ])('rechecks the %s before streaming after the lesson was loaded', async (_kind, stream, pathKey) => {
    const f = fixture()
    await getPrivateMaterialLesson('synthetic-lesson', f.options)
    writeFileSync(f[pathKey], 'replacement-source')
    const { response, chunks } = mediaResponse()
    await expect(stream({ method: 'GET', headers: {} }, response, 'synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'SOURCE_MISMATCH' })
    expect(response.status).toBeUndefined()
    expect(chunks).toHaveLength(0)
  })

  it.each([
    ['audio', streamPrivateMaterialAudio, 'synthetic-mp3', 'audio/mpeg'],
    ['document', streamPrivateMaterialDocument, 'synthetic-pdf', 'application/pdf'],
  ])('retains GET/HEAD/Range for verified %s and ignores request-supplied source selectors', async (_kind, stream, expected, contentType) => {
    const f = fixture()
    for (const [method, range, status, body] of [['GET', undefined, 200, expected], ['GET', 'bytes=2-5', 206, expected.slice(2, 6)], ['HEAD', undefined, 200, '']]) {
      const { response, chunks } = mediaResponse()
      const finished = once(response, 'finish')
      await stream({ method, headers: range ? { range } : {}, url: '/?kind=workbook&collection=workbook&track=999&root=/untrusted&transcriptPath=/untrusted', body: { root: '/untrusted' } }, response, 'synthetic-lesson', f.options)
      await finished
      expect(response.status).toBe(status)
      expect(response.headers['Content-Type']).toBe(contentType)
      expect(Buffer.concat(chunks).toString()).toBe(body)
    }
  })

  it.each([streamPrivateMaterialAudio, streamPrivateMaterialDocument])('rejects unknown lesson IDs and changed transcript before emitting media', async (stream) => {
    const f = fixture()
    const { response, chunks } = mediaResponse()
    await expect(stream({ method: 'HEAD', headers: {} }, response, '../private-file', f.options)).rejects.toMatchObject({ code: 'UNKNOWN_LESSON' })
    await getPrivateMaterialLesson('synthetic-lesson', f.options)
    writeFileSync(f.transcriptPath, '{}')
    await expect(stream({ method: 'HEAD', headers: {} }, response, 'synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'SOURCE_MISMATCH' })
    expect(response.status).toBeUndefined()
    expect(chunks).toHaveLength(0)
  })

  it('resolves only the selected local source with first-listen guidance separate from transcript, and returns a text-free catalog', async () => {
    const f = fixture()
    const catalog = await getPrivateMaterialCatalog(f.options)
    expect(catalog.lessons).toEqual([{ id: 'synthetic-lesson', title: f.manifest.title, resourceId: 'drive-edito-b2', level: 'B2', weekIds: [37, 38], minutes: 20, pages: [13, 199], available: true }])
    expect(JSON.stringify(catalog)).not.toContain(f.text)
    const lesson = await getPrivateMaterialLesson('synthetic-lesson', f.options)
    expect(lesson.blocks[0].text).not.toContain('Léa')
    expect(lesson.steps[0]).toMatchObject({ kind: 'listen', blockIds: ['intro'] })
    expect(lesson.blocks[1].text).toBe(f.text)
    expect(lesson.steps[2].questions[0].evidence).toBe('Dans notre atelier imaginaire, Léa range trois pinceaux.')
    expect(lesson.phrases[0]).toMatchObject({ term: 'trois pinceaux', example: 'Dans notre atelier imaginaire, Léa range trois pinceaux.', recallPrompt: f.manifest.phrases[0].recallPrompt })
    expect(lesson.audio).toEqual(f.manifest.audio)
    expect(JSON.stringify(lesson)).not.toContain(f.root)
    expect(lesson).not.toHaveProperty('identity')
    expect(lesson.blocks[1]).not.toHaveProperty('textRef')
    expect(lesson.steps[2].questions[0]).not.toHaveProperty('evidenceRef')
  })

  it('rejects unknown IDs before any source streaming', async () => {
    const f = fixture()
    await expect(getPrivateMaterialLesson('../transcripts.json', f.options)).rejects.toMatchObject({ code: 'UNKNOWN_LESSON', statusCode: 404 })
  })

  it.each(['pdfPath', 'audioPath', 'transcriptPath'])('reports a missing %s without a substitute lesson', async (pathKey) => {
    const f = fixture(); rmSync(f[pathKey])
    const catalog = await getPrivateMaterialCatalog(f.options)
    expect(catalog.lessons[0]).toMatchObject({ available: false })
    expect(catalog.lessons[0].issue).toMatch(/缺少|无法读取/)
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'SOURCE_MISSING' })
  })

  it('reuses asynchronous file hashes but invalidates cache on replacement even at the same path and byte length', async () => {
    const f = fixture()
    // Native ESM module: intercept the real built-in before import in an isolated process.
    const script = `
      import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
      import {resolve} from 'node:path'; import {pathToFileURL} from 'node:url';
      let reads = 0; const original = fs.createReadStream;
      fs.createReadStream = (...args) => { reads++; return original(...args) }; syncBuiltinESMExports();
      const {getPrivateMaterialLesson, getPrivateMaterialCatalog} = await import(pathToFileURL(resolve('server/edito-materials.mjs')));
      const f = JSON.parse(process.argv[1]);
      await getPrivateMaterialLesson('synthetic-lesson', f.options); const first = reads;
      await Promise.all([getPrivateMaterialLesson('synthetic-lesson', f.options), getPrivateMaterialCatalog(f.options)]); const shared = reads;
      const replacement = f.pdfPath + '.replacement'; fs.writeFileSync(replacement, 'replacement!!');
      if(fs.statSync(replacement).size !== fs.statSync(f.pdfPath).size) throw Error('Fixture must preserve byte length');
      fs.renameSync(replacement, f.pdfPath); let code;
      try {await getPrivateMaterialLesson('synthetic-lesson', f.options)} catch(error) {code = error.code}
      const replaced = reads; fs.writeFileSync(f.pdfPath, 'synthetic-pdf');
      const restored = await getPrivateMaterialLesson('synthetic-lesson', f.options);
      console.log(JSON.stringify({first, shared, replaced, code, restored: restored.id}));
    `
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, JSON.stringify({ options: f.options, pdfPath: f.pdfPath })])
    expect(JSON.parse(stdout)).toEqual({ first: 3, shared: 3, replaced: 4, code: 'SOURCE_MISMATCH', restored: 'synthetic-lesson' })
  })

  it('rejects an audio replacement independently of an unchanged PDF and transcript', async () => {
    const f = fixture(); writeFileSync(f.audioPath, 'different-mp3')
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toThrow('配套音轨与这份课堂核对过的版本不一致')
  })

  it('rejects index tampering, then still rejects modified track text if only the index hash was updated', async () => {
    const f = fixture(); f.index.tracks[0].transcript = f.text.replace('trois', 'douze'); saveIndex(f)
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'SOURCE_MISMATCH' })
    saveIndex(f, { updateWholeHash: true })
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'TRANSCRIPT_MISMATCH' })
  })

  it.each(['missing', 'duplicate', 'title', 'page'])('rejects %s track identity even with a matching whole index hash', async (change) => {
    const f = fixture()
    if (change === 'missing') f.index.tracks[0].trackNumber = 2
    if (change === 'duplicate') f.index.tracks.push({ ...f.index.tracks[0] })
    if (change === 'title') f.index.tracks[0].title = 'Another audio'
    if (change === 'page') f.index.tracks[0].page = 16
    saveIndex(f, { updateWholeHash: true })
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: ['missing', 'duplicate'].includes(change) ? 'TRANSCRIPT_INVALID' : 'TRANSCRIPT_MISMATCH' })
  })

  it.each(['block', 'question', 'term', 'example'])('validates the exact %s substring hash instead of trusting the overall transcript', async (target) => {
    const f = fixture()
    const ref = target === 'block' ? f.manifest.blocks[0].textRef : target === 'question' ? f.manifest.questions[0].evidenceRef : target === 'term' ? f.manifest.phrases[0].termRef : f.manifest.phrases[0].exampleRef
    ref.sha256 = '0'.repeat(64)
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'REFERENCE_MISMATCH' })
  })

  it('rejects out-of-block evidence even when it is an authentic substring elsewhere in the transcript', async () => {
    const f = fixture(); const boundary = f.text.indexOf(' Puis')
    f.manifest.blocks[0].textRef = { startOffset: 0, endOffset: boundary, sha256: digest(f.text.slice(0, boundary)) }
    f.manifest.questions[0].evidenceRef = { startOffset: boundary, endOffset: f.text.length, sha256: digest(f.text.slice(boundary)) }
    await expect(getPrivateMaterialLesson('synthetic-lesson', f.options)).rejects.toMatchObject({ code: 'REFERENCE_INVALID' })
  })

  it('keeps the production manifest source-free with seven source-bound questions and six offset-only review phrases', () => {
    const lesson = PRIVATE_EDITO_LESSONS[0]
    expect(lesson.audio.url).toBe(`/api/library/materials/audio?id=${lesson.id}`)
    expect(lesson.source.localPath).toBe(`/api/library/materials/document?id=${lesson.id}`)
    expect(lesson.weekIds).toEqual([37, 38])
    expect(lesson.steps.map((step) => step.kind)).toEqual(['listen', 'read', 'questions', 'questions', 'output', 'collect'])
    expect(lesson.steps.filter((step) => step.kind === 'questions').map((step) => step.questionIds.length)).toEqual([4, 3])
    expect(lesson.questions).toHaveLength(7)
    expect(lesson.phrases).toHaveLength(6)
    expect(lesson.output.minimumLines).toBe(2)
    expect(lesson.identity.transcriptCharacters).toBe(2070)
    const readingBlocks = lesson.steps.find((step) => step.kind === 'read').blockIds.map((id) => lesson.blocks.find((block) => block.id === id))
    expect(readingBlocks.map((block) => block.textRef.startOffset)).toEqual([0, 474, 1103, 1799])
    expect(readingBlocks.at(-1).textRef.endOffset).toBe(2070)
    expect(lesson.audio.sha256).toBe(lesson.identity.audioSha256)
    for (const block of lesson.blocks) expect(block).not.toHaveProperty('text')
    for (const phrase of lesson.phrases) {
      expect(phrase).not.toHaveProperty('term'); expect(phrase).not.toHaveProperty('example')
      expect(phrase.recallPrompt.length).toBeGreaterThan(15)
      const context = lesson.blocks.find((block) => block.id === phrase.blockId)
      expect(context.textRef.endOffset - context.textRef.startOffset).toBeLessThanOrEqual(165)
    }
    for (const question of lesson.questions) {
      expect(question).not.toHaveProperty('evidence')
      const block = lesson.blocks.find((item) => item.id === question.blockId)
      expect(question.evidenceRef.startOffset).toBeGreaterThanOrEqual(block.textRef.startOffset)
      expect(question.evidenceRef.endOffset).toBeLessThanOrEqual(block.textRef.endOffset)
      if (question.kind === 'choice') expect(question.options.filter((option) => question.answers.includes(option))).toHaveLength(1)
    }
    expect(JSON.stringify(lesson)).not.toContain('/Users/')
  })
})
