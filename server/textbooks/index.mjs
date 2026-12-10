import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { contentDirectory } from '../contentStore.mjs'
import { contentItemRoot, listContentItems } from '../contentLibrary.mjs'
import { noSymlinks, safePath } from './paths.mjs'

const ID = /^latelier-(?:a1|a2|b1|b2)(?:-cahier)?$/u
const PAGE = /^(?:\d{1,5}|front-\d{1,5}|order-\d{1,5})$/u
const mime = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'video/webm', '.vtt': 'text/vtt; charset=utf-8' }
function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  response.end(JSON.stringify(payload))
}

export function parseRange(value, size) {
  if (value === undefined) return undefined
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value)
  if (!match || (!match[1] && !match[2]) || size <= 0) return null
  let start, end
  if (!match[1]) { const suffix = Number(match[2]); if (!Number.isSafeInteger(suffix) || suffix <= 0) return null; start = Math.max(0, size - suffix); end = size - 1 }
  else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1 }
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start < size && end >= start ? { start, end } : null
}

async function streamFile(request, response, path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) { json(response, 404, { error: '教材文件不存在' }); return }
    const range = parseRange(request.headers?.range, stat.size)
    const headers = { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    if (['.html', '.svg'].includes(extname(path))) headers['Content-Security-Policy'] = "default-src 'none'; script-src 'none'; connect-src 'none'; frame-ancestors 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'; sandbox allow-same-origin"
    if (range === null) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': '0' }); response.end(); return }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`
    headers['Content-Length'] = String(range ? range.end - range.start + 1 : stat.size)
    response.writeHead(range ? 206 : 200, headers)
    if (request.method === 'HEAD' || stat.size === 0) { response.end(); return }
    await pipeline(file.createReadStream({ ...(range ?? {}), autoClose: false }), response)
  } finally { await file.close() }
}

export function createTextbookRoutes({ directory = contentDirectory() } = {}) {
  return async (request, url, response) => {
    const raw = (request.url ?? url.pathname).split('?')[0]
    if (!raw.startsWith('/api/textbooks') && !url.pathname.startsWith('/api/textbooks')) return false
    try {
      const decoded = decodeURIComponent(raw)
      if (!/^\/api\/textbooks(?:\/|$)/u.test(decoded)) return false
      if (decoded.includes('\\') || /[\u0000-\u001f%]/u.test(decoded) || decoded.split('/').some((p) => p === '.' || p === '..')) { json(response, 400, { error: '无效的教材路径' }); return true }
      if (!['GET', 'HEAD'].includes(request.method)) { json(response, 405, { error: '教材接口只读' }); return true }
      const parts = decoded.slice('/api/textbooks'.length).split('/').filter(Boolean)
      if (!parts.length) {
        // Bundled content library first, then the local archive; the library wins for the same book.
        const books = []
        for (const entry of listContentItems(directory, 'textbooks')) {
          if (!ID.test(entry.name)) continue
          await noSymlinks(entry.root)
          const path = await safePath(entry.root, `${entry.name}/manifest.json`), file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
          let manifest
          try { manifest = JSON.parse(await file.readFile('utf8')) } finally { await file.close() }
          books.push({ id: manifest.id, title: manifest.title, edition: manifest.edition, pageCount: manifest.pageCount, statistics: manifest.statistics, importMode: manifest.importMode, review: manifest.review, sourceRef: manifest.sourceRef })
        }
        json(response, 200, books); return true
      }
      const [id, route, ...rest] = parts
      if (!ID.test(id)) { json(response, 400, { error: '无效的教材编号' }); return true }
      const book = await safePath(contentItemRoot(directory, 'textbooks', id), id)
      let child
      if (route === 'manifest' && !rest.length) child = 'manifest.json'
      else if (route === 'transcripts' && !rest.length) child = 'transcripts.json'
      else if (['pages', 'text'].includes(route) && rest.length === 1 && PAGE.test(rest[0])) {
        if (route === 'text') child = `text/${rest[0]}.json`
        else {
          // File names are generated by the importer; caller never selects an extension.
          try { child = `pages/${rest[0]}.html`; await safePath(book, child) }
          catch (error) { if (error.code !== 'ENOENT') throw error; child = `pages/${rest[0]}.png` }
        }
      } else if (route === 'media' && rest.length === 1 && /^[a-zA-Z0-9._-]+$/u.test(rest[0]) && ['.mp3', '.mp4', '.m4a', '.wav', '.webm', '.vtt'].includes(extname(rest[0]))) child = `media/${rest[0]}`
      else if (route === 'assets' && rest.length && mime[extname(rest.at(-1))] && !['.html', '.json'].includes(extname(rest.at(-1)))) child = `assets/${rest.join('/')}`
      if (!child) { json(response, 404, { error: '教材路径不存在' }); return true }
      await streamFile(request, response, await safePath(book, child))
    } catch (error) {
      if (response.headersSent) { response.destroy(error); return true }
      const status = error.code === 'ENOENT' ? 404 : error instanceof URIError || /路径|符号链接/u.test(error.message) ? 400 : 500
      json(response, status, { error: status === 404 ? '教材文件不存在' : status === 400 ? '无效的教材路径' : '教材读取失败' })
    }
    return true
  }
}
