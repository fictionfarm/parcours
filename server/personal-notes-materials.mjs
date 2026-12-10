import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { basename, join, relative, isAbsolute } from 'node:path'
import { JSDOM } from 'jsdom'
import { personalLibraryRoots } from './private-library.mjs'
import { documentTextFromDocument } from './documentText.mjs'
import { streamFile } from './edito.mjs'
import { PrivateMaterialError } from './edito-materials.mjs'
import { PRIVATE_PERSONAL_NOTES_LESSONS } from './personal-notes-materials-manifest.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const fail = (code, message) => new PrivateMaterialError(code, message)
const signature = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')

async function location(manifest, options) {
  const fileName = manifest.identity.fileName
  if (typeof fileName !== 'string' || basename(fileName) !== fileName || fileName.includes('\\') || !fileName.endsWith('.html')) throw fail('REFERENCE_INVALID', '笔记文件身份无效，请重新核对教案。')
  // Bundled personal/笔记 (self-use build) first, then the local library/Personal.
  for (const candidate of options.root ? [options.root] : personalLibraryRoots()) {
    const found = await locationIn(candidate, fileName)
    if (found) return found
  }
  throw fail('SOURCE_MISSING', '本机无法读取这份 A2 私人笔记，请恢复对应 HTML 文件后重试。')
}
async function locationIn(candidate, fileName) {
  try {
    const root = await realpath(candidate)
    const matches = (await readdir(root)).filter((name) => name.normalize('NFC') === fileName.normalize('NFC'))
    if (matches.length !== 1) throw new Error('Missing or ambiguous source')
    const path = await realpath(join(root, matches[0]))
    const inside = relative(root, path)
    if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('Source outside library')
    const info = await stat(path, { bigint: true })
    if (!info.isFile()) throw new Error('Not a file')
    return { path, signature: signature(info) }
  } catch { return undefined }
}
function extract(text, ref) {
  if (!ref || !Number.isInteger(ref.startOffset) || !Number.isInteger(ref.endOffset) || ref.startOffset < 0 || ref.endOffset <= ref.startOffset || ref.endOffset > text.length) throw fail('REFERENCE_INVALID', '笔记活动的原文区间无效，需重新核对教案。')
  const value = text.slice(ref.startOffset, ref.endOffset)
  if (hash(value) !== ref.sha256) throw fail('REFERENCE_MISMATCH', '笔记活动的原文片段与已核对版本不一致。')
  return value
}
function contained(block, ref) {
  if (!block || !ref || !block.textRefs.some((item) => ref.startOffset >= item.startOffset && ref.endOffset <= item.endOffset)) throw fail('REFERENCE_INVALID', '活动依据未落在对应笔记原文段中。')
}
function uniqueIds(items) { return Array.isArray(items) && items.every((item) => typeof item.id === 'string' && item.id) && new Set(items.map((item) => item.id)).size === items.length }
function assemble(manifest, text) {
  if (![manifest.blocks, manifest.questions, manifest.phrases, manifest.steps].every(uniqueIds)) throw fail('REFERENCE_INVALID', '笔记活动标识缺失或重复。')
  const sourceBlock = (id) => manifest.blocks.find((block) => block.id === id)
  const blocks = manifest.blocks.map(({ textRefs, anchorRef, ...block }) => {
    if (block.page !== undefined || !block.sourceLabel?.trim() || !Array.isArray(textRefs) || !textRefs.length) throw fail('REFERENCE_INVALID', 'HTML 笔记需要日期小节与原文依据，不能使用 PDF 页码。')
    contained({ textRefs }, anchorRef)
    const anchor = extract(text, anchorRef)
    if (text.indexOf(anchor) !== anchorRef.startOffset || text.indexOf(anchor, anchorRef.startOffset + 1) !== -1) throw fail('ANCHOR_AMBIGUOUS', '笔记定位短句不是全文唯一匹配，需重新核对教案。')
    return { ...block, text: textRefs.map((ref) => extract(text, ref)).join('\n\n'), textAnchor: anchor }
  })
  const questions = manifest.questions.map(({ evidenceRef, ...question }) => {
    contained(sourceBlock(question.blockId), evidenceRef)
    if (!Array.isArray(question.answers) || !question.answers.length || question.answers.some((answer) => typeof answer !== 'string' || !answer.trim()) || !['choice', 'fill'].includes(question.kind)) throw fail('REFERENCE_INVALID', '笔记练习缺少有限、可核对的答案。')
    if (question.kind === 'choice' && (!Array.isArray(question.options) || question.options.length < 2 || new Set(question.options).size !== question.options.length || question.answers.length !== 1 || !question.options.includes(question.answers[0]))) throw fail('REFERENCE_INVALID', '选择题必须具有唯一的已列明答案。')
    return { ...question, evidence: extract(text, evidenceRef) }
  })
  const phrases = manifest.phrases.map(({ termRef, exampleRef, ...phrase }) => {
    const block = sourceBlock(phrase.blockId)
    contained(block, termRef); contained(block, exampleRef)
    return { ...phrase, term: extract(text, termRef), example: extract(text, exampleRef) }
  })
  const steps = manifest.steps.map(({ questionIds, ...step }) => {
    if (!Array.isArray(step.blockIds) || !step.blockIds.every((id) => sourceBlock(id))) throw fail('REFERENCE_INVALID', '笔记步骤缺少对应原文段。')
    return questionIds ? { ...step, questions: questionIds.map((id) => {
      const question = questions.find((item) => item.id === id)
      if (!question || !step.blockIds.includes(question.blockId)) throw fail('REFERENCE_INVALID', '题目与当前笔记步骤不一致。')
      return question
    }) } : step
  })
  return { id: manifest.id, version: manifest.version, title: manifest.title, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes, outcome: manifest.outcome, source: { ...manifest.source }, blocks, steps, phrases, output: { ...manifest.output } }
}
async function resolve(manifest, options) {
  const expected = manifest.identity
  if (manifest.source.documentFormat !== 'html' || manifest.source.sha256 !== expected.fileSha256) throw fail('REFERENCE_INVALID', '课堂文档格式或身份与笔记清单不一致。')
  const before = await location(manifest, options)
  let raw
  try { raw = await readFile(before.path) } catch { throw fail('SOURCE_UNREADABLE', 'A2 私人笔记读取失败，请检查本机文件后重试。') }
  if (raw.length !== expected.fileBytes || hash(raw) !== expected.fileSha256) throw fail('SOURCE_MISMATCH', 'A2 私人笔记与这份课堂核对过的版本不一致，请恢复对应笔记后重试。')
  let text
  // JSDOM is inert: no scripts, subresources or external requests are enabled.
  const dom = new JSDOM(raw.toString('utf8'))
  try { text = documentTextFromDocument(dom.window.document) } finally { dom.window.close() }
  if (text.length !== expected.canonicalTextCharacters || hash(text) !== expected.canonicalTextSha256) throw fail('TEXT_MISMATCH', '笔记正文与已核对的提取版本不一致，需重新核对教案。')
  const lesson = assemble(manifest, text)
  const after = await location(manifest, options)
  if (after.path !== before.path || after.signature !== before.signature) throw fail('SOURCE_CHANGED', '私人笔记在核对期间发生变化，请重试。')
  return { lesson: structuredClone(lesson), path: before.path }
}
function privateManifest(id, options) {
  const manifest = (options.manifests ?? PRIVATE_PERSONAL_NOTES_LESSONS).find((item) => item.id === id)
  if (!manifest) throw new PrivateMaterialError('UNKNOWN_LESSON', '没有这份私人笔记课堂。', 404)
  return manifest
}
// Options are trusted server configuration. Never forward request query/body paths.
export async function getPersonalNotesMaterialCatalog(options = {}) {
  const lessons = await Promise.all((options.manifests ?? PRIVATE_PERSONAL_NOTES_LESSONS).map(async (manifest) => {
    const summary = { id: manifest.id, title: manifest.title, resourceId: manifest.source.resourceId, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes, pages: [], sourceLabel: manifest.sourceLabel }
    try { await resolve(manifest, options); return { ...summary, available: true } }
    catch (error) { return { ...summary, available: false, issue: error instanceof PrivateMaterialError ? error.message : '本机笔记核对失败，请检查私人资料后重试。' } }
  }))
  return { lessons }
}
export async function getPersonalNotesMaterialLesson(id, options = {}) { return (await resolve(privateManifest(id, options), options)).lesson }
export async function streamPersonalNotesMaterialDocument(request, response, id, options = {}) {
  const { path } = await resolve(privateManifest(id, options), options)
  // GET, HEAD and Range all reverify the source before streaming any headers/body.
  streamFile(request, response, path, 'text/html; charset=utf-8')
}
