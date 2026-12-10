import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat, realpath } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { withReadDeadline } from './readDeadline.mjs'
import { layoutCahiersPage } from './cahiers-layout.mjs'

const documentCache = new Map()
const pageCache = new Map()
const renderedPageCache = new Map()
const PDF_READ_TIMEOUT_MS = 10_000

function discardDocument(path, entry) {
  if (documentCache.get(path) === entry) {
    documentCache.delete(path)
    const prefix = `${path}\0${entry.mtime}\0`
    for (const cache of [pageCache, renderedPageCache]) {
      for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
    }
  }
  if (!entry.destroyed) {
    entry.destroyed = true
    // Destruction may itself await a stalled PDF worker; never block the error response on it.
    try { Promise.resolve(entry.loadingTask.destroy()).catch(() => {}) } catch { /* Already destroyed. */ }
  }
}

async function cachedDocument(path) {
  let mtime
  try {
    mtime = (await withReadDeadline(stat(path), PDF_READ_TIMEOUT_MS, '原刊文件状态读取超时，请确认文件已下载后重试。')).mtimeMs
  } catch (error) {
    const entry = documentCache.get(path)
    if (entry) discardDocument(path, entry)
    throw error
  }
  const cached = documentCache.get(path)
  if (cached?.mtime === mtime) return cached
  if (cached) discardDocument(path, cached)
  const loadingTask = getDocument({ url: pathToFileURL(path).href, disableWorker: true })
  const entry = { mtime, loadingTask, destroyed: false, promise: undefined }
  entry.promise = withReadDeadline(loadingTask.promise, PDF_READ_TIMEOUT_MS, '原刊 PDF 打开超时，请确认文件已下载后重试。')
    .catch((error) => { discardDocument(path, entry); throw error })
  documentCache.set(path, entry)
  return entry
}

async function cachedPage(path, pageNumber) {
  const document = await cachedDocument(path)
  const key = `${path}\0${document.mtime}\0${pageNumber}`
  if (!pageCache.has(key)) {
    const pending = (async () => {
      const pdf = await document.promise
      return withReadDeadline((async () => {
        const page = await pdf.getPage(pageNumber)
        try {
          const content = await page.getTextContent({ disableNormalization: false, includeMarkedContent: false })
          const [left, bottom, right, top] = page.view
          return { items: content.items.filter((item) => 'str' in item), width: right - left, height: top - bottom }
        } finally { page.cleanup() }
      })(), PDF_READ_TIMEOUT_MS, '原刊页面文字读取超时，请重试。')
    })().catch((error) => {
      if (pageCache.get(key) === pending) pageCache.delete(key)
      discardDocument(path, document)
      throw error
    })
    pageCache.set(key, pending)
  }
  return pageCache.get(key)
}

export async function renderCahiersPage(path, pageNumber, targetWidth = 1000) {
  const document = await cachedDocument(path)
  const key = `${path}\0${document.mtime}\0${pageNumber}\0${targetWidth}`
  if (renderedPageCache.has(key)) return renderedPageCache.get(key)
  const pending = (async () => {
    const pdf = await document.promise
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) throw new Error('原刊页码无效。')
    return withReadDeadline((async () => {
      const page = await pdf.getPage(pageNumber)
      try {
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: targetWidth / base.width })
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
        await page.render({ canvas, viewport }).promise
        return canvas.toBuffer('image/png')
      } finally { page.cleanup() }
    })(), PDF_READ_TIMEOUT_MS, '原刊页面绘制超时，请重试。')
  })().catch((error) => {
    if (renderedPageCache.get(key) === pending) renderedPageCache.delete(key)
    discardDocument(path, document)
    throw error
  })
  renderedPageCache.set(key, pending)
  if (renderedPageCache.size > 16) renderedPageCache.delete(renderedPageCache.keys().next().value)
  return pending
}

export async function extractCahiersArticleLayout(path, article) {
  if (!Array.isArray(article?.pages) || !article.pages.length) throw new Error('电影手册文章缺少页码。')
  const spreads = await Promise.all(article.pages.map(async (pageNumber) => layoutCahiersPage({
    ...await cachedPage(path, pageNumber),
    pageNumber,
    article,
  })))
  const metadata = spreads.find((spread) => spread.detectedTitle && spread.detectedAuthor)
  return {
    spreads: spreads.map(({ detectedTitle: _title, detectedAuthor: _author, ...spread }) => spread),
    detectedTitle: metadata?.detectedTitle,
    detectedAuthor: metadata?.detectedAuthor,
  }
}

const fileHashes = new Map()
const fileSignature = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
const fileError = (code, message) => Object.assign(new Error(message), { code })

async function pdfIdentity(path) {
  try {
    const canonical = await realpath(path)
    const info = await stat(canonical, { bigint: true })
    if (!info.isFile()) throw new Error('Not a file')
    return { canonical, signature: fileSignature(info) }
  } catch { throw fileError('SOURCE_MISSING', '本机无法读取这期电影手册 PDF，请恢复对应私人文件后重试。') }
}

export async function readCahiersPdfIdentity(path) {
  const current = await pdfIdentity(path)
  let cached = fileHashes.get(current.canonical)
  if (cached?.signature !== current.signature) {
    const promise = (async () => {
      const digest = createHash('sha256')
      try { for await (const chunk of createReadStream(current.canonical)) digest.update(chunk) }
      catch { throw fileError('SOURCE_UNREADABLE', '电影手册 PDF 读取失败，请检查本机文件后重试。') }
      const after = await pdfIdentity(path)
      if (after.canonical !== current.canonical || after.signature !== current.signature) throw fileError('SOURCE_CHANGED', '原刊在核对期间发生变化，请重试。')
      return digest.digest('hex')
    })()
    cached = { signature: current.signature, promise }
    fileHashes.set(current.canonical, cached)
    if (fileHashes.size > 16) fileHashes.delete(fileHashes.keys().next().value)
  }
  try { return { ...current, sha256: await cached.promise } }
  catch (error) {
    if (fileHashes.get(current.canonical) === cached) fileHashes.delete(current.canonical)
    throw error
  }
}
