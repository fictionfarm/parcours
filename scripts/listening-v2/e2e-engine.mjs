export * from '../../server/listening.mjs'
export * from '../../server/blindListening.mjs'
export * from '../../server/listeningRetell.mjs'
export * from '../../server/listeningQuestions.mjs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { listeningQuestions as generate } from '../../server/listeningQuestions.mjs'
import { listeningRetell as compare } from '../../server/listeningRetell.mjs'
import { nextBlindListening as next } from '../../server/blindListening.mjs'
import { transcript, fixtureInput, provider, guessProvider, retellConnection } from './fixture.mjs'
const log = (stage) => appendFile(join(process.env.PARCOURS_LISTENING_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ stage }) + '\n')
const instrument = (connection, stage, delay = 150) => ({ complete: async (...args) => { await log(stage); await setTimeout(delay); return connection.complete(...args) } })
export const listeningQuestions = (payload, options) => generate(payload, { ...options, provider: instrument(provider, 'draft', payload.fixtureSlow ? 12_000 : 150), guessProvider: instrument(guessProvider, 'blind'), fetchTranscript: async () => transcript })
const failedOnce = new Set()
export const listeningRetell = async (payload, options) => {
  if (payload.text.startsWith('Reprise.') && !failedOnce.has(payload.text)) { failedOnce.add(payload.text); throw Object.assign(new Error('自编反馈暂时失败，请重试。'), { statusCode: 502 }) }
  return compare(payload, { ...options, connection: instrument(retellConnection, 'retell') })
}
export const nextBlindListening = (records, sourceId) => next(records, sourceId ?? 'rfi-un-mot', {
  fetchTranscript: async () => transcript,
  fetchFeed: async (source) => [{ ...fixtureInput(source.id, `episode-${records.length}`), id: fixtureInput(source.id, `episode-${records.length}`).episodeId,
    audioUrl: '/__listening-v2.wav', publishedAt: '2026-11-05', duration: '00:01' }],
})
export const fetchRfiTranscript = async () => transcript
