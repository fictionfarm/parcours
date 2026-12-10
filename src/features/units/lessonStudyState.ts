import type { LessonContent } from '@/data/lessonContent'
import type { LessonStudyState } from '@/types/lessonStudy'
export type { LessonStudyState } from '@/types/lessonStudy'

export function initialLessonStudyState(lesson: LessonContent): LessonStudyState {
  return { revision: JSON.stringify(lesson), phase: 0, point: 0, detail: 0, activityIndex: 0,
    sourceStart: 0, expanded: false, answers: {}, checked: {} }
}

/** A changed lesson must not reuse an old answer or its previous correctness. */
export function acceptsLessonStudyState(value: unknown, lesson: LessonContent): value is LessonStudyState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const state = value as Record<string, unknown>
  const index = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
  const ids = new Set(lesson.activities.map((activity) => activity.id))
  const entries = (value: unknown, type: 'string' | 'boolean') => typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.entries(value).every(([id, item]) => ids.has(id) && typeof item === type)
  return state.revision === JSON.stringify(lesson)
    && index(state.phase, 0, 2) && index(state.point, -1, lesson.explanations.length - 1)
    && index(state.detail, 0, 2) && index(state.activityIndex, 0, lesson.activities.length)
    && index(state.sourceStart, 0, lesson.sentences.length - 1)
    && (state.selectedId === undefined || lesson.sentences.some((sentence) => sentence.id === state.selectedId))
    && typeof state.expanded === 'boolean' && entries(state.answers, 'string') && entries(state.checked, 'boolean')
    && Object.entries(state.checked as Record<string, boolean>).every(([id, checked]) => !checked || Boolean((state.answers as Record<string, string>)[id]?.trim()))
}

export function hasLessonStudyWork(study: LessonStudyState) {
  return study.phase > 0 || study.point > 0 || study.sourceStart > 0 || Boolean(study.selectedId)
    || study.expanded || Object.values(study.answers).some((answer) => answer.trim())
}

export function lessonStudyPositionLabel(study: LessonStudyState, lesson: LessonContent) {
  if (study.phase === 0) return `原文第 ${study.sourceStart + 1} 句`
  if (study.phase === 1) return study.point >= 0 ? `结构 ${study.point + 1} / ${lesson.explanations.length}` : '原文讲解'
  return study.activityIndex < lesson.activities.length
    ? `引导活动 ${study.activityIndex + 1} / ${lesson.activities.length}` : '写作迁移'
}
