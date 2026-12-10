import { existsSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { contentDirectory } from './contentStore.mjs'

/**
 * Two layers of learning content, read together:
 *
 * 1. The content library inside the self-use app (`Contents/Resources/ContentLibrary`, read-only,
 *    signed with the bundle). The Swift shell passes its path as PARCOURS_BUNDLED_CONTENT only when
 *    the bundle has one; dev servers, tests, demo and distributable builds never have it.
 * 2. The local archive (Application Support), where older profiles keep their content and where
 *    everything written at run time goes (AI-added material, refreshed indexes, caches).
 *
 * Reads try the library first and fall back to the local archive, so an archive without bundled
 * content keeps working. When both have the same item, the library wins. Nothing ever writes into
 * the library: every writer keeps using the local path it already had.
 *
 * Library layout (see « Parcours 内容库/README.md »):
 *   textbooks/ exams/ acfle/ books/      same shape as the local `content/` folder
 *   magazines/cahiers/articles.json      Cahiers du cinéma reading index
 *   magazines/cahiers/issues/            issue PDFs
 *   edito/                               Édito B2 PDFs, audio folders, student-transcripts.json
 *   personal/笔记/  personal/资料/        personal notes and other materials
 *   models/                              whisper models (GGUF)
 */
export const LIBRARY_PATHS = Object.freeze({
  cahiersArticles: ['magazines', 'cahiers', 'articles.json'],
  cahiersIssues: ['magazines', 'cahiers', 'issues'],
  edito: ['edito'],
  editoTranscripts: ['edito', 'student-transcripts.json'],
  personalNotes: ['personal', '笔记'],
  personalMaterials: ['personal', '资料'],
  models: ['models'],
})

/** The bundled library root, or undefined when this build has none. */
export function bundledContentRoot(env = process.env) {
  const value = env.PARCOURS_BUNDLED_CONTENT
  if (typeof value !== 'string' || !value || !isAbsolute(value)) return undefined
  try { return statSync(value).isDirectory() ? resolve(value) : undefined } catch { return undefined }
}

/** A path inside the bundled library (`LIBRARY_PATHS` key or parts), or undefined without one. */
export function bundledPath(key, env = process.env) {
  const root = bundledContentRoot(env)
  if (!root) return undefined
  const parts = typeof key === 'string' ? LIBRARY_PATHS[key] : key
  if (!parts) throw new Error(`未知的内容库路径：${key}`)
  return join(root, ...parts)
}

/** Like bundledPath, but only when the file or folder is really there. */
export function existingBundledPath(key, env = process.env) {
  const path = bundledPath(key, env)
  return path && existsSync(path) ? path : undefined
}

/**
 * The content roots in reading order: the library (when present and not the same folder), then the
 * local `content/` folder. `local` is the caller's content folder (tests pass their own).
 */
export function contentLayers(local = contentDirectory(), env = process.env) {
  const bundled = bundledContentRoot(env)
  const layers = bundled && resolve(bundled) !== resolve(local) ? [bundled, local] : [local]
  return layers
}

function isDirectory(path) {
  try { return statSync(path).isDirectory() } catch { return false }
}

/**
 * The `content/<section>` folder that holds a whole dataset (acfle, books): the first layer whose
 * section has `marker`, else the local one (so a missing dataset reports ENOENT as before).
 */
export function contentSectionRoot(local, section, marker = 'manifest.json', env = process.env) {
  for (const layer of contentLayers(local, env)) {
    if (existsSync(join(layer, section, marker))) return join(layer, section)
  }
  return join(local, section)
}

/**
 * The `content/<section>` folder that holds item `id` (textbooks, exams): the library when it has
 * the item, else the local folder. Callers keep their own path guards on what this returns.
 */
export function contentItemRoot(local, section, id, env = process.env) {
  if (typeof id === 'string' && id && !id.includes('/') && !id.includes('\\') && id !== '.' && id !== '..') {
    for (const layer of contentLayers(local, env)) {
      if (isDirectory(join(layer, section, id))) return join(layer, section)
    }
  }
  return join(local, section)
}

/**
 * Items of a per-item section across both layers, sorted by name; for the same name the library
 * wins. Returns `{ name, root }` where `root` is the section folder holding it.
 */
export function listContentItems(local, section, env = process.env) {
  const items = new Map()
  for (const layer of contentLayers(local, env)) {
    const root = join(layer, section)
    let entries
    try { entries = readdirSync(root, { withFileTypes: true }) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || items.has(entry.name)) continue
      items.set(entry.name, { name: entry.name, root })
    }
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

/** Whisper model folders in reading order: library first, then the local (writable) one. */
export function modelDirectories(local, env = process.env) {
  const bundled = existingBundledPath('models', env)
  return bundled && resolve(bundled) !== resolve(local) ? [bundled, local] : [local]
}
