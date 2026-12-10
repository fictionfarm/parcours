// 书库 › 封面: small JPEG covers (about 300 px wide) of the books in 书库's catalog (libraryCatalog.mjs), made
// on this Mac from the first page of a PDF, an EPUB's cover image or a scanned textbook's first page, and kept
// in a cache folder outside the learn and books folders: covers never go into a backup, and are made again
// when missing. Nothing here is sent anywhere. See docs/library.md « 书库目录 ».
//
// <cache>/library-covers/<id>.<fingerprint>.jpg   the cover; the fingerprint names the source it was made
//                                                 from (size and change time, or its sha256), so a changed
//                                                 source makes a new cover and the old file goes
// <cache>/library-covers/<id>.meta.json           what was read while making it (a magazine's editor-in-chief)
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileAtomic } from './safeFiles.mjs'

export const COVER_WIDTH = 300
/** The isolated PDF reader (cahiers-pdf-worker.mjs) renders no narrower than this; the JPEG is then scaled to COVER_WIDTH. */
const RENDER_WIDTH = 320
const COVER_ID = /^[a-z0-9][a-z0-9-]{0,99}$/u
export const COVER_CONCURRENCY = 2

/** Like daily-listening's cache: PARCOURS_CACHE_DIR (tests, e2e) or the Mac's own Caches folder. */
export function libraryCoversDirectory(env = process.env) {
  const configured = env.PARCOURS_CACHE_DIR?.trim()
  if (configured) return join(configured, 'library-covers')
  return process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches', 'Parcours', 'library-covers')
    : join(homedir(), '.cache', 'parcours', 'library-covers')
}

const fingerprintKey = (fingerprint) => createHash('sha256').update(String(fingerprint)).digest('hex').slice(0, 16)

/** Any image @napi-rs/canvas decodes (PNG, JPEG, WebP, GIF) as a JPEG `width` px wide, keeping its proportions. */
export async function toCoverJpeg(image, width = COVER_WIDTH) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const picture = await loadImage(Buffer.from(image))
  if (!picture.width || !picture.height) throw new Error('封面图片无效。')
  const height = Math.max(1, Math.round(picture.height * width / picture.width))
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  // A transparent PNG page reads as white paper, not black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(picture, 0, 0, width, height)
  return canvas.toBuffer('image/jpeg', 82)
}

async function openPdf(source) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ ...(source.bytes ? { data: new Uint8Array(source.bytes) } : { url: pathToFileURL(source.path).href }),
    verbosity: 0, isEvalSupported: false, useSystemFonts: false, disableFontFace: true })
  return { task, pdf: await task.promise }
}

/**
 * Page 1 of a PDF as a PNG. A file on disk goes through renderCahiersPage (inside the Mac app, a separate
 * read-only process, as for 电影手册's page images); bytes just imported are rendered here, as 书库's OCR does.
 */
export async function renderFirstPage(source) {
  if (source.path) return (await import('./cahiers-layout.mjs')).renderCahiersPage(source.path, 1, RENDER_WIDTH)
  const { createCanvas } = await import('@napi-rs/canvas')
  const { task, pdf } = await openPdf(source)
  try {
    const page = await pdf.getPage(1)
    try {
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: RENDER_WIDTH / base.width })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvas, viewport }).promise
      return canvas.toBuffer('image/png')
    } finally { page.cleanup() }
  } finally { await task.destroy().catch(() => undefined) }
}

/**
 * One page's text items as text. A space only where the items are apart on the line (or one of them has it); a
 * line end where pdfjs marks one or the next item sits on another line. (12-04: items were joined by a space
 * each, which cut a word set as two items, « Réd acteur ».)
 */
export function joinTextItems(items) {
  let text = '', previous
  for (const item of items) {
    if (typeof item?.str !== 'string') continue
    const [x = 0, y = 0] = [item.transform?.[4], item.transform?.[5]]
    const height = Math.abs(item.transform?.[3] ?? 0) || item.height || 10
    if (previous && !previous.eol && text && !/\s$/u.test(text) && !/^\s/u.test(item.str)) {
      if (Math.abs(y - previous.y) > height * 0.5) text += '\n'
      else if (x - previous.end > height * 0.15) text += ' '
    }
    text += item.str
    if (item.hasEOL) text += '\n'
    previous = { y, end: x + (Number(item.width) || 0), eol: Boolean(item.hasEOL) }
  }
  return text
}

/**
 * The text layer of a PDF's first `head` and last `tail` pages, for the masthead (12-04: six at the start, the
 * masthead sits beside the editorial on page 5). A scanned PDF gives empty strings. Only read on this Mac.
 */
