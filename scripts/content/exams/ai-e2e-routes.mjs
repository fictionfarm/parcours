import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'
import { createExamRoutes as routes } from '../../../server/exams/index.mjs'
import { createExamStore } from '../../../server/exams/store.mjs'

// Never permit this test transport to write a trial/user profile.
const root = await realpath(tmpdir())
for (const value of [process.env.PARCOURS_CONTENT_DIR, process.env.PARCOURS_LEARN_DIR]) {
  if (!value || !(await realpath(value)).startsWith(root + sep)) throw new Error('夹具内容库和学习目录必须位于系统临时目录')
}
const failed = new Set()
const connection = { complete: async ({ model, messages }) => {
  const input = JSON.parse(messages.find((m) => m.role === 'user').content)
  const text = JSON.stringify(input.responses)
  if (text.includes('fixture-network-once') && !failed.has(text)) { failed.add(text); throw new Error('test-only failure') }
  let output
  if (text.includes('fixture-invalid-format')) output = { invalid: true }
  else if (typeof input.responses === 'string') output = {
    coverage: { coveredZh: ['已经介绍自编物品。'], missingZh: ['还可以解释用途。'] }, structureZh: '介绍后补用途，最后总结。',
    improvements: [1, 2, 3].map((i) => ({ adviceZh: `增加具体内容 ${i}。`, exampleFr: `Voici une idée inventée ${i}.` })),
  }
  else output = { exercises: input.items.map((item) => ({ itemId: item.itemId, exercise: item.exercise, maxPoints: item.points,
    criteria: [{ nameFr: 'Clarté inventée', nameZh: '自编清晰度', maxPoints: item.points / 2, points: model === 'deepseek-flash' ? 3 : 2.5, reasonZh: '开场清楚，可以再加细节。' },
      { nameFr: 'Détails inventés', nameZh: '自编细节', maxPoints: item.points / 2 - 1, points: 2, reasonZh: '细节还可以更具体。' },
      { nameFr: 'Cohérence inventée', nameZh: '自编连贯', maxPoints: 1, points: 0, reasonZh: '句子之间缺少连接。' }], adviceZh: '补充一个具体例子。',
  })) }
  return { choices: [{ message: { content: JSON.stringify(output) } }] }
} }
export function createExamRoutes() {
  const store = createExamStore({ content: process.env.PARCOURS_CONTENT_DIR, directory: process.env.PARCOURS_LEARN_DIR, aiOptions: { connection },
    transcribe: async () => ({ text: 'Bonjour, voici mon objet inventé.', modelId: 'whisper-authored-fixture', truncated: false }),
  })
  return routes({ content: process.env.PARCOURS_CONTENT_DIR, store })
}
