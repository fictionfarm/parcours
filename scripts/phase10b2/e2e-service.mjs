import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTasksService as create } from '../../server/tasks.mjs'
import { taskQuestionProvider, taskCheckProvider, taskMarkConnection, taskFixtureArticle } from '../phase10a/fixture.mjs'
const wrap = (connection, kind) => ({ complete: async (request, ...rest) => {
  // Only authored fixture payloads, in the guarded temp evidence directory.
  await appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind, model: request.model, payload: JSON.parse(request.messages[1].content) }) + '\n')
  return connection.complete(request, ...rest)
} })
export function createTasksService(options) {
  return create({ ...options, catalogue: { literatureRoot: join(options.content, 'literature'), magazineIndex: taskFixtureArticle },
    materialOptions: { provider: wrap(taskQuestionProvider, 'questions'), checkProvider: wrap(taskCheckProvider, 'check') },
    correctionOptions: { connection: wrap(taskMarkConnection, 'mark') } })
}
