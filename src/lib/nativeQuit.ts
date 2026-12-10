import { flushMaterialStudyWrites } from '@/lib/materialStudy'
import { flushLessonStudyWrites } from '@/lib/lessonStudyPersistence'
import { flushPracticeDraftWrites } from '@/lib/practicePersistence'
import { flushErrorRetestDraftWrites } from '@/lib/errorRetestPersistence'
import { flushWritingDraftWrites } from '@/lib/writingDraftFlush'
import { interruptPracticeGenerations } from '@/lib/practiceGeneration'
import { isMacApp } from '@/lib/platform'
import { localSyncClient } from '@/sync/client'

export type QuitSaveResult = { status: 'saved' } | { status: 'failed'; stage: 'draft' | 'mirror' }

declare global {
  interface Window {
    __parcoursPrepareToQuit?: () => Promise<QuitSaveResult>
    __parcoursCancelQuit?: () => void
  }
}

let activeSave: Promise<QuitSaveResult> | undefined
let previousInert: boolean | undefined

function resumeEditing() {
  const root = document.getElementById('root')
  if (root && previousInert !== undefined) root.inert = previousInert
  previousInert = undefined
  activeSave = undefined
}

export function prepareToQuit(): Promise<QuitSaveResult> {
  if (activeSave) return activeSave
  const root = document.getElementById('root')
  if (root && previousInert === undefined) previousInert = root.inert ?? false
  if (root) root.inert = true
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  const save = (async (): Promise<QuitSaveResult> => {
    // Let the last input event's React effects enqueue their IndexedDB write.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    try { await Promise.all([interruptPracticeGenerations(), flushPracticeDraftWrites(), flushErrorRetestDraftWrites(), flushMaterialStudyWrites(), flushLessonStudyWrites(), flushWritingDraftWrites()]) } catch { return { status: 'failed', stage: 'draft' } }
    try { await localSyncClient.syncNow({ requireFresh: true }) } catch { return { status: 'failed', stage: 'mirror' } }
    return { status: 'saved' }
  })().finally(() => { if (activeSave === save) activeSave = undefined })
  activeSave = save
  return save
}

if (isMacApp) {
  window.__parcoursPrepareToQuit = prepareToQuit
  window.__parcoursCancelQuit = resumeEditing
}
