import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { contentDirectory } from '../contentStore.mjs'
import { contentItemRoot } from '../contentLibrary.mjs'
import { safePath } from '../textbooks/paths.mjs'
import { parseRange } from '../textbooks/index.mjs'
import { createExamStore } from './store.mjs'
import { readBodyText } from '../requestBody.mjs'
import { examCatalogue, examManifest, publicExam, ExamError } from './content.mjs'

const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(data)) }
async function body(request) {
  const data = await readBodyText(request, 200_000, () => new ExamError('答题卡过大。', 413))
  try { const value = JSON.parse(data); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value } catch { throw new ExamError('请求内容无效。') }
}
export function createExamRoutes({ content = contentDirectory(), directory, store = createExamStore({ content, directory }) } = {}) {
  return async (request, url, response) => {
    const raw = (request.url ?? url.pathname).split('?')[0]
    if (!/^\/api\/(?:exams|learn\/exams)(?:\/|$)/u.test(raw) && !/^\/api\/(?:exams|learn\/exams)(?:\/|$)/u.test(url.pathname)) return false
    try {
      const path = decodeURIComponent(raw)
      if (path.includes('\\') || /[%\u0000-\u001f]/u.test(path) || path.split('/').some((p) => p === '.' || p === '..')) throw new ExamError('无效的样题路径。')
      if (path.startsWith('/api/learn/exams')) {
        if (request.method === 'GET' && path === '/api/learn/exams/mock') { json(response, 200, await store.mockState(url.searchParams.get('mock'))); return true }
        if (request.method === 'POST' && ['/api/learn/exams/mock-recording', '/api/learn/exams/practice-recording'].includes(path)) {
          const chunks = []; let size = 0
          for await (const chunk of request) { size += chunk.length; if (size > 60_000_000) throw new ExamError('录音过大。', 413); chunks.push(Buffer.from(chunk)) }
          json(response, 200, await (path.endsWith('/mock-recording') ? store.mockRecording(url.searchParams.get('mock'), Buffer.concat(chunks)) : store.practiceRecording(url.searchParams.get('activity'), Buffer.concat(chunks)))); return true
        }
        if (request.method === 'GET' && path.startsWith('/api/learn/exams/recordings/')) {
          const data = await store.recording(path.split('/').at(-1))
          response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': data.length, 'Cache-Control': 'no-store' }); response.end(data); return true
        }
        if (request.method === 'GET' && path === '/api/learn/exams/result') { json(response, 200, await store.result(url.searchParams.get('activity'))); return true }
        const actions = { '/api/learn/exams/start': store.start, '/api/learn/exams/submit': store.submit, '/api/learn/exams/self-grade': store.selfGrade,
          '/api/learn/exams/writing-estimate': store.writingEstimate, '/api/learn/exams/oral-feedback': store.oralFeedback,
          '/api/learn/exams/oral-transcribe': store.oralTranscribe, '/api/learn/exams/oral-transcript': store.oralTranscript, '/api/learn/exams/oral-exam': store.oralExam,
          '/api/learn/exams/oral-live-token': store.oralLiveToken, '/api/learn/exams/oral-live-transcript': store.oralLiveTranscript,
          '/api/learn/exams/mock-start': store.mockStart, '/api/learn/exams/mock-action': store.mockAction }
        if (request.method !== 'POST' || !actions[path]) throw new ExamError('学习记录接口不存在。', 405)
        json(response, 200, await actions[path](await body(request))); return true
      }
      if (!['GET', 'HEAD'].includes(request.method)) throw new ExamError('样题内容接口只读。', 405)
      if (path === '/api/exams') {
        const manifests = await examCatalogue(content)
        const titles = new Map(manifests.map((m) => [m.id, m.title]))
        json(response, 200, { exams: manifests.map((m) => publicExam(m, titles)), results: await store.summaries(manifests), ...await store.mockSummaries(manifests) }); return true
      }
      const [, , , id, route, ...rest] = path.split('/')
      const manifest = await examManifest(content, id)
      if (!route) {
        const titles = manifest.sections && Object.values(manifest.sections).some((s) => s.rubricSource && s.rubricSource !== manifest.id)
          ? new Map((await examCatalogue(content)).map((m) => [m.id, m.title])) : new Map()
        json(response, 200, publicExam(manifest, titles)); return true
      }
      const child = `${route}/${rest.join('/')}`
      const allowed = new Set(manifest.files.flatMap((f) => f.pages.map((p) => p.image)).filter(Boolean))
      for (const section of Object.values(manifest.sections)) for (const audio of section.audio) if (audio.path) allowed.add(audio.path)
      if (!allowed.has(child) || !['.png', '.mp3'].includes(extname(child))) throw new ExamError('样题文件不存在。', 404)
      const file = await open(await safePath(join(contentItemRoot(content, 'exams', id), id), child), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const stat = await file.stat(), range = parseRange(request.headers.range, stat.size)
        const headers = { 'Content-Type': extname(child) === '.mp3' ? 'audio/mpeg' : 'image/png', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
        if (range === null) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }); response.end(); return true }
        if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`
        headers['Content-Length'] = String(range ? range.end - range.start + 1 : stat.size)
        response.writeHead(range ? 206 : 200, headers)
        if (request.method === 'HEAD') response.end()
        else await pipeline(file.createReadStream({ ...(range ?? {}), autoClose: false }), response)
      } finally { await file.close() }
    } catch (error) {
      if (response.headersSent) response.destroy(error)
      else json(response, error.statusCode ?? (error.code === 'ENOENT' ? 404 : /路径|符号链接/u.test(error.message) || error instanceof URIError ? 400 : 500), { error: error instanceof ExamError ? error.message : error.code === 'ENOENT' ? '样题文件不存在。' : '样题读取或保存失败。' })
    }
    return true
  }
}
