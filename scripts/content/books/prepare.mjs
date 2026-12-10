import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { renderPage, recognize } from '../ocr/index.mjs'
import { BOOKS, selectPages } from './catalog.mjs'
import { openPdf } from './pdf.mjs'
import { outputRoot, withBookLock, fileHash, readJson, optionalJson, writeJson, noSymlinks, safePath, digest } from './storage.mjs'

const VERSION = 1
export function cacheRoot(to, book) { return join(to, 'books', '.cache', book) }
function validBook(book) { if (!Object.hasOwn(BOOKS, book ?? '')) throw new Error('无效的 --book') }
export async function renderBook(options) {
  validBook(options.book)
  const book = BOOKS[options.book], inputs = {}
  for (const role of ['questions', 'answers']) {
    if (!options[role] && !(options.from && book[role])) throw new Error(`需要 --${role} PDF 或有效的 --from 材料目录`)
    inputs[role] = resolve(options[role] ?? join(options.from, book[role]))
  }
  const to = await outputRoot(options.to, [...Object.values(inputs), options.from]), cache = cacheRoot(to, options.book)
  const dpi = Number(options.dpi ?? 180)
  if (!Number.isFinite(dpi) || dpi < 36 || dpi > 600) throw new Error('dpi 必须在 36–600 之间')
  return withBookLock(to, options.book, async () => {
    const result = { schemaVersion: VERSION, book: options.book, dpi, documents: {} }
    for (const role of ['questions', 'answers']) {
      const sourceHash = await fileHash(inputs[role]), pdf = await (options.openPdf ?? openPdf)(inputs[role])
      try {
        const selection = selectPages(role === 'questions' ? options.pages : options.answerPages, pdf.count)
        const exercisePages = role === 'questions' && options.exercisePages ? selectPages(options.exercisePages, pdf.count) : null
        if (exercisePages?.some((n) => !selection.includes(n))) throw new Error('--exercise-pages 必须包含在 --pages 内')
        const document = { role, sourceHash, totalPages: pdf.count, selection, exercisePages, pages: [] }
        for (const pdfPage of selection) {
          const stem = `${sourceHash}-${dpi}/${role}/${pdfPage}`, image = `${stem}.png`, metadata = `${stem}.render.json`
          const path = join(cache, image)
          await noSymlinks(path, { missing: true }); await mkdir(join(path, '..'), { recursive: true })
          let entry = await optionalJson(join(cache, metadata))
          if (!entry || entry.version !== VERSION || await fileHash(path).catch((e) => { if (e.code === 'ENOENT') return null; throw e }) !== entry.pngHash) {
            const rendered = await (options.renderPage ?? renderPage)(inputs[role], pdfPage, path, { dpi, cacheDirectory: join(cache, 'swift') })
            const textLayer = await pdf.text(pdfPage, rendered)
            entry = { version: VERSION, role, pdfPage, image, sourceHash, width: rendered.width, height: rendered.height,
              pngHash: await fileHash(path), textLayer }
            await writeJson(join(cache, metadata), entry)
          }
          document.pages.push({ ...entry, textLayer: undefined, metadata })
          options.progress?.(`渲染 ${options.book} ${role} PDF ${pdfPage}/${pdf.count}`)
        }
        if (await fileHash(inputs[role]) !== sourceHash) throw new Error('渲染过程中源 PDF 已变化，请重跑')
        result.documents[role] = document
      } finally { await pdf.close() }
    }
    result.fingerprint = digest(JSON.stringify(result))
    await writeJson(join(cache, 'render.json'), result)
    return result
  })
}

export async function recognizeBook(options) {
  validBook(options.book)
  const to = await outputRoot(options.to), cache = cacheRoot(to, options.book)
  return withBookLock(to, options.book, async () => {
    const rendered = await readJson(join(cache, 'render.json'))
    if (rendered.book !== options.book || rendered.schemaVersion !== VERSION) throw new Error('渲染清单版本不符')
    const result = structuredClone(rendered)
    for (const document of Object.values(result.documents)) for (const entry of document.pages) {
      const image = await safePath(cache, entry.image), meta = await readJson(await safePath(cache, entry.metadata))
      if (await fileHash(image) !== entry.pngHash || meta.pngHash !== entry.pngHash) throw new Error(`渲染图指纹不符：${entry.image}`)
      const text = entry.image.replace(/\.png$/u, '.text.json')
      let page = await optionalJson(join(cache, text))
      if (page?.pngHash !== entry.pngHash || page?.version !== VERSION || options.forceVision && page?.origin !== 'vision') {
        const hasLayer = !options.forceVision && meta.textLayer.lines.some((l) => l.text.trim())
        const raw = hasLayer ? meta.textLayer : await (options.recognize ?? recognize)(image, { cacheDirectory: join(cache, 'swift') })
        if (raw.width !== entry.width || raw.height !== entry.height || !Array.isArray(raw.lines)) throw new Error(`识别坐标与页图不符：${entry.image}`)
        page = { ...raw, version: VERSION, pngHash: entry.pngHash, pdfPage: entry.pdfPage, role: entry.role,
          origin: hasLayer ? 'pdf-text-layer' : 'vision', accuracy: hasLayer ? 'original' : 'ocr',
          lines: raw.lines.map((l, i) => ({ ...l, id: `${entry.role}:${entry.pdfPage}:line-${i + 1}`, accuracy: hasLayer ? 'original' : 'ocr' })) }
        await writeJson(join(cache, text), page)
      }
      entry.text = text; entry.textHash = digest(await readFile(await safePath(cache, text)))
      options.progress?.(`识别 ${options.book} ${document.role} PDF ${entry.pdfPage} (${page.origin})`)
    }
    result.renderFingerprint = rendered.fingerprint
    result.fingerprint = digest(JSON.stringify({ ...result, fingerprint: undefined }))
    await writeJson(join(cache, 'recognized.json'), result)
    return result
  })
}

export const prepareOptions = {
  book: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, questions: { type: 'string' }, answers: { type: 'string' },
  pages: { type: 'string' }, 'answer-pages': { type: 'string' }, 'exercise-pages': { type: 'string' }, dpi: { type: 'string' },
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: prepareOptions })
  const options = { ...values, answerPages: values['answer-pages'], exercisePages: values['exercise-pages'], progress: console.error }
  const action = { render: renderBook, recognize: recognizeBook }[positionals[0]]
  if (!action) throw new Error('命令：prepare.mjs render|recognize --book ID --to 内容库目录')
  await action(options).then((r) => console.log(JSON.stringify({ book: r.book, fingerprint: r.fingerprint }))).catch((e) => { console.error(e.message); process.exitCode = 1 })
}
