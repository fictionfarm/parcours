import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { discoverEditoLibrary, streamEditoAudio, streamEditoDocument } from './edito.mjs'
import { PRIVATE_EDITO_LESSONS } from './edito-materials-manifest.mjs'

const hashes = new Map()
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const identity = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')

export class PrivateMaterialError extends Error {
  constructor(code, message, statusCode = 409) {
    super(message)
    this.name = 'PrivateMaterialError'
    this.code = code
    this.statusCode = statusCode
  }
}

async function fileDigest(path, label) {
  if (!path) throw new PrivateMaterialError('SOURCE_MISSING', `本机缺少${label}，请接入对应的私人教材文件。`)
  let canonical, before
  try {
    canonical = await realpath(path)
    before = await stat(canonical, { bigint: true })
  } catch {
    throw new PrivateMaterialError('SOURCE_MISSING', `本机无法读取${label}，请检查文件是否仍在资料库。`)
  }
  if (!before.isFile()) throw new PrivateMaterialError('SOURCE_MISSING', `${label}不是可读取的文件。`)
  const signature = identity(before)
  const cached = hashes.get(canonical)
  if (cached?.signature === signature) return cached.result
  const result = (async () => {
    const hash = createHash('sha256')
    try {
      for await (const chunk of createReadStream(canonical)) hash.update(chunk)
      const after = await stat(canonical, { bigint: true })
      if (identity(after) !== signature || await realpath(path) !== canonical) {
        throw new PrivateMaterialError('SOURCE_CHANGED', `${label}在核对期间发生变化，请重试。`)
      }
      return { sha256: hash.digest('hex'), bytes: Number(before.size) }
    } catch (error) {
      if (error instanceof PrivateMaterialError) throw error
      throw new PrivateMaterialError('SOURCE_UNREADABLE', `${label}读取失败，请检查本机文件后重试。`)
    }
  })()
  const entry = { signature, result }
  hashes.set(canonical, entry)
  // Bound metadata cache; source text is never cached here.
  if (hashes.size > 32) hashes.delete(hashes.keys().next().value)
  try { return await result } catch (error) {
    if (hashes.get(canonical) === entry) hashes.delete(canonical)
    throw error
  }
}

async function verifyFile(path, expectedHash, bytes, label) {
  const actual = await fileDigest(path, label)
  if (actual.sha256 !== expectedHash || bytes !== undefined && actual.bytes !== bytes) {
    throw new PrivateMaterialError('SOURCE_MISMATCH', `${label}与这份课堂核对过的版本不一致，请恢复对应文件；课堂不会使用替代内容。`)
  }
}

function extract(text, ref, label) {
  if (!ref || !Number.isInteger(ref.startOffset) || !Number.isInteger(ref.endOffset) || ref.startOffset < 0 || ref.endOffset <= ref.startOffset || ref.endOffset > text.length) {
    throw new PrivateMaterialError('REFERENCE_INVALID', `${label}的来源区间无效，需重新核对教案。`)
  }
  const selected = text.slice(ref.startOffset, ref.endOffset)
  if (sha256(selected) !== ref.sha256) throw new PrivateMaterialError('REFERENCE_MISMATCH', `${label}的原文片段与教案不一致，需重新核对来源。`)
  return selected
}

function sourceBlock(manifest, id) {
  const block = manifest.blocks.find((item) => item.id === id)
  if (!block) throw new PrivateMaterialError('REFERENCE_INVALID', '活动缺少对应原文块。')
  return block
}
function contained(outer, inner) {
  if (!inner || inner.startOffset < outer.startOffset || inner.endOffset > outer.endOffset) {
    throw new PrivateMaterialError('REFERENCE_INVALID', '活动证据不在对应原文块中。')
  }
}

