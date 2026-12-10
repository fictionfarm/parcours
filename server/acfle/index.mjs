import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { contentDirectory } from '../contentStore.mjs'
import { contentSectionRoot } from '../contentLibrary.mjs'
import { safePath } from '../textbooks/paths.mjs'
import { prepareAcfle } from './grade.mjs'
import { verifiedAcfle } from './verification.mjs'
import { readTopicMap } from '../topicMaps.mjs'

export { gradeAcfle, prepareAcfle } from './grade.mjs'

const PREFIX = '/api/acfle/exercises'
const ID = /^acfle:[a-z0-9][a-z0-9_-]*:[1-9]\d*$/u
const UNIT = /^[a-z0-9][a-z0-9_-]*:(?:0|[1-9]\d*)$/u

function json(request, response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 405 ? { Allow: 'GET, HEAD' } : {}) })
  response.end(request.method === 'HEAD' ? undefined : body)
}

async function read(root, name) {
  const file = await open(await safePath(root, name), constants.O_RDONLY | constants.O_NOFOLLOW)
  try { return await file.readFile('utf8') } finally { await file.close() }
}

/** Only explicitly reviewed exercise IDs qualify; candidates are never read. */
function reviewedIds(map, unit, raw) {
  if (map.schemaVersion !== 1 || map.status !== 'approved' || map.reviewedBy !== 'Claude' ||
      typeof map.reviewedAt !== 'string' || !Number.isFinite(Date.parse(map.reviewedAt)) ||
      map.exercisesSha256 !== createHash('sha256').update(raw).digest('hex')) return []
  const ids = map.units?.[unit]
  if (ids === undefined) return []
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !ID.test(id))) throw new Error('单元审核映射无效')
  return [...new Set(ids)]
}

/** Shared read-only source for HTTP and server-side mainline planning. */
export async function readAcfleUnit(directory, unit, random = Math.random) {
  if (!UNIT.test(unit)) throw new TypeError('无效的 ac-fle 单元编号')
  // The bundled content library's ac-fle bank wins over the local archive's copy.
  const root = contentSectionRoot(directory, 'acfle', 'exercises.json')
  let map, raw
  try {
    map = JSON.parse(await read(root, 'unit-map.json'))
    raw = await read(root, 'exercises.json')
  } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  const items = JSON.parse(raw)
  if (!Array.isArray(items) || items.some((item) => !ID.test(item?.id))) throw new Error('题库结构无效')
  const ids = reviewedIds(map, unit, raw), lookup = new Map(items.map((item) => [item.id, item]))
  if (ids.some((id) => !lookup.has(id))) throw new Error('审核映射含不存在的题目')
  const allIds = new Set(Object.values(map.units ?? {}).flat())
  const familyIds = [...new Set(items.filter((item) => allIds.has(item.id) && verifiedAcfle(item)).map((item) => `acfle:${item.sourceRef.id}`))]
  const topics = await readTopicMap(root, { source: 'acfle', familyIds, hashes: { exercisesSha256: createHash('sha256').update(raw).digest('hex') } })
  return ids.map((id) => lookup.get(id)).filter(verifiedAcfle).map((item) => {
    const { grammarTopic: _ignored, ...question } = item
    const topic = topics.get(`acfle:${item.sourceRef.id}`)
    return prepareAcfle({ ...question, ...(topic ? { grammarTopic: topic } : {}) }, random)
  })
}

export function createAcfleRoutes({ directory = contentDirectory(), random = Math.random } = {}) {
  return async (request, url, response) => {
    const rawPath = (request.url ?? url.pathname).split('?')[0]
    if (!/^\/api\/acfle(?:\/|$)/u.test(rawPath) && !/^\/api\/acfle(?:\/|$)/u.test(url.pathname)) return false
    try {
      const path = decodeURIComponent(rawPath)
      if (/[\\%]/u.test(path) || [...path].some((c) => c.charCodeAt(0) < 32) || path.includes('//') || path.split('/').some((p) => p === '.' || p === '..')) {
        json(request, response, 400, { error: '无效的 ac-fle 路径' }); return true
      }
      if (!['GET', 'HEAD'].includes(request.method)) { json(request, response, 405, { error: 'ac-fle 接口只读' }); return true }
      if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) { json(request, response, 404, { error: 'ac-fle 路径不存在' }); return true }
      const id = path === PREFIX ? null : path.slice(PREFIX.length + 1)
      if (id !== null && !ID.test(id)) { json(request, response, 400, { error: '无效的 ac-fle 题目编号' }); return true }
      const unit = url.searchParams.get('unit')
      if (id === null && (!unit || !UNIT.test(unit) || url.searchParams.getAll('unit').length !== 1)) { json(request, response, 400, { error: '请指定有效的单元编号 book:unit' }); return true }
      if (id === null) {
        json(request, response, 200, await readAcfleUnit(directory, unit, random)); return true
      }
      let raw
      try { raw = await read(contentSectionRoot(directory, 'acfle', 'exercises.json'), 'exercises.json') }
      catch (error) { if (error.code !== 'ENOENT' || id !== null) throw error; json(request, response, 200, []); return true }
      const items = JSON.parse(raw)
      if (!Array.isArray(items) || items.some((item) => !ID.test(item?.id))) throw new Error('题库结构无效')
      if (id !== null) {
        // Imported IDs merged by dedup remain resolvable through source aliases.
        const item = items.find((item) => item.id === id || item.sources?.some((source) => source.id === id))
        json(request, response, item ? 200 : 404, item ? prepareAcfle(item, random) : { error: 'ac-fle 题目不存在' })
      }
    } catch (error) {
      if (response.headersSent) { response.destroy(error); return true }
      const status = error.code === 'ENOENT' ? 404 : error instanceof URIError || /路径|符号链接/u.test(error.message) ? 400 : 500
      json(request, response, status, { error: status === 404 ? 'ac-fle 题目不存在' : status === 400 ? '无效的 ac-fle 路径' : 'ac-fle 读取失败' })
    }
    return true
  }
}
