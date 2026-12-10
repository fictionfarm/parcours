import type { CodexReasoningEffort } from '../../server/codexPreferences.mjs'
import type { ExerciseSet } from './domain'

export interface PracticeGenerationRequest {
  contextKey: string
  unitId: string
  taskId?: string
  scope: 'unit' | 'level'
  count: number
  mode: 'ai' | 'local'
  sourceText: string
  focusErrorIds: string[]
  includeNotDue: boolean
  reasoningEffort: CodexReasoningEffort
}
export interface PracticeGenerationRecord {
  version: 1
  id: string
  request: PracticeGenerationRequest
  status: 'running' | 'interrupted' | 'cancelled' | 'failed' | 'saving' | 'save-failed' | 'saved'
  message: string
  candidate?: ExerciseSet
  resultSetId?: string
  sourceNotice?: string
  createdAt: string
  updatedAt: string
}
