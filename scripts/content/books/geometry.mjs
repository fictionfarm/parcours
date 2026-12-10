import { execFile } from 'node:child_process'
import { promisify, parseArgs } from 'node:util'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BOOK_IDS } from '../../../server/books/schema.mjs'
import { outputRoot, readJson, optionalJson, writeJson, fileHash, safePath } from './storage.mjs'

const exec = promisify(execFile)
const boxValid = (b, page) => b && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k]))
  && b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 && b.x + b.width <= page.width + 1 && b.y + b.height <= page.height + 1
const area = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
export function validTokens(text, tokens, page) {
  if (!Array.isArray(tokens) || !tokens.length) return false
  let end = 0
  for (const t of tokens) {
    if (!Number.isSafeInteger(t.start) || !Number.isSafeInteger(t.end) || t.start < end || t.end <= t.start || t.end > text.length
      || text.slice(end, t.start).trim() || text.slice(t.start, t.end) !== t.text || !boxValid(t.bbox, page)) return false
    end = t.end
  }
  return !text.slice(end).trim()
}

/** Only an identical transcript in the same measured region can add geometry.
 * A new OCR spelling is never substituted into old text or approved snapshots. */
export function matchGeometry(page, result) {
  if (result.width !== page.width || result.height !== page.height || !Array.isArray(result.lines)) throw new Error('Vision 坐标与源页图尺寸不符')
  const used = new Set(), lines = []
  for (const old of page.lines) {
    const matches = result.lines.filter((l) => l.text === old.text && (!old.rawText || old.rawText === old.text)
      && boxValid(l.bbox, page) && area(l.bbox, old.bbox) / Math.max(l.bbox.width * l.bbox.height, old.bbox.width * old.bbox.height) >= 0.5
      && validTokens(l.text, l.tokens, page))
    if (matches.length !== 1 || used.has(matches[0])) continue
    used.add(matches[0]); lines.push({ id: old.id, text: old.text, tokens: matches[0].tokens })
  }
  return lines
}

export function applyGeometry(source, geometry) {
  if (!geometry) return source
  if (geometry.version !== 1 || geometry.book !== source.manifest.id || geometry.sourceManifestSha256 !== source.manifestSha256 || !Array.isArray(geometry.pages)) throw new Error('补充坐标与源清单不符')
  const next = { ...source, pages: structuredClone(source.pages), answerPages: structuredClone(source.answerPages) }, seen = new Set()
  for (const p of geometry.pages) {
    const key = `${p.role}:${p.pdfPage}`
    if (seen.has(key) || !['questions', 'answers'].includes(p.role)) throw new Error('补充坐标页重复或角色无效')
    seen.add(key)
    const page = (p.role === 'questions' ? next.pages : next.answerPages).find((page) => page.pdfPage === p.pdfPage)
    const meta = source.manifest.documents[p.role]?.pages.find((entry) => entry.pdfPage === p.pdfPage)
    if (!page || !meta || p.pngHash !== page.pngHash || p.textHash !== source.manifest.files[meta.text] || !Array.isArray(p.lines)) throw new Error('补充坐标页指纹不符')
    const ids = new Set()
    for (const entry of p.lines) {
      const line = page.lines.find((l) => l.id === entry.id)
      if (!line || line.text !== entry.text || ids.has(entry.id) || !validTokens(entry.text, entry.tokens, page)) throw new Error('补充坐标文字或 token 范围无效')
      ids.add(entry.id); line.tokens = structuredClone(entry.tokens)
    }
  }
  return next
}

async function recognizeGeometry(image, cache) {
  await mkdir(cache, { recursive: true })
  const result = await exec('swift', ['-module-cache-path', cache, fileURLToPath(new URL('./geometry.swift', import.meta.url)), image], { maxBuffer: 32 * 1024 * 1024, timeout: 180_000 })
  return JSON.parse(result.stdout)
}
export async function runGeometry({ fromContent, report, to, book, recognize = recognizeGeometry, progress = () => {} }) {
  if (!fromContent || !report) throw new Error('需要 --from-content 原整书和 --report 本轮 alignment-report.json')
  const root = await outputRoot(to, [fromContent, report]), reports = await readJson(report), summaries = []
  for (const id of book ? [book] : BOOK_IDS.filter((b) => reports[b])) {
    if (!BOOK_IDS.includes(id) || !reports[id]) throw new Error('报告中没有此书')
    const directory = join(resolve(fromContent), 'books', id), manifest = await readJson(join(directory, 'manifest.json'))
    if (manifest.realignment) throw new Error('补充坐标必须读取原整书页缓存')
    const sourceManifestSha256 = await fileHash(join(directory, 'manifest.json'))
    const output = join(root, 'books', id, 'geometry.json'), prior = await optionalJson(output)
    if (prior && (prior.version !== 1 || prior.sourceManifestSha256 !== sourceManifestSha256 || prior.book !== id)) throw new Error('补充坐标来源变化；使用新目录')
    const wanted = new Set()
    for (const e of reports[id].unresolved.filter((e) => e.closedTextOnly && (e.cause === 'structure' || e.reasons.includes('underline-position-ambiguous')))) {
      wanted.add(`questions:${e.pdfPage}`)
      if (e.cause === 'structure') for (const path of e.answerImages) {
        const match = /^answer-pages\/(\d+)\.png$/u.exec(path)
        if (match) wanted.add(`answers:${match[1]}`)
      }
    }
    const state = prior ?? { version: 1, book: id, sourceManifestSha256, pages: [] }
    for (const key of [...wanted].sort()) {
      const [role, n] = key.split(':'), pdfPage = Number(n)
      const entry = manifest.documents[role].pages.find((p) => p.pdfPage === pdfPage)
      if (!entry) throw new Error('报告引用的 PDF 页不在原清单中')
      const path = await safePath(directory, entry.text), page = await readJson(path), image = await safePath(directory, entry.image)
      if (page.pngHash !== entry.pngHash || page.pdfPage !== pdfPage || page.role !== role
        || await fileHash(path) !== manifest.files[entry.text] || await fileHash(image) !== entry.pngHash) throw new Error('原页缓存指纹不符')
      const saved = state.pages.find((p) => p.role === role && p.pdfPage === pdfPage)
      if (saved) {
        if (saved.pngHash !== entry.pngHash || saved.textHash !== manifest.files[entry.text]) throw new Error('已保存补充坐标的页指纹不符')
        continue
      }
      const result = await recognize(image, join(root, 'swift'))
      state.pages.push({ role, pdfPage, pngHash: entry.pngHash, textHash: manifest.files[entry.text], lines: matchGeometry(page, result) })
      await writeJson(output, state)
      progress(`补充坐标 ${id} ${role} PDF ${pdfPage}，原文字匹配 ${state.pages.at(-1).lines.length} 行`)
    }
    if (await fileHash(join(directory, 'manifest.json')) !== sourceManifestSha256) throw new Error('识别期间源清单变化')
    await writeJson(output, state)
    summaries.push({ book: id, pages: state.pages.length, matchedLines: state.pages.reduce((n, p) => n + p.lines.length, 0), output })
  }
  return summaries
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { 'from-content': { type: 'string' }, report: { type: 'string' }, to: { type: 'string' }, book: { type: 'string' } } })
    console.log(JSON.stringify(await runGeometry({ ...values, fromContent: values['from-content'], progress: console.error }), null, 2))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
