import { frenchSpeech } from '../api'
const cache = new Map<string, Promise<Blob[]>>()
/** The existing speech service accepts at most 500 characters per request. */
export function speechChunks(text: string) {
  const chunks: string[] = []
  let rest = text.trim()
  while (rest.length > 500) {
    const prefix = rest.slice(0, 501), sentence = [...prefix.matchAll(/[.!?;]\s+/gu)].at(-1)
    const end = sentence && sentence.index > 160 ? sentence.index + 1 : prefix.lastIndexOf(' ')
    if (end <= 0) throw new Error('朗读中有过长的连续文本，请先分句。')
    chunks.push(rest.slice(0, end).trim()); rest = rest.slice(end).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}
/** 设置 › 法语朗读 switched service: what was read by the other one is not replayed. */
export function clearSpeechCache() { cache.clear() }
/** Every caller is a button or menu item the learner clicked, so the request is on demand. */
export function cachedSpeech(text: string) {
  const key = text.trim()
  let request = cache.get(key)
  if (!request) {
    request = (async () => {
      const blobs: Blob[] = []
      for (const chunk of speechChunks(key)) blobs.push(await frenchSpeech(chunk, 1, undefined, true))
      return blobs
    })().catch((error: unknown) => { cache.delete(key); throw error })
    cache.set(key, request)
  }
  return request
}
