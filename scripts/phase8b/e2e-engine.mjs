import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { materialQuestions as generateQuestions, submitMaterialAttempt as submit } from '../../server/materialQuestions.mjs'
import { materialPrompts as generatePrompts } from '../../server/materialPrompts.mjs'
export { readMaterialPrompt } from '../../server/materialPrompts.mjs'
import { fixtureCandidates, response } from '../../tests/fixtures/materialQuestions.mjs'
import { loadPhase8bMaterial, promptFixture } from '../../tests/fixtures/materialPrompts.mjs'
const log = async (stage) => appendFile(join(process.env.PARCOURS_MATERIAL_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ stage }) + '\n')
const questionProvider = { complete: async ({ messages }, signal) => {
  await log('questions-codex'); await setTimeout(150, undefined, { signal })
  return response(fixtureCandidates(JSON.parse(messages[1].content).level))
} }
const promptProvider = { complete: async (_request, signal) => {
  await log('prompts-codex'); await setTimeout(150, undefined, { signal }); return response(promptFixture())
} }
const checkProvider = { complete: async ({ messages }, signal) => {
  const data = JSON.parse(messages[1].content)
  await log(data.text ? 'answer-check' : 'blind-check'); await setTimeout(150, undefined, { signal })
  return response({ answers: data.questions.map(() => data.text ? 0 : 1) })
} }
export const materialQuestions = (payload, options) => generateQuestions(payload, { ...options, loadMaterial: loadPhase8bMaterial, provider: questionProvider, checkProvider })
export const materialPrompts = (payload, options) => generatePrompts(payload, { ...options, loadMaterial: loadPhase8bMaterial, provider: promptProvider })
export const submitMaterialAttempt = (payload, options) => submit(payload, { ...options, loadMaterial: loadPhase8bMaterial })
