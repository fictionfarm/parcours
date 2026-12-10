// Édito files are not imported into 书库 and not sent to AI 整理: Édito has its own pages, so a second copy in 书库
// would only duplicate it. The check is by file, not by text: there is no comparison of what is sent to a model
// (用户 2026-12-06 定：去掉按内容拦截；Édito 页面里本来就不提供 AI 功能).
//
// A file whose name (accents removed, any case) contains « edito », or whose sha256 equals any file under Édito's
// folder (bundled library `edito/` and the local archive), is refused. Only Édito files of the same size are hashed;
// hashes are cached by path, size and mtime.
//
// Nothing here reads a file a request names: every path comes from the content-library configuration.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { existingBundledPath } from './contentLibrary.mjs'
import { APP_SUPPORT_EDITO_ROOT } from './edito.mjs'

export const EDITO_FILE_REFUSED = 'Édito 有自己的入口，不需要导入书库，也不用 AI 整理。'

export class EditoRefusedError extends Error {
  constructor(message = EDITO_FILE_REFUSED, code = 'edito') { super(message); this.statusCode = 400; this.code = code }
}

/** Whether the file name says Édito (accents removed, any case). « editor… » (éditorial, editor) is another word. */
export function editoFileName(fileName) {
  return /edito(?!r)/u.test(String(fileName ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase())
}

/** Édito's folders: the configured root, the bundled library's `edito/` and the local archive. */
export function defaultEditoRoots(env = process.env) {
  return [env.PARCOURS_LIBRARY_ROOT, existingBundledPath('edito', env), APP_SUPPORT_EDITO_ROOT].filter(Boolean)
}

const MAX_DEPTH = 5

/** `editoRoots()` lists Édito's folders. Tests pass temporary ones; nothing is read until a check runs. */
export function createEditoGuard({ editoRoots = () => defaultEditoRoots() } = {}) {
  const hashCache = new Map() // path → { stamp, sha256 }

  async function sha256(path) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex')
  }

  /** Plain files under Édito's folders with this size; links are not followed. */
  function sameSize(size) {
    const found = []
    const walk = (directory, depth) => {
      let entries
      try { entries = readdirSync(directory, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        const path = join(directory, entry.name)
        if (entry.isDirectory() && depth < MAX_DEPTH) walk(path, depth + 1)
        else if (entry.isFile()) {
          try { const info = lstatSync(path); if (info.size === size) found.push({ path, info }) } catch { /* gone meanwhile */ }
        }
      }
    }
    for (const root of new Set((editoRoots() ?? []).map((path) => resolve(path)))) if (existsSync(root)) walk(root, 0)
    return found
  }

  return {
    /** The sha256 of `bytes` when it equals an Édito file's, else undefined. */
    async matchesFile(bytes) {
      const size = bytes.byteLength
      const candidates = sameSize(size)
      if (!candidates.length) return undefined
      const digest = createHash('sha256').update(bytes).digest('hex')
      for (const { path, info } of candidates) {
        const stamp = `${info.size}:${info.mtimeMs}`
        let cached = hashCache.get(path)
        if (cached?.stamp !== stamp) {
          try { cached = { stamp, sha256: await sha256(path) } } catch { continue }
          hashCache.set(path, cached)
        }
        if (cached.sha256 === digest) return digest
      }
      return undefined
    },
    /** Whether a stored sha256 (and size) is one of Édito's files. */
    async matchesDigest(digest, size) {
      if (typeof digest !== 'string' || !Number.isInteger(size)) return false
      for (const { path, info } of sameSize(size)) {
        const stamp = `${info.size}:${info.mtimeMs}`
        let cached = hashCache.get(path)
        if (cached?.stamp !== stamp) {
          try { cached = { stamp, sha256: await sha256(path) } } catch { continue }
          hashCache.set(path, cached)
        }
        if (cached.sha256 === digest) return true
      }
      return false
    },
    /** Import: refuses by file name or by content. */
    async checkFile(fileName, bytes) {
      if (editoFileName(fileName)) throw new EditoRefusedError()
      if (bytes && await this.matchesFile(bytes)) throw new EditoRefusedError()
    },
    /**
     * AI 整理: the book's file name and title, the sha256 recorded at import (books imported before this check
     * have none) and, for a scanned PDF still being read, the kept source.
     */
    async checkBook(record, { sourcePdf } = {}) {
      if (editoFileName(record?.source?.fileName) || editoFileName(record?.title)) throw new EditoRefusedError()
      if (record?.source?.sha256 && await this.matchesDigest(record.source.sha256, record.source.bytes)) throw new EditoRefusedError()
      if (sourcePdf && existsSync(sourcePdf)) {
        let bytes
        try { bytes = readFileSync(sourcePdf) } catch { bytes = undefined }
        if (bytes && await this.matchesFile(bytes)) throw new EditoRefusedError()
      }
    },
  }
}
