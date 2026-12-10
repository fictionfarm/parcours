import { readFile, mkdir } from 'node:fs/promises'
import { resolve, join, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { JSDOM } from 'jsdom'
import { readFont, buildGlyphDecoder } from './fonts.mjs'
import { extractPage } from './layout.mjs'
import { loadGlyphMaps } from './glyph-maps.mjs'
import { assertSeparate, listFiles, safePath, jsonFile, writeJson, digest } from './files.mjs'

/** PDF counterpart for original exam pages. Uses the already installed PDF.js
 * and canvas renderer; no OCR, browser, external assets or publisher scripts. */
export async function renderPdfPage(page, output, scale = 1.7) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const { writeFile } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, canvas.toBuffer('image/png'))
}

export async function readEpubFonts(source) {
  const fonts = new Map()
  for (const file of (await listFiles(join(source, 'fonts'))).filter((f) => /\.(otf|ttf)$/iu.test(f))) fonts.set(`fonts/${file}`, readFont(await readFile(await safePath(source, `fonts/${file}`))))
  return fonts
}

// Original layout, CSS, fonts and pictures are preserved. Publisher scripts and
// interactive widgets do not participate in the printed page rendering.
export function renderDocument(html) {
  const dom = new JSDOM(html)
  for (const element of dom.window.document.querySelectorAll('script,iframe,object,embed')) element.remove()
  for (const element of dom.window.document.querySelectorAll('*')) for (const attribute of [...element.attributes]) if (/^on/iu.test(attribute.name)) element.removeAttribute(attribute.name)
  const result = dom.serialize(); dom.window.close(); return result
}

// Executed in Chromium; keep it self-contained for the authored DOM fixture.
export async function measurePage() {
  await document.fonts.ready
  await Promise.all([...document.images].map((image) => image.decode().catch(() => {})))
  const lines = [...document.querySelectorAll('div.t')].map((element, index) => {
    const range = document.createRange(); range.selectNodeContents(element)
    const box = range.getBoundingClientRect(), style = getComputedStyle(element)
    return { id: `line-${index + 1}`, bbox: { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height }, visible: style.visibility !== 'hidden' && style.display !== 'none' && box.width > 0 && box.height > 0 }
  })
  return { lines, fonts: [...document.fonts].map((f) => ({ family: f.family, status: f.status })), brokenImages: [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.getAttribute('src')) }
}

export function bindRenderedLines(extracted, libraryPage, measured, scale = 2) {
  const parents = new Map(libraryPage.lines.flatMap((line) => (line.fragments ?? [line]).map((fragment) => [fragment.id, { lineId: line.id, text: fragment.text }])))
  return extracted.rawLines.map((line) => {
    const match = measured.lines.find((l) => l.id === line.id), parent = parents.get(line.id)
    if (!parent || parent.text !== line.text) throw new Error(`页面 ${libraryPage.key} ${line.id} 与教材 text JSON 不一致；请使用原导入的人工字形表`)
    if (!match) throw new Error(`页面 ${libraryPage.key} 缺少 ${line.id} 渲染框`)
    return { ...line, visible: match.visible, libraryLineId: parent.lineId, bbox: Object.fromEntries(Object.entries(match.bbox).map(([k, v]) => [k, v * scale])) }
  })
}

export async function renderPages({ from, library, output, glyphMap = [], orders, launch, progress = console.error }) {
  from = resolve(from); library = resolve(library); output = resolve(output)
  await assertSeparate(from, output); await assertSeparate(library, output)
  const source = join(from, 'OEBPS'), manifest = await jsonFile(await safePath(library, 'manifest.json'))
  const maps = await loadGlyphMaps(glyphMap), fonts = await readEpubFonts(source), decodeGlyph = buildGlyphDecoder(fonts, maps.glyphs, maps.details)
  const browser = await (launch ?? (async () => (await import('@playwright/test')).chromium.launch()))()
  const context = await browser.newContext({ deviceScaleFactor: 2 })
  const origin = 'http://parcours-textbook.local', failures = []
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || ['script', 'media'].includes(route.request().resourceType())) return route.abort()
    try {
      const file = decodeURIComponent(url.pathname.slice(1)), bytes = await readFile(await safePath(source, file)), extension = extname(file).toLowerCase()
      const contentType = { '.xhtml': 'text/html; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.otf': 'font/otf', '.ttf': 'font/ttf' }[extension] ?? 'application/octet-stream'
      await route.fulfill({ contentType, body: /\.x?html$/u.test(extension) ? renderDocument(bytes.toString()) : bytes })
    } catch (error) { failures.push({ url: url.pathname, error: error.message }); await route.abort() }
  })
  const page = await context.newPage(), entries = []
  await mkdir(output, { recursive: true })
  try {
    for (const descriptor of manifest.pages.filter((p) => !orders || orders(p.order))) {
      failures.length = 0
      const html = await readFile(await safePath(source, descriptor.originalFile), 'utf8'), extracted = extractPage(html, { fonts, decodeGlyph, sourceOnly: true })
      const libraryPage = await jsonFile(await safePath(library, `text/${descriptor.key}.json`))
      await page.setViewportSize({ width: Math.ceil(extracted.width), height: Math.ceil(extracted.height) })
      await page.goto(`${origin}/${descriptor.originalFile}`, { waitUntil: 'networkidle' })
      const measured = await page.evaluate(measurePage)
      const brokenFonts = measured.fonts.filter((f) => f.status === 'error')
      if (brokenFonts.length || measured.brokenImages.length) throw new Error(`页面 ${descriptor.key} 字体或图片未加载：${JSON.stringify({ brokenFonts, images: measured.brokenImages })}`)
      const lines = bindRenderedLines(extracted, libraryPage, measured)
      const png = `${descriptor.key}.png`, metadata = `${descriptor.key}.json`
      await page.screenshot({ path: join(output, png), fullPage: true, scale: 'device' })
      const pngHash = digest(await readFile(join(output, png)))
      await writeJson(join(output, metadata), { schemaVersion: 1, book: manifest.id, key: descriptor.key, order: descriptor.order, page: descriptor.page, sourceHash: digest(html), png, pngHash, scale: 2, coordinateSystem: 'top-left-image-pixels', lines, assetWarnings: [...failures] })
      entries.push({ key: descriptor.key, order: descriptor.order, page: descriptor.page, png, metadata, pngHash })
      progress(`渲染 ${manifest.id} ${descriptor.order}/${manifest.totalPages}`)
    }
    const result = { schemaVersion: 1, book: manifest.id, libraryFingerprint: manifest.fingerprint, glyphMapFingerprint: maps.fingerprint, pages: entries }
    await writeJson(join(output, 'manifest.json'), result)
    return result
  } finally { await browser.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { from: { type: 'string' }, library: { type: 'string' }, output: { type: 'string' }, pages: { type: 'string' }, 'glyph-map': { type: 'string', multiple: true } } })
  const { pageSelection } = await import('./import.mjs')
  if (!values.from || !values.library || !values.output) throw new Error('需要 --from EPUB根目录 --library 教材目录 --output 渲染目录')
  await renderPages({ ...values, glyphMap: values['glyph-map'], orders: pageSelection(values.pages) }).catch((error) => { console.error(error); process.exitCode = 1 })
}
