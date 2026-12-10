export * from '../../server/listeningQuestions.mjs'
export * from '../../server/blindListening.mjs'
export * from '../../server/listening.mjs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listeningQuestions as generate } from '../../server/listeningQuestions.mjs'
import { fixtureCandidates, guessProvider, response } from '../listening-v2/fixture.mjs'
const log = (kind) => appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind }) + '\n')
export const listeningQuestions = (input, options) => generate(input, { ...options,
  provider: { complete: async () => { await log('draft'); return response({ ...fixtureCandidates(), points: [] }) } },
  guessProvider: { complete: async (...args) => { await log('blind'); return guessProvider.complete(...args) } } })
export const nextBlindListening = async () => { throw new Error('11c 夹具只用自编课本音轨') }
export const fetchRfiTranscript = async () => { throw new Error('11c 夹具不读取外部原文') }
