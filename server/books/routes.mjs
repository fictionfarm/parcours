import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { contentDirectory } from '../contentStore.mjs'
import { contentSectionRoot } from '../contentLibrary.mjs'
import { safePath } from '../textbooks/paths.mjs'
import { BOOK_IDS, BOOK_ITEM_ID, BOOK_UNIT, validateToc, validateBank, chapterForPage } from './schema.mjs'
import { readTopicMap } from '../topicMaps.mjs'
import { bookUnitItems } from '../../src/learn/bookChapters.mjs'

const PREFIX = '/api/books/exercises'
const hash = (raw) => createHash('sha256').update(raw).digest('hex')
async function read(root, path) {
  const file = await open(await safePath(root, path), constants.O_RDONLY | constants.O_NOFOLLOW)
  try { return await file.readFile('utf8') } finally { await file.close() }
}
function json(request, response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 405 ? { Allow: 'GET, HEAD' } : {}) })
  response.end(request.method === 'HEAD' ? undefined : body)
}

/** Only banks tied to an identical reviewed TOC and exact bank bytes qualify. */
export async function readBookBanks(directory) {
  // The exercise-bank manifest and its banks come from one layer: the bundled library when it has them.
  const root = contentSectionRoot(directory, 'books', 'manifest.json')
  let manifest
  try { manifest = JSON.parse(await read(root, 'manifest.json')) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.books) || manifest.books.some((b) => !BOOK_IDS.includes(b.id))
    || new Set(manifest.books.map((b) => b.id)).size !== manifest.books.length) throw new Error('练习书清单无效')
  const output = []
  for (const entry of manifest.books) {
    let raw, tocRaw
    try { [raw, tocRaw] = await Promise.all([read(root, `${entry.id}/bank.json`), read(root, `${entry.id}/toc.json`)]) }
    catch (error) { if (error.code === 'ENOENT') continue; throw error }
    if (hash(raw) !== entry.bankSha256 || hash(tocRaw) !== entry.tocSha256) continue
    const toc = validateToc(JSON.parse(tocRaw), entry.id), items = validateBank(JSON.parse(raw), entry.id, toc)
    const topics = await readTopicMap(join(root, entry.id), { source: 'books', bookId: entry.id,
      familyIds: toc.chapters.filter((c) => c.units.length).map((c) => `${entry.id}:${c.number}`),
      hashes: { bankSha256: hash(raw), tocSha256: hash(tocRaw) } })
    output.push({ toc, tocSha256: hash(tocRaw), items: items.map((item) => {
      const { grammarTopic: _ignored, ...question } = item
      const topic = topics.get(`${entry.id}:${chapterForPage(toc, item.page).number}`)
      return { ...question, ...(topic ? { grammarTopic: topic } : {}) }
    }) })
  }
  return output
}
export async function readBookUnit(directory, unit) {
  if (!BOOK_UNIT.test(unit)) throw new TypeError('无效的练习书单元编号')
  // Placement (content/mainline/book-chapters.json) keeps a chapter out of units before its grammar is taught,
  // gives each item that unit's level, and holds back rows with suspected OCR damage.
  return (await readBookBanks(directory)).flatMap(({ toc, tocSha256, items }) => bookUnitItems(toc.book, items, (q) => chapterForPage(toc, q.page), unit, { tocSha256 }))
}
export function createBookExerciseRoutes({ directory = contentDirectory() } = {}) {
  return async (request, url, response) => {
    const raw = (request.url ?? url.pathname).split('?')[0]
    if (!/^\/api\/books\/exercises(?:\/|$)/u.test(raw) && !/^\/api\/books\/exercises(?:\/|$)/u.test(url.pathname)) return false
    try {
      const path = decodeURIComponent(raw)
      if (/[\\%]/u.test(path) || [...path].some((c) => c.charCodeAt(0) < 32) || path.includes('//') || path.split('/').some((p) => p === '.' || p === '..')) {
        json(request, response, 400, { error: '无效的练习书路径' }); return true
      }
      if (!['GET', 'HEAD'].includes(request.method)) { json(request, response, 405, { error: '练习书接口只读' }); return true }
      const id = path === PREFIX ? null : path.slice(PREFIX.length + 1), unit = url.searchParams.get('unit')
      if (id !== null && !BOOK_ITEM_ID.test(id) || id === null && (!unit || !BOOK_UNIT.test(unit) || url.searchParams.getAll('unit').length !== 1)) {
        json(request, response, 400, { error: '请指定有效的练习书题号或单元编号' }); return true
      }
      if (id === null) json(request, response, 200, await readBookUnit(directory, unit))
      else {
        const item = (await readBookBanks(directory)).flatMap((b) => b.items).find((q) => q.id === id)
        json(request, response, item ? 200 : 404, item ?? { error: '练习书题目不存在' })
      }
    } catch (error) {
      if (response.headersSent) { response.destroy(error); return true }
      const status = error instanceof URIError || /路径|符号链接/u.test(error.message) ? 400 : 500
      json(request, response, status, { error: status === 400 ? '无效的练习书路径' : '练习书读取失败' })
    }
    return true
  }
}
