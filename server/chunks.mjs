import { readFile } from 'node:fs/promises'
import { safePath } from './textbooks/paths.mjs'
import { validateTextbookChunks, hintLeaksAnswer } from '../src/learn/chunks.mjs'
const warned = new Set()
export async function readChunks(root, options, warn = console.warn) {
  try {
    const value = JSON.parse(await readFile(await safePath(root, 'chunks.json'), 'utf8'))
    const chunks = validateTextbookChunks(value, options)
    warned.delete(root)
    return chunks.filter((chunk) => !hintLeaksAnswer(chunk))
  } catch (error) {
    if (error.code === 'ENOENT') warned.delete(root)
    else if (!warned.has(root)) {
      // Never include the content or the validation exception in warnings.
      warn(`语块回想：${options.bookId} 的 chunks.json 无效，整份停用。`)
      warned.add(root)
    }
    return []
  }
}
