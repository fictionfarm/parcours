import { join } from 'node:path'
import { TRANSCRIPTION_SEGMENTATION } from '../../../server/transcription.mjs'
import { jsonFile, writeJson, noSymlinks } from './files.mjs'
export { TRANSCRIPTION_SEGMENTATION }
export async function cachedTranscription({ cache, kind, key, model, segmentation = TRANSCRIPTION_SEGMENTATION, transcribe }) {
  if (!/^[\w-]+$/u.test(segmentation)) throw new Error('转写分块版本无效')
  const path = join(cache, kind, `${key}-${model}-${segmentation}.json`)
  await noSymlinks(path, { missing: true })
  let result
  try { result = await jsonFile(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const cached = Boolean(result)
  result ??= await transcribe()
  if (segmentation !== 'legacy-v1' && result.segmentation !== segmentation) throw new Error(`转写分块版本不匹配：需要 ${segmentation}，实际 ${result.segmentation ?? '旧缓存'}`)
  if (typeof result.text !== 'string') throw new Error('转写没有 text 字段')
  if (!cached) await writeJson(path, result)
  return result
}
