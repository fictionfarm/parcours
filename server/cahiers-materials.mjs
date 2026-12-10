import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { cahiersArticlePaths, cahiersArticleSource, cahiersRoots, indexedIssuePath } from './private-library.mjs'
import { extractCahiersArticleLayout, readCahiersPdfIdentity } from './cahiers-layout.mjs'
import { streamFile } from './edito.mjs'
import { PrivateMaterialError } from './edito-materials.mjs'
import { PRIVATE_CAHIERS_LESSONS } from './cahiers-materials-manifest.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const identity = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
const resolvedLessons = new Map()
const fail = (code, message) => new PrivateMaterialError(code, message)

async function fileIdentity(path, label) {
  try {
    const canonical = await realpath(path)
    const info = await stat(canonical, { bigint: true })
    if (!info.isFile()) throw new Error('Not a file')
    return { canonical, signature: identity(info) }
  } catch {
    throw fail('SOURCE_MISSING', `本机无法读取${label}，请恢复对应私人文件后重试。`)
  }
}
async function verifyPdf(path, expected) {
  let current
  try { current = await readCahiersPdfIdentity(path) }
  catch (error) { throw fail(error.code || 'EXTRACTION_UNAVAILABLE', error.message || '原刊 PDF 暂时无法读取，请重试。') }
  if (current.sha256 !== expected) throw fail('SOURCE_MISMATCH', '原刊 PDF 与这份课堂核对过的版本不一致，请恢复对应原刊后重试。')
  return current
}

async function sourceLocation(manifest, options) {
  // The bundled index (self-use build) first, then the local one; the first that has the issue is used.
  const candidates = options.indexPath ? [options.indexPath] : cahiersArticlePaths()
  for (const [index, indexPath] of candidates.entries()) {
    try { return await sourceLocationIn(indexPath, manifest, options) }
    catch (error) { if (index === candidates.length - 1 || !['SOURCE_MISSING', 'ARTICLE_MISSING'].includes(error.code)) throw error }
  }
  throw fail('ARTICLE_MISSING', '索引中缺少这期原刊的唯一指定文章，请恢复正确索引后重试。')
}

async function sourceLocationIn(indexPath, manifest, options) {
  const before = await fileIdentity(indexPath, '电影手册文章索引')
  let archive
  try { archive = JSON.parse(await readFile(before.canonical, 'utf8')) }
  catch { throw fail('INDEX_UNREADABLE', '电影手册文章索引无法读取，请恢复索引后重试。') }
  const after = await fileIdentity(indexPath, '电影手册文章索引')
  if (before.canonical !== after.canonical || before.signature !== after.signature) throw fail('SOURCE_CHANGED', '文章索引在核对期间发生变化，请重试。')
  const expected = manifest.identity
  const issues = archive?.schemaVersion === 2 && Array.isArray(archive.issues) ? archive.issues.filter((item) => item.id === expected.documentId) : []
  const issue = issues[0]
  const articles = Array.isArray(issue?.articles) ? issue.articles.filter((item) => item.id === expected.articleId) : []
  if (issues.length !== 1 || articles.length !== 1) throw fail('ARTICLE_MISSING', '索引中缺少这期原刊的唯一指定文章，请恢复正确索引后重试。')
  const article = articles[0]
  if (issue.fileName !== expected.fileName || String(issue.number) !== expected.issueNumber || article.title !== expected.articleTitle || article.author !== expected.author || article.pages?.length !== 1 || article.pages[0] !== expected.page) {
    throw fail('ARTICLE_MISMATCH', '文章的原刊、标题、署名或页码与课堂不一致，请核对资料版本。')
  }
  const path = indexedIssuePath(issue, options.root ?? cahiersRoots())
  if (!path) throw fail('SOURCE_MISMATCH', '原刊文件名与刊号不匹配，请恢复正确资料索引。')
  return { path, article, indexIdentity: `${before.canonical}:${before.signature}` }
}

function extract(text, ref) {
  if (!ref || !Number.isInteger(ref.startOffset) || !Number.isInteger(ref.endOffset) || ref.startOffset < 0 || ref.endOffset <= ref.startOffset || ref.endOffset > text.length) throw fail('REFERENCE_INVALID', '教学活动的原文区间无效，需重新核对教案。')
  const value = text.slice(ref.startOffset, ref.endOffset)
  if (hash(value) !== ref.sha256) throw fail('REFERENCE_MISMATCH', '教学活动的原文片段与已核对的来源不一致。')
  return value
}
function contained(block, ref, page) {
  if (!block || block.page !== page || ref?.page !== page || ref.startOffset < block.textRef.startOffset || ref.endOffset > block.textRef.endOffset) throw fail('REFERENCE_INVALID', '活动依据未落在对应原文段与页码中。')
}
function assemble(manifest, text) {
  const sourceBlock = (id) => manifest.blocks.find((block) => block.id === id)
  const blocks = manifest.blocks.map(({ textRef, ...block }) => {
    if (block.page !== manifest.identity.page || textRef.page !== block.page) throw fail('REFERENCE_INVALID', '原文段页码与已核对的文章不一致。')
    return { ...block, text: extract(text, textRef) }
  })
  const questions = manifest.questions.map(({ evidenceRef, ...question }) => {
    contained(sourceBlock(question.blockId), evidenceRef, manifest.identity.page)
    if (question.kind !== 'choice' || question.answers.length !== 1 || new Set(question.options).size !== question.options?.length || !question.options?.includes(question.answers[0])) throw fail('REFERENCE_INVALID', '理解题必须具有唯一的已列明选项答案。')
    return { ...question, evidence: extract(text, evidenceRef) }
  })
  const phrases = manifest.phrases.map(({ termRef, exampleRef, ...phrase }) => {
    const block = sourceBlock(phrase.blockId)
    contained(block, termRef, manifest.identity.page)
    contained(block, exampleRef, manifest.identity.page)
    return { ...phrase, term: extract(text, termRef), example: extract(text, exampleRef) }
  })
  const steps = manifest.steps.map(({ questionIds, ...step }) => {
    if (!step.blockIds.every((id) => sourceBlock(id))) throw fail('REFERENCE_INVALID', '步骤缺少对应的原文段。')
    return questionIds ? { ...step, questions: questionIds.map((id) => {
      const question = questions.find((item) => item.id === id)
      if (!question || !step.blockIds.includes(question.blockId)) throw fail('REFERENCE_INVALID', '题目与当前原文步骤不一致。')
      return question
    }) } : step
  })
  return { id: manifest.id, version: manifest.version, title: manifest.title, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes, outcome: manifest.outcome, source: { ...manifest.source }, blocks, steps, phrases, output: { ...manifest.output } }
}

