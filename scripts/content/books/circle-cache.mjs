import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { recognize } from '../ocr/index.mjs'
import { cacheRoot } from './prepare.mjs'
import { BOOKS } from './catalog.mjs'
import { CIRCLE_VERSION, pageCircles, digitCrop } from './circles.mjs'
import { outputRoot, withBookLock, safePath, noSymlinks, fileHash, readJson, optionalJson, writeJson, digest } from './storage.mjs'

const fingerprint = (value) => digest(JSON.stringify({ ...value, fingerprint: undefined }))
export function digitNumber(result) {
  const lines = result.lines.map((l) => l.text.trim()).filter(Boolean)
  const text = lines.length === 1 ? lines[0] : ''
  const number = /^\d{1,2}$/u.test(text) ? Number(text) : null
  return number > 0 && number <= 20 ? number : null
}
async function sourceManifest(cache, book) {
  const source = await readJson(join(cache, 'recognized.json')), render = await readJson(join(cache, 'render.json'))
  if (source.book !== book || source.renderFingerprint !== render.fingerprint) throw new Error('圆底识别需要与当前渲染一致的文字缓存')
  return source
}
async function checkCrops(cache, pages) {
  for (const p of pages) for (const c of p.markers) if (await fileHash(await safePath(cache, c.crop)) !== c.cropHash) throw new Error('圆底裁图指纹不符；重新运行 detect')
}
export async function detectBookCircles(options) {
  if (!Object.hasOwn(BOOKS, options.book ?? '')) throw new Error('无效的 --book')
  const to = await outputRoot(options.to), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const source = await sourceManifest(cache, options.book), previous = await optionalJson(join(cache, 'circles/detected.json'))
    const result = { version: CIRCLE_VERSION, book: options.book, recognizedFingerprint: source.fingerprint, pages: [] }
    for (const [role, doc] of Object.entries(source.documents)) for (const entry of doc.pages) {
      if (role === 'questions' && doc.exercisePages && !doc.exercisePages.includes(entry.pdfPage)) continue
      const image = await safePath(cache, entry.image), text = await safePath(cache, entry.text)
      if (await fileHash(image) !== entry.pngHash || await fileHash(text) !== entry.textHash) throw new Error('圆底检测的源缓存指纹不符')
      const page = await readJson(text)
      let record = previous?.version === CIRCLE_VERSION && previous.pages.find((p) => p.role === role && p.pdfPage === entry.pdfPage && p.pngHash === entry.pngHash && p.textHash === entry.textHash)
      if (record) await checkCrops(cache, [record])
      else {
        const markers = await pageCircles(image, page)
        for (const c of markers) {
          c.crop = `circles/v${CIRCLE_VERSION}/${role}-${entry.pdfPage}-${entry.pngHash.slice(0, 16)}/${c.order}.png`
          const path = join(cache, c.crop)
          await noSymlinks(path, { missing: true }); await mkdir(dirname(path), { recursive: true })
          await writeFile(path, await digitCrop(image, c)); c.cropHash = await fileHash(path)
        }
        record = { role, pdfPage: entry.pdfPage, pngHash: entry.pngHash, textHash: entry.textHash, markers }
      }
      result.pages.push(record); options.progress?.(`圆底检测 ${options.book} ${role} PDF ${entry.pdfPage}：${record.markers.length}`)
    }
    result.fingerprint = fingerprint(result); await writeJson(join(cache, 'circles/detected.json'), result)
    return result
  })
}
export async function recognizeBookCircles(options) {
  if (!Object.hasOwn(BOOKS, options.book ?? '')) throw new Error('无效的 --book')
  const to = await outputRoot(options.to), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const source = await sourceManifest(cache, options.book), detected = await readJson(join(cache, 'circles/detected.json'))
    if (detected.version !== CIRCLE_VERSION || detected.recognizedFingerprint !== source.fingerprint || detected.fingerprint !== fingerprint(detected)) throw new Error('圆底检测缓存已过期；先运行 detect')
    await checkCrops(cache, detected.pages)
    const result = structuredClone(detected)
    for (const p of result.pages) for (const c of p.markers) {
      // A completed crop result survives a later process failure; no whole-page OCR.
      const text = `${c.crop}.vision.json`, prior = await optionalJson(join(cache, text))
      const recognition = prior?.cropHash === c.cropHash ? prior.recognition : await (options.recognize ?? recognize)(await safePath(cache, c.crop), { cacheDirectory: join(cache, 'swift') })
      if (!Array.isArray(recognition.lines)) throw new Error('圆底数字识别没有返回行数组')
      if (prior?.cropHash !== c.cropHash) await writeJson(join(cache, text), { cropHash: c.cropHash, recognition })
      c.recognizedNumber = digitNumber(recognition); c.recognition = recognition
      c.numberSource = c.recognizedNumber === null ? 'order' : 'vision'
      options.progress?.(`圆底数字 ${options.book} ${p.role} PDF ${p.pdfPage} #${c.order}：${c.recognizedNumber ?? 'order'}`)
    }
    result.detectionFingerprint = detected.fingerprint; result.fingerprint = fingerprint(result)
    await writeJson(join(cache, 'circles/recognized.json'), result); return result
  })
}
export async function loadBookCircles(cache, source, { required = false } = {}) {
  const result = await optionalJson(join(cache, 'circles/recognized.json'))
  if (!result) { if (required) throw new Error('缺少裁圆后的 Vision 缓存；由 Claude 运行 recognize 后重导'); return null }
  const detected = await readJson(join(cache, 'circles/detected.json'))
  if (result.book !== source.book || result.version !== CIRCLE_VERSION || result.recognizedFingerprint !== source.fingerprint || result.detectionFingerprint !== detected.fingerprint || result.fingerprint !== fingerprint(result) || detected.fingerprint !== fingerprint(detected)) throw new Error('圆底数字缓存指纹不符或已过期')
  await checkCrops(cache, result.pages)
  for (const [role, doc] of Object.entries(source.documents)) for (const entry of doc.pages) {
    if (role === 'questions' && doc.exercisePages && !doc.exercisePages.includes(entry.pdfPage)) continue
    const page = result.pages.find((p) => p.role === role && p.pdfPage === entry.pdfPage)
    if (!page || page.pngHash !== entry.pngHash || page.textHash !== entry.textHash) throw new Error('圆底数字缓存缺页或源指纹不符')
  }
  return result
}