export async function pdfEdgeTexts(source, { head = 6, tail = 3 } = {}) {
  const { task, pdf } = await openPdf(source)
  try {
    const numbers = [...new Set([...Array.from({ length: Math.min(head, pdf.numPages) }, (_, index) => index + 1),
      ...Array.from({ length: Math.min(tail, pdf.numPages) }, (_, index) => pdf.numPages - index)])].sort((a, b) => a - b)
    const texts = []
    for (const number of numbers) {
      const page = await pdf.getPage(number)
      try {
        const content = await page.getTextContent({ includeMarkedContent: false })
        texts.push(joinTextItems(content.items))
      } finally { page.cleanup() }
    }
    return texts
  } finally { await task.destroy().catch(() => undefined) }
}

/**
 * The cover cache. `get(id, { fingerprint, make })` answers the cached JPEG for that source, or makes it once
 * (`make()` resolves to `{ jpeg, meta? }`; at most COVER_CONCURRENCY at a time, and requests for the same id share
 * one making) and keeps it; undefined when there is none (`make` failed: not tried again for the same source until
 * the server restarts). `put` stores a cover made elsewhere (at import). `meta(id)` reads what was kept beside it;
 * `setMeta(id, meta)` replaces it without making the cover again.
 */
export function createLibraryCovers({ directory = libraryCoversDirectory(), concurrency = COVER_CONCURRENCY } = {}) {
  const making = new Map()
  const failed = new Map()
  const queue = []
  let running = 0
  const fileOf = (id, key) => join(directory, `${id}.${key}.jpg`)
  const metaPath = (id) => join(directory, `${id}.meta.json`)
  const valid = (id) => COVER_ID.test(String(id))

  function slot(task) {
    return new Promise((resolve, reject) => {
      const start = () => {
        running++
        Promise.resolve().then(task).then(resolve, reject).finally(() => { running--; queue.shift()?.() })
      }
      if (running < concurrency) start()
      else queue.push(start)
    })
  }

  async function readMeta(id) {
    if (!valid(id)) return undefined
    try { return JSON.parse(await readFile(metaPath(id), 'utf8')) } catch { return undefined }
  }

  async function cached(id, key) {
    try { return await readFile(fileOf(id, key)) } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
  }

  /** Write the cover (and meta) for this source, then drop covers of earlier sources of the same id. */
  async function put(id, fingerprint, jpeg, meta) {
    if (!valid(id)) throw new Error('封面编号无效。')
    const key = fingerprintKey(fingerprint)
    await writeFileAtomic(fileOf(id, key), jpeg, { mode: 0o600 })
    if (meta) await writeFileAtomic(metaPath(id), JSON.stringify({ fingerprint: key, ...meta }), { mode: 0o600 })
    for (const name of await readdir(directory).catch(() => [])) {
      if (name.startsWith(`${id}.`) && name.endsWith('.jpg') && name !== `${id}.${key}.jpg`) await rm(join(directory, name), { force: true }).catch(() => undefined)
    }
    failed.delete(id)
  }

  return {
    directory,
    put,
    /** Whether any cover of this id is kept (whatever its source): imported books whose original file is gone. */
    has(id) {
      if (!valid(id) || !existsSync(directory)) return false
      try { return readdirSync(directory).some((name) => name.startsWith(`${id}.`) && name.endsWith('.jpg')) } catch { return false }
    },
    /** The kept cover of this id, whatever its source (imported books: the source is not kept). */
    async any(id) {
      if (!valid(id)) return undefined
      const name = (await readdir(directory).catch(() => [])).find((entry) => entry.startsWith(`${id}.`) && entry.endsWith('.jpg'))
      return name ? readFile(join(directory, name)).catch(() => undefined) : undefined
    },
    meta: readMeta,
    async setMeta(id, meta) {
      if (!valid(id)) throw new Error('封面编号无效。')
      const fingerprint = (await readMeta(id))?.fingerprint
      await writeFileAtomic(metaPath(id), JSON.stringify({ ...(fingerprint ? { fingerprint } : {}), ...meta }), { mode: 0o600 })
    },
    async get(id, { fingerprint, make }) {
      if (!valid(id)) return undefined
      const key = fingerprintKey(fingerprint)
      const hit = await cached(id, key)
      if (hit) return hit
      if (failed.get(id) === key) return undefined
      const pendingKey = `${id}\0${key}`
      if (!making.has(pendingKey)) {
        const pending = slot(async () => {
          // Another request may have finished it while this one waited for a slot.
          const ready = await cached(id, key)
          if (ready) return ready
          const made = await make()
          if (!made?.jpeg?.length) throw new Error('没有做出封面。')
          await put(id, fingerprint, made.jpeg, made.meta)
          return made.jpeg
        }).catch(() => { failed.set(id, key); return undefined }).finally(() => making.delete(pendingKey))
        making.set(pendingKey, pending)
      }
      return making.get(pendingKey)
    },
  }
}
