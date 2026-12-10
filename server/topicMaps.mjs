import { readFile } from 'node:fs/promises'
import { safePath } from './textbooks/paths.mjs'
import topics from '../content/grammar/topics.json' with { type: 'json' }
import { validateTopicMap } from '../src/learn/grammarTopics.mjs'
const warned = new Set()

/** A bad or stale mapping disables the whole source's rotation, never its exercises. */
export async function readTopicMap(root, options, warn = console.warn) {
  try {
    const value = JSON.parse(await readFile(await safePath(root, 'topic-map.json'), 'utf8'))
    const result = validateTopicMap(value, { ...options, topics })
    warned.delete(root)
    return result
  } catch (error) {
    if (error.code === 'ENOENT') warned.delete(root)
    else if (!warned.has(root)) {
      warn(`题型轮换：${options.source}${options.bookId ? `/${options.bookId}` : ''} 映射无效或来源哈希不符，整份停用。`)
      warned.add(root)
    }
    return new Map()
  }
}