async function resolve(manifest, options) {
  const expected = manifest.identity
  if (manifest.source.sha256 !== expected.pdfSha256) throw fail('REFERENCE_INVALID', '课堂文档身份与来源清单不一致。')
  const location = await sourceLocation(manifest, options)
  const pdf = await verifyPdf(location.path, expected.pdfSha256)
  const key = `${pdf.canonical}:${pdf.signature}:${location.indexIdentity}:${hash(JSON.stringify(manifest))}`
  let pending = resolvedLessons.get(key)
  if (!pending) {
    pending = (async () => {
      let response, direct
      try {
        response = await cahiersArticleSource(expected.articleId)
        // cahiersArticleSource can silently fall back to the index. Require a successful
        // extraction from this verified PDF as well; only the one bound page is read.
        direct = await extractCahiersArticleLayout(location.path, location.article)
      } catch { throw fail('EXTRACTION_UNAVAILABLE', '原刊正文目前无法从 PDF 核对，请确认原刊已下载到本机后重试；课堂不会使用降级索引正文。') }
      const article = response?.article
      if (response?.issue?.documentId !== expected.documentId || response?.issue?.id !== expected.documentId || String(response?.issue?.number) !== expected.issueNumber || article?.id !== expected.articleId || article.title !== expected.articleTitle || article.author !== expected.author) throw fail('ARTICLE_MISMATCH', '返回的文章身份或署名与这份课堂不一致。')
      const onePage = (spreads) => Array.isArray(spreads) && spreads.length === 1 && spreads[0].page === expected.page ? spreads[0].text : undefined
      const text = onePage(article.spreads)
      const directlyExtracted = onePage(direct.spreads)
      if (typeof text !== 'string' || text.length !== expected.canonicalTextCharacters || hash(text) !== expected.canonicalTextSha256 || text !== directlyExtracted) throw fail('TEXT_MISMATCH', '文章正文与已核对的原刊版本不一致，可能使用了旧索引或混入其他内容；请恢复来源后重试。')
      if (direct.detectedTitle && direct.detectedTitle !== expected.articleTitle || direct.detectedAuthor && direct.detectedAuthor !== expected.author) throw fail('ARTICLE_MISMATCH', '原页检测到的标题或署名与课堂不一致。')
      const after = await verifyPdf(location.path, expected.pdfSha256)
      if (after.canonical !== pdf.canonical || after.signature !== pdf.signature) throw fail('SOURCE_CHANGED', '原刊在正文核对期间发生变化，请重试。')
      return assemble(manifest, text)
    })()
    resolvedLessons.set(key, pending)
    if (resolvedLessons.size > 8) resolvedLessons.delete(resolvedLessons.keys().next().value)
  }
  try { return { lesson: structuredClone(await pending), path: location.path } }
  catch (error) { if (resolvedLessons.get(key) === pending) resolvedLessons.delete(key); throw error }
}
function privateManifest(id, options) {
  const manifest = (options.manifests ?? PRIVATE_CAHIERS_LESSONS).find((item) => item.id === id)
  if (!manifest) throw new PrivateMaterialError('UNKNOWN_LESSON', '没有这份电影手册课堂。', 404)
  return manifest
}

// All options are trusted server configuration; never forward request parameters.
export async function getCahiersMaterialCatalog(options = {}) {
  const lessons = await Promise.all((options.manifests ?? PRIVATE_CAHIERS_LESSONS).map(async (manifest) => {
    const summary = { id: manifest.id, title: manifest.title, resourceId: manifest.source.resourceId, level: manifest.level, weekIds: [...manifest.weekIds], minutes: manifest.minutes, pages: [manifest.identity.page] }
    try { await resolve(manifest, options); return { ...summary, available: true } }
    catch (error) { return { ...summary, available: false, issue: error instanceof PrivateMaterialError ? error.message : '本机原刊核对失败，请检查私人资料后重试。' } }
  }))
  return { lessons }
}
export async function getCahiersMaterialLesson(id, options = {}) {
  return (await resolve(privateManifest(id, options), options)).lesson
}
export async function streamCahiersMaterialDocument(request, response, id, options = {}) {
  const { path } = await resolve(privateManifest(id, options), options)
  // Reverification is performed for GET, HEAD and Range alike, before headers/body.
  streamFile(request, response, path, 'application/pdf')
}
