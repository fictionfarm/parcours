import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { WordError } from '../src/learn/words.mjs'

export function createFrhelper({ exists = async (path) => { try { await access(path); return true } catch { return false } }, execute = promisify(execFile) } = {}) {
  const status = async () => ({ available: await exists('/Applications/Frhelper.app') })
  return {
    status,
    async open(payload) {
      const word = payload?.word
      if (typeof word !== 'string' || !word.trim() || word.length > 100 || /[\u0000-\u001f\u007f]/u.test(word)) throw new WordError('查询词需为 1–100 个字符。')
      if (!(await status()).available) throw new WordError('这台 Mac 尚未安装法语助手。', 409)
      try { await execute('open', [`eudic-fr://dict/${encodeURIComponent(word.trim())}`]) }
      catch { throw new WordError('法语助手没有打开，请稍后重试。', 502) }
      return { opened: true }
    },
  }
}

// A bounded upload reader separate from ordinary small JSON requests.
export async function readLibraryBody(request, limit = 600_000) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > limit) throw new WordError('上传内容超过大小限制。', 413)
    chunks.push(bytes)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (request.headers['content-type']?.startsWith('text/csv')) return { csv: raw }
  try { return JSON.parse(raw || '{}') } catch { throw new WordError('请求不是有效 JSON。') }
}

export function createWordLibraryRoutes(store, { frhelper = createFrhelper(), tensesPath = new URL('../content/reference/tenses.json', import.meta.url), organize } = {}) {
  return async (request, url, response) => {
    const path = url.pathname
    if (path === '/api/learn/words') {
      if (request.method === 'GET') return { status: 200, payload: await store.words() }
      if (request.method === 'POST') return { status: 201, payload: await store.addWord(await readLibraryBody(request)) }
    }
    // 查两次进复习: each 翻译 of a word is recorded (lookups.jsonl), whether or not it is saved.
    if (path === '/api/learn/words/lookups' && request.method === 'POST') return { status: 201, payload: await store.addLookup(await readLibraryBody(request)) }
    if (path === '/api/learn/words/import-frhelper' && request.method === 'POST') {
      const payload = await readLibraryBody(request, 20_000_000)
      const controller = new AbortController()
      const close = () => { if (!response.writableEnded) controller.abort() }
      response?.on('close', close)
      if (response?.destroyed) controller.abort()
      const streaming = response && request.headers.accept?.includes('application/x-ndjson')
      const send = (event) => { if (!controller.signal.aborted) response.write(`${JSON.stringify(event)}\n`) }
      if (streaming) response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      try {
        const result = await store.importFrhelper(payload?.csv, { batches: payload?.batches, organize, signal: controller.signal,
          onProgress: streaming ? (progress) => send({ type: 'progress', progress }) : undefined })
        if (!streaming) return { status: 200, payload: result }
        send({ type: 'result', result })
      } catch (error) {
        if (!streaming) throw error
        if (!controller.signal.aborted) send({ type: 'error', error: error instanceof WordError ? error.message : '这一批没有保存上，请重试未完成的批次。' })
      } finally {
        response?.off('close', close)
        if (streaming && !response.destroyed) response.end()
      }
      return { streamed: true }
    }
    const match = /^\/api\/learn\/words\/([^/]+)$/u.exec(path)
    if (match && ['PATCH', 'DELETE'].includes(request.method)) {
      const id = decodeURIComponent(match[1])
      return { status: 200, payload: request.method === 'PATCH' ? await store.patchWord(id, await readLibraryBody(request)) : await store.deleteWord(id) }
    }
    if (path === '/api/external/frhelper/status' && request.method === 'GET') return { status: 200, payload: await frhelper.status() }
    if (path === '/api/external/frhelper' && request.method === 'POST') return { status: 200, payload: await frhelper.open(await readLibraryBody(request)) }
    if (path === '/api/reference/tenses' && request.method === 'GET') {
      let raw
      try { raw = await readFile(tensesPath, 'utf8') } catch (error) { if (error.code === 'ENOENT') return { status: 200, payload: [] }; throw error }
      return { status: 200, payload: JSON.parse(raw) }
    }
    return null
  }
}
