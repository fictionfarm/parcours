export interface LessonStudyState {
  revision: string
  phase: number
  point: number
  detail: number
  activityIndex: number
  sourceStart: number
  selectedId?: string
  expanded: boolean
  answers: Record<string, string>
  checked: Record<string, boolean>
}

/** A guided draft and reading position, separate from formal learning evidence. */
export interface LessonStudyRecord extends LessonStudyState {
  id: string
  version: 1
  unitId: string
  weekId: number
  createdAt: string
  updatedAt: string
}
