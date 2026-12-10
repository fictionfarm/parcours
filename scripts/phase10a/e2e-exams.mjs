import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createExamRoutes as routes } from '../../server/exams/index.mjs'
import { createExamStore } from '../../server/exams/store.mjs'
import { taskExamConnection } from './fixture.mjs'
export function createExamRoutes() {
  const content = process.env.PARCOURS_CONTENT_DIR, directory = process.env.PARCOURS_LEARN_DIR
  const connection = { complete: async (request, ...rest) => {
    await appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind: 'exam', model: request.model }) + '\n')
    return taskExamConnection.complete(request, ...rest)
  } }
  return routes({ content, store: createExamStore({ content, directory, aiOptions: { connection } }) })
}
