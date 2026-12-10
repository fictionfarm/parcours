import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { contentDirectory } from '../contentStore.mjs'
import { contentItemRoot, listContentItems } from '../contentLibrary.mjs'
import { noSymlinks, safePath } from '../textbooks/paths.mjs'
import { parseRange } from '../textbooks/index.mjs'

const IDS = new Set(['gp-intermediaire', 'vp-a2b1', 'vp-b2c1', 'abc-delf-b2', 'entrainez-delf-b2'])
function json(request, response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 405 ? { Allow: 'GET, HEAD' } : {}) })
  response.end(request.method === 'HEAD' ? undefined : body)
}
async function readManifest(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try { return JSON.parse(await file.readFile('utf8')) } finally { await file.close() }
}
async function stream(request, response, path, png) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) { json(request, response, 404, { error: '练习书文件不存在' }); return }
    const range = parseRange(request.headers?.range, stat.size)
    const headers = { 'Content-Type': png ? 'image/png' : 'application/json; charset=utf-8', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    if (range === null) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': '0' }); response.end(); return }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`
    headers['Content-Length'] = String(range ? range.end - range.start + 1 : stat.size)
    response.writeHead(range ? 206 : 200, headers)
    if (request.method === 'HEAD' || !stat.size) { response.end(); return }
    await pipeline(file.createReadStream({ ...(range ?? {}), autoClose: false }), response)
  } finally { await file.close() }
}

/** Read-only imported source pages; exercise-bank routes are mounted first. */
export function createBookRoutes({ directory = contentDirectory() } = {}) {
  return async (request, url, response) => {
    const raw = (request.url ?? url.pathname).split('?')[0]
    if (!/^\/api\/books(?:\/|$)/u.test(raw) && !/^\/api\/books(?:\/|$)/u.test(url.pathname)) return false
    try {
      const path = decodeURIComponent(raw)
      if (/[\\%]/u.test(path) || [...path].some((c) => c.charCodeAt(0) < 32) || path.split('/').some((p) => p === '.' || p === '..') || path.includes('//')) { json(request, response, 400, { error: '无效的练习书路径' }); return true }
      if (!['GET', 'HEAD'].includes(request.method)) { json(request, response, 405, { error: '练习书接口只读' }); return true }
      const parts = path.slice('/api/books'.length).split('/').filter(Boolean)
      if (!parts.length) {
        // Bundled content library first, then the local archive; the library wins for the same book.
        const books = []
        for (const entry of listContentItems(directory, 'books')) {
          if (!IDS.has(entry.name)) continue
          await noSymlinks(entry.root)
          let manifest
          try { manifest = await readManifest(await safePath(entry.root, `${entry.name}/manifest.json`)) }
          catch (e) { if (e.code === 'ENOENT') continue; throw e }
          if (manifest.id !== entry.name) throw new Error('清单编号不符')
          books.push({ id: manifest.id, title: manifest.title, edition: manifest.edition, pageCount: manifest.pageCount, statistics: manifest.statistics,
            importMode: manifest.importMode, accuracy: manifest.accuracy, gradingEligible: false, review: manifest.review, sourceRef: manifest.sourceRef })
        }
        json(request, response, 200, books); return true
      }
      const [id, route, ...rest] = parts
      if (!IDS.has(id)) { json(request, response, 400, { error: '无效的练习书编号' }); return true }
      let child, png = false
      if (['manifest', 'exercises', 'answers'].includes(route) && !rest.length) child = `${route}.json`
      else if (route === 'pages' && rest.length === 1 && /^[1-9]\d{0,4}$/u.test(rest[0])) {
        const document = url.searchParams.get('document') ?? 'questions'
        if (!['questions', 'answers'].includes(document)) { json(request, response, 400, { error: '无效的页面文档' }); return true }
        child = `${document === 'answers' ? 'answer-pages' : 'pages'}/${rest[0]}.png`; png = true
      }
      if (!child) { json(request, response, 404, { error: '练习书路径不存在' }); return true }
      const book = await safePath(contentItemRoot(directory, 'books', id), id)
      await stream(request, response, await safePath(book, child), png)
    } catch (error) {
      if (response.headersSent) { response.destroy(error); return true }
      const status = error.code === 'ENOENT' ? 404 : error instanceof URIError || /路径|符号链接/u.test(error.message) ? 400 : 500
      json(request, response, status, { error: status === 404 ? '练习书文件不存在' : status === 400 ? '无效的练习书路径' : '练习书读取失败' })
    }
    return true
  }
}
