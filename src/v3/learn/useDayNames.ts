import type { DayNames } from './daySummary'
import { readingTitle } from './reading'
import { SPEAKING_DOCUMENTS } from './speaking'
import { useTodayPlan } from './useTodayPlan'
import { pieceTitle } from './writing'

/** What the day summary calls a reading document, a piece of writing and a debate. */
export function useDayNames(): DayNames {
  const { importedLiterature, libraryBooks } = useTodayPlan()
  return {
    // A text no longer shipped with the app is not named by its internal id.
    reading: (docId) => { const title = readingTitle(docId, importedLiterature, libraryBooks); return title === docId ? '一篇文学阅读' : title },
    writing: pieceTitle,
    speaking: (id) => SPEAKING_DOCUMENTS.find((doc) => doc.id === id)?.titleFr ?? '口语陈述',
  }
}
