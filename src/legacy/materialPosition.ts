import type { MaterialLesson, MaterialStudy } from '@/types/materialLesson'

export function restoreMaterialPosition(lesson: MaterialLesson, loaded: MaterialStudy) {
  const savedPosition = loaded.readingPosition
  const positionStep = lesson.steps.find((item) => item.id === savedPosition?.stepId)
  const restoredPosition = savedPosition && positionStep?.blockIds.includes(savedPosition.blockId)
    && Number.isSafeInteger(savedPosition.page) && savedPosition.page >= 0
    && (savedPosition.questionId === undefined || positionStep.questions?.some((item) => item.id === savedPosition.questionId)) ? savedPosition : undefined
  const restoredPhrase = lesson.phrases.find((item) => item.id === loaded.phraseId)?.id ?? lesson.phrases[0]?.id
  return { readingPosition: restoredPosition, phraseId: restoredPhrase }
}
