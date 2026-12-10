export * from '../../server/listeningQuestions.mjs'
export * from '../../server/listening.mjs'
export * from '../../server/blindListening.mjs'
import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listeningCache, listeningText } from './fixture.mjs'
// The existing listening page and save endpoint run unchanged. Only remote/model work is replaced.
export async function listeningQuestions(_input, options) {
  await appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind: 'listening-questions' }) + '\n')
  await writeFile(join(options.directory, 'listening-questions', `${listeningCache.cacheKey}.json`), JSON.stringify(listeningCache))
  return listeningCache
}
export const fetchRfiTranscript = async () => listeningText
export const nextBlindListening = async () => { throw new Error('此场景只用自编课本音轨') }