async function resolveLesson(manifest, options) {
  let library
  try { library = discoverEditoLibrary(options) } catch {
    throw new PrivateMaterialError('SOURCE_UNREADABLE', '本机私人资料库无法读取，请检查资料目录。')
  }
  const expected = manifest.identity
  if (manifest.source.sha256 !== expected.pdfSha256 || manifest.audio.sha256 !== expected.audioSha256) {
    throw new PrivateMaterialError('REFERENCE_INVALID', '课堂的文档或音频身份与来源清单不一致。')
  }
  const audioPath = library.collections.student.find((track) => track.trackNumber === expected.trackNumber)?.path
  await Promise.all([
    verifyFile(library.documents.student, expected.pdfSha256, expected.pdfBytes, '学生用书 PDF'),
    verifyFile(audioPath, expected.audioSha256, expected.audioBytes, '配套音轨'),
    verifyFile(library.transcriptPath, expected.indexSha256, undefined, '私人转录索引'),
  ])
  // Re-read asynchronously and check these exact bytes, rather than using the discovery snapshot.
  let raw
  try { raw = await readFile(library.transcriptPath) } catch {
    throw new PrivateMaterialError('SOURCE_UNREADABLE', '私人转录索引读取失败，请检查文件后重试。')
  }
  if (sha256(raw) !== expected.indexSha256) throw new PrivateMaterialError('SOURCE_CHANGED', '私人转录索引在核对后发生变化，请重试。')
  let index
  try { index = JSON.parse(raw.toString('utf8')) } catch {
    throw new PrivateMaterialError('TRANSCRIPT_INVALID', '私人转录索引不是有效的 JSON。')
  }
  const matches = index?.schemaVersion === 1 && Array.isArray(index.tracks) ? index.tracks.filter((track) => track.trackNumber === expected.trackNumber) : []
  if (matches.length !== 1) throw new PrivateMaterialError('TRANSCRIPT_INVALID', '私人转录索引缺少唯一的指定音轨。')
  const track = matches[0]
  if (track.page !== expected.sourcePage || track.title !== expected.trackTitle || typeof track.transcript !== 'string') {
    throw new PrivateMaterialError('TRANSCRIPT_MISMATCH', '转录的音轨标题或教材页与课堂不一致。')
  }
  const text = track.transcript
  if (text.length !== expected.transcriptCharacters || sha256(text) !== expected.transcriptSha256) {
    throw new PrivateMaterialError('TRANSCRIPT_MISMATCH', '该音轨的完整转录与核对过的内容不一致，不能沿用原课堂。')
  }
  const blocks = manifest.blocks.map(({ textRef, ...block }) => ({ ...block, text: extract(text, textRef, '阅读原文') }))
  const questions = manifest.questions.map(({ evidenceRef, ...question }) => {
    contained(sourceBlock(manifest, question.blockId).textRef, evidenceRef)
    return { ...question, evidence: extract(text, evidenceRef, '题目依据') }
  })
  const phrases = manifest.phrases.map(({ termRef, exampleRef, ...phrase }) => {
    const block = sourceBlock(manifest, phrase.blockId)
    contained(block.textRef, termRef)
    contained(block.textRef, exampleRef)
    return { ...phrase, term: extract(text, termRef, '收藏句块'), example: extract(text, exampleRef, '句块语境') }
  })
  const steps = manifest.steps.map(({ questionIds, ...step }) => {
    if (!questionIds) return step
    return { ...step, questions: questionIds.map((id) => {
      const question = questions.find((item) => item.id === id)
      if (!question || !step.blockIds.includes(question.blockId)) throw new PrivateMaterialError('REFERENCE_INVALID', '题目与课堂步骤的原文来源不一致。')
      return question
    }) }
  })
  return { id: manifest.id, version: manifest.version, title: manifest.title, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes,
    outcome: manifest.outcome, source: { ...manifest.source }, audio: { ...manifest.audio }, blocks: [{ ...manifest.introBlock }, ...blocks], steps, phrases, output: { ...manifest.output } }
}

// Options are server-owned configuration, never query/body values from an HTTP client.
// A trusted manifest override permits synthetic fixture tests without copying private source text.
export async function getPrivateMaterialCatalog(options = {}) {
  const manifests = options.manifests ?? PRIVATE_EDITO_LESSONS
  const lessons = await Promise.all(manifests.map(async (manifest) => {
    const summary = { id: manifest.id, title: manifest.title, resourceId: manifest.source.resourceId, level: manifest.level,
      weekIds: [...manifest.weekIds], minutes: manifest.minutes, pages: [manifest.identity.sourcePage, manifest.identity.transcriptPage] }
    try {
      await resolveLesson(manifest, options)
      return { ...summary, available: true }
    } catch (error) {
      return { ...summary, available: false, issue: error instanceof PrivateMaterialError ? error.message : '本机教材核对失败，请检查资料后重试。' }
    }
  }))
  return { lessons }
}

function privateManifest(id, options) {
  const manifest = (options.manifests ?? PRIVATE_EDITO_LESSONS).find((item) => item.id === id)
  if (!manifest) throw new PrivateMaterialError('UNKNOWN_LESSON', '没有这份私人教材课堂。', 404)
  return manifest
}

export async function getPrivateMaterialLesson(id, options = {}) {
  const manifest = privateManifest(id, options)
  return resolveLesson(manifest, options)
}

// Check again at the actual media request, not just when opening the lesson.
// The caller supplies only a lesson ID; collection, track and document kind are
// server-owned. This closes stale-lesson replacements, not every filesystem race
// between verification and the existing stream opening its file.
export async function streamPrivateMaterialAudio(request, response, id, options = {}) {
  const manifest = privateManifest(id, options)
  await getPrivateMaterialLesson(id, options)
  streamEditoAudio(request, response, 'student', manifest.identity.trackNumber, options)
}

export async function streamPrivateMaterialDocument(request, response, id, options = {}) {
  await getPrivateMaterialLesson(id, options)
  streamEditoDocument(request, response, 'student', options)
}
