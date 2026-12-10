import { afterEach, expect, it } from 'vitest'
import { clearStudyNavigationState } from './studyNavigationStorage'
afterEach(() => sessionStorage.clear())
it('discards unsaved writing buffers when an archive is replaced', () => {
  sessionStorage.setItem('parcours.writing.draft.old-project', '{"body":"ancien texte"}')
  sessionStorage.setItem('parcours.practice.1./practice/old', 'old set')
  sessionStorage.setItem('parcours.lesson.ui.1.grammar-week-21', '{"answers":{"old":"attendais"}}')
  sessionStorage.setItem('unrelated-window-state', 'keep')
  clearStudyNavigationState()
  expect(sessionStorage.getItem('parcours.writing.draft.old-project')).toBeNull()
  expect(sessionStorage.getItem('parcours.practice.1./practice/old')).toBeNull()
  expect(sessionStorage.getItem('parcours.lesson.ui.1.grammar-week-21')).toBeNull()
  expect(sessionStorage.getItem('unrelated-window-state')).toBe('keep')
})
