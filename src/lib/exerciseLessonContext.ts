import { lessonContentFor } from '@/data/lessonContent'
import type { PracticeScope } from '@/lib/adaptivePractice'
import type { StudyUnit } from '@/types/domain'

// Only the authored lesson already available in the course UI. This does not
// load private materials or attach the learner's answers and study history.
export function exerciseLessonContextFor(unit: StudyUnit, scope: PracticeScope = 'unit') {
  if (scope !== 'unit' || unit.kind !== 'grammar') return undefined
  const lesson = lessonContentFor(unit.id)
  if (!lesson) return undefined
  const { unitId, title, attribution, observation, sentences, explanations } = lesson
  return { unitId, title, attribution, observation, sentences, explanations }
}
