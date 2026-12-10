import { fetchJson } from '../api'
import { requestMaterialResult } from '../materials/questionsStream'
import type { TaskChecks, TaskChoice, TaskDraft, TaskDraftSource, TaskMark, TaskOverview, TaskView } from './types'
const post = <T,>(action: string, input: unknown, signal?: AbortSignal) => fetchJson<T>(`/api/learn/tasks/${action}`, { method: 'POST', body: JSON.stringify(input), signal })
export const tasksApi = {
  overview: (signal?: AbortSignal) => fetchJson<TaskOverview>('/api/learn/tasks', { signal }),
  open: (ladderId: string, rung: number, signal?: AbortSignal) => post<TaskView | { reason: string }>('open', { ladderId, rung }, signal),
  replace: (taskId: string, materialIndex?: number | 'both') => post<TaskView | { reason: string; canSwitchToListening?: boolean }>('replace', { taskId, reason: 'choose-another', materialIndex }),
  switchLine: (taskId: string) => post<TaskView | { reason: string }>('switchLine', { taskId }),
  switchForm: (taskId: string) => post<TaskView>('switchForm', { taskId }),
  listening: (taskId: string) => post<{ message: string; passed: boolean }>('listening', { taskId }),
  answered: (taskId: string, attemptId: string, materialIndex?: number) => post<{ message: string; passed: boolean }>('answered', { taskId, attemptId, materialIndex }),
  check: (taskId: string, text: string, signal?: AbortSignal) => post<TaskChecks>('check', { taskId, text }, signal),
  draft: (taskId: string, text: string, source: TaskDraftSource = { source: 'written' }) => post<TaskDraft>('draft', { taskId, text, ...source }),
  // `redo` asks for a second opinion; the server picks the service saved in 设置 › AI 服务.
  mark: (taskId: string, redo: boolean, signal?: AbortSignal) => requestMaterialResult<TaskMark>(redo ? '/api/learn/tasks/mark-redo' : '/api/learn/tasks/mark', { taskId }, false, signal),
  self: (taskId: string, version: number, points: number[]) => post<TaskMark>('self', { taskId, version, points }),
  choice: (taskId: string, markId: string, index: number, accepted: boolean) => post<TaskChoice>('choice', { taskId, markId, index, accepted }),
  exam: (taskId: string, retry = false) => post<{ href: string }>('exam', { taskId, retry }),
}
