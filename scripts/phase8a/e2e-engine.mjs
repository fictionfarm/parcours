import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { materialQuestions as generate, submitMaterialAttempt as submit } from '../../server/materialQuestions.mjs'
import { fixtureCandidates, loadFixtureMaterial, response } from '../../tests/fixtures/materialQuestions.mjs'
const log = async (stage) => appendFile(join(process.env.PARCOURS_MATERIAL_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ stage }) + '\n')
const provider = { complete: async ({ messages }, signal) => {
  await log('codex'); await setTimeout(600, undefined, { signal })
  return response(fixtureCandidates(JSON.parse(messages[1].content).level))
} }
const checkProvider = { complete: async ({ messages }, signal) => {
  const data = JSON.parse(messages[1].content)
  await log(data.text ? 'answer-check' : 'blind-check'); await setTimeout(600, undefined, { signal })
  return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
} }
// Streamed bodies are not retained by Chromium, so progress stages go to their own evidence file.
const progress = (options) => async (event) => {
  options.onProgress?.(event)
  if (!options.cacheOnly) await appendFile(join(process.env.PARCOURS_MATERIAL_EVIDENCE, 'progress.jsonl'), JSON.stringify(event) + '\n')
}
export const materialQuestions = (payload, options) => generate(payload, { ...options, onProgress: progress(options), loadMaterial: loadFixtureMaterial, provider, checkProvider })
export const submitMaterialAttempt = (payload, options) => submit(payload, { ...options, loadMaterial: loadFixtureMaterial })
