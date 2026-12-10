import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTasksService as create } from '../../server/tasks.mjs'
import { synthesisIndex, synthesisMainline, synthesisLoader, synthesisConnection, taskQuestionProvider, taskCheckProvider } from './fixture.mjs'
const wrap = (connection, kind) => ({ complete: async (request, ...rest) => {
  await appendFile(join(process.env.PARCOURS_TASK_EVIDENCE, 'model-calls.jsonl'), JSON.stringify({ kind, model: request.model }) + '\n')
  return connection.complete(request, ...rest)
} })
export function createTasksService(options) {
  return create({ ...options, mainline: synthesisMainline(options.content, options.directory),
    catalogue: { literatureRoot: join(options.content, 'literature'), magazineIndex: synthesisIndex },
    materialOptions: { loadMaterial: synthesisLoader(options.content), provider: wrap(taskQuestionProvider, 'questions'), checkProvider: wrap(taskCheckProvider, 'check') },
    correctionOptions: { connection: wrap(synthesisConnection, 'mark') } })
}
