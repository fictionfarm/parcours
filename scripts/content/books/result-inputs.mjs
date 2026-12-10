import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { noSymlinks, readJson } from './storage.mjs'

/** Explicit read-only result roots; never fall back to a stale copy in another root. */
export async function readResultBatches(roots, book) {
  const found = new Map()
  for (const root of roots) {
    const directory = join(resolve(root), 'books', '.blind-check', book)
    await noSymlinks(directory, { missing: true })
    // A book introduced later has no directory in the older read-only roots.
    const entries = await readdir(directory, { withFileTypes: true }).catch((e) => { if (e.code === 'ENOENT') return []; throw e })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) throw new Error('结果目录不能含符号链接')
      if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{1,50}$/u.test(entry.name)) continue
      const state = await readJson(join(directory, entry.name, 'blind-check.json'))
      if (state.book !== book || state.batch !== entry.name || !Array.isArray(state.results) || !Array.isArray(state.sampling?.selected)) throw new Error('盲做结果书号、批次或结构不符')
      const previous = found.get(state.batch)
      if (previous && JSON.stringify(previous) !== JSON.stringify(state)) throw new Error(`同名批次有不同结果：${book}/${state.batch}`)
      found.set(state.batch, state)
    }
  }
  return [...found.values()]
}
