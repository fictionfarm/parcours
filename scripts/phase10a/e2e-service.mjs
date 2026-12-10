import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTasksService as create } from '../../server/tasks.mjs'
import { taskQuestionProvider, taskCheckProvider, taskMarkConnection, taskFixtureArticle } from './fixture.mjs'
const log = async (kind, model) => appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind, model }) + '\n')
const wrap = (connection, kind) => ({ complete: async (request, ...rest) => { await log(kind, request.model); return connection.complete(request, ...rest) } })
export function createTasksService(options) {
  return create({ ...options, catalogue: { literatureRoot: join(options.content, 'literature'), magazineIndex: taskFixtureArticle },
    materialOptions: { provider: wrap(taskQuestionProvider, 'questions'), checkProvider: wrap(taskCheckProvider, 'check') },
    correctionOptions: { connection: wrap(taskMarkConnection, 'mark') } })
}
