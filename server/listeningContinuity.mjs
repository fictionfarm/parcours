import { createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { saveListeningCache } from './listeningMaterials.mjs'
import { listeningPreparationSeconds } from '../src/learn/listeningPreparation.mjs'
const queues = new Map()
export const listeningIdentity = (input) => input.textbook ? ['textbook', input.textbook, input.media] : ['programme', input.sourceId, input.episodeId]
export const identityKey = (input) => createHash('sha256').update(JSON.stringify(listeningIdentity(input))).digest('hex')
export async function preparationSamples(directory) {
  try {
    const value = JSON.parse(await readFile(join(directory, 'listening-preparation.json'), 'utf8'))
    return Array.isArray(value) ? value : []
  } catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return []; throw e }
}
export async function preparationEstimate(directory, effort) {
  return listeningPreparationSeconds(effort, await preparationSamples(directory))
}
export function recordPreparation(directory, sample) {
  const operation = (queues.get(directory) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const samples = await preparationSamples(directory)
    await mkdir(directory, { recursive: true })
    // Keep recent observations per effort, including length but no source text or identifiers.
    const next = [...samples.filter((s) => s.reasoningEffort !== sample.reasoningEffort),
      ...samples.filter((s) => s.reasoningEffort === sample.reasoningEffort).slice(-29), sample]
    await saveListeningCache(join(directory, 'listening-preparation.json'), next)
  })
  queues.set(directory, operation)
  return operation.finally(() => { if (queues.get(directory) === operation) queues.delete(directory) })
}

/** Keep only the already-selected playback metadata so this episode remains reachable after feed rotation. */
export async function rememberListeningMaterial(material, directory) {
  const folder = join(directory, 'listening-materials')
  await mkdir(folder, { recursive: true })
  await saveListeningCache(join(folder, `${identityKey({ sourceId: material.source.id, episodeId: material.episode.id })}.json`), material)
}
export async function recalledListeningMaterial(input, directory) {
  try { return JSON.parse(await readFile(join(directory, 'listening-materials', `${identityKey(input)}.json`), 'utf8')) }
  catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return undefined; throw e }
}
