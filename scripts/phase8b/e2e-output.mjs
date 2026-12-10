export * from '../../server/writingCorrection.mjs'
export * from '../../server/speakingDebate.mjs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
const log = (value) => appendFile(join(process.env.PARCOURS_MATERIAL_EVIDENCE, 'output-calls.jsonl'), JSON.stringify(value) + '\n')
export async function correctWriting(payload) {
  await log({ kind: 'writing', ...payload })
  return { provider: 'deepseek', corrections: [], correctedText: payload.text, structure: {
    problematique: false, arguments: 1, exemples: true, connecteurs: [], conclusion: false, adviceZh: '自编批改结果。',
  } }
}
export async function speakingDebate(payload) {
  await log({ kind: 'speaking', ...payload })
  return { structure: { position: true, positionFr: 'Mon avis inventé.', arguments: [], conclusion: false, connecteurs: [], adviceZh: '自编分析结果。' },
    followUps: [{ questionFr: 'Pourquoi ?', whyZh: '说明理由。' }, { questionFr: 'Avec qui ?', whyZh: '说明人物。' }] }
}
