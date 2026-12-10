import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { appendFileSafe, ensureDirectory } from './safeFiles.mjs'
import { join } from 'node:path'
import { learnDirectory } from './learn.mjs'
import { contentDirectory } from './contentStore.mjs'
import { contentItemRoot } from './contentLibrary.mjs'
import { safePath } from './textbooks/paths.mjs'
import { sourceRef } from '../src/learn/sourceRef.mjs'

const queues = new Map()
const TEN_MINUTES = 600_000
class ProgressError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode }
}
function checkedEvent(input) {
  if (!input || input.type !== 'page-view' || typeof input.sessionId !== 'string' || !input.sessionId.trim() || input.sessionId.length > 200 || typeof input.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T/u.test(input.at) || !Number.isFinite(Date.parse(input.at))) throw new ProgressError('阅读记录无效。')
  let ref
  try { ref = sourceRef(input.sourceRef) } catch { throw new ProgressError('阅读出处无效。') }
  if (ref.kind !== 'textbook' || !/^latelier-(?:a1|a2|b1|b2)(?:-cahier)?$/u.test(ref.id) || ref.page === undefined) throw new ProgressError('教材页码无效。')
  delete ref.paragraph
  return { at: new Date(input.at).toISOString(), sessionId: input.sessionId.trim(), type: 'page-view', sourceRef: ref }
}
async function readEvents(path) {
  let raw
  try { raw = await readFile(path, 'utf8') } catch (error) { if (error.code === 'ENOENT') return { raw: '', events: [] }; throw error }
  const events = raw.split('\n').filter(Boolean).flatMap((line) => {
    try { return [checkedEvent(JSON.parse(line))] } catch { return [] }
  })
  return { raw, events }
}

/** Unique pages and last visits are always derived from append-only records. */
export function textbookProgress(events) {
  const books = {}
  for (const event of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    const { id, page, unit } = event.sourceRef
    const book = books[id] ??= { lastPage: page, at: event.at, pages: [], units: {} }
    book.lastPage = page; book.at = event.at
    if (!book.pages.includes(page)) book.pages.push(page)
    if (unit !== undefined) {
      const seen = book.units[unit] ??= { pages: [], viewed: 0, lastPage: page }
      if (!seen.pages.includes(page)) seen.pages.push(page)
      seen.viewed = seen.pages.length; seen.lastPage = page
    }
  }
  return books
}
export function createTextbookProgressStore({ directory = learnDirectory(), content = contentDirectory() } = {}) {
  const path = join(directory, 'textbook.jsonl')
  return {
    async progress() { return textbookProgress((await readEvents(path)).events) },
    add(input) {
      const action = async () => {
        const event = checkedEvent(input), ref = event.sourceRef
        let manifest
        try { manifest = JSON.parse(await readFile(await safePath(contentItemRoot(content, 'textbooks', ref.id), `${ref.id}/manifest.json`), 'utf8')) }
        catch (error) { if (error.code === 'ENOENT') throw new ProgressError('这本教材尚未导入。', 404); throw error }
        if (!manifest.pages.some((p) => p.page === ref.page)) throw new ProgressError('教材中没有这一页。')
        const unit = manifest.units.find((u) => ref.page >= u.startPage && ref.page <= u.endPage)?.unit
        // The server owns page-to-unit attribution, not the caller.
        event.sourceRef = sourceRef({ kind: 'textbook', id: ref.id, label: manifest.sourceRef?.label ?? manifest.title, page: ref.page, ...(unit === undefined ? {} : { unit: String(unit) }) })
        const { raw, events } = await readEvents(path)
        const duplicate = events.some((e) => e.sourceRef.id === ref.id && e.sourceRef.page === ref.page && Math.abs(Date.parse(event.at) - Date.parse(e.at)) < TEN_MINUTES)
        if (duplicate) return { saved: false }
        await ensureDirectory(directory)
        await appendFileSafe(path, `${raw && !raw.endsWith('\n') ? '\n' : ''}${JSON.stringify(event)}\n`)
        return { saved: true }
      }
      const next = (queues.get(path) ?? Promise.resolve()).then(action)
      const settled = next.catch(() => {})
      queues.set(path, settled)
      void settled.then(() => { if (queues.get(path) === settled) queues.delete(path) })
      return next
    },
  }
}
export function createTextbookProgressRoutes(store = createTextbookProgressStore()) {
  return async (request, url) => {
    if (!['/api/learn/textbook/events', '/api/learn/textbook/progress'].includes(url.pathname)) return undefined
    try {
      if (request.method === 'GET' && url.pathname.endsWith('/progress')) return { status: 200, payload: await store.progress() }
      if (request.method !== 'POST' || !url.pathname.endsWith('/events')) return { status: 405, payload: { error: '不支持此操作。' } }
      const chunks = []; let length = 0
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk); length += bytes.length
        if (length > 8_000) throw new ProgressError('请求内容过大。', 413)
        chunks.push(bytes)
      }
      let input
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ProgressError('请求不是有效 JSON。') }
      return { status: 201, payload: await store.add(input) }
    } catch (error) {
      if (error instanceof ProgressError) return { status: error.statusCode, payload: { error: error.message } }
      throw error
    }
  }
}
