import { useContext, useEffect, useState, type RefObject } from 'react'
import { createFreeReadingLog, observeFreeReading } from '../learn/freeReading'
import type { LiteratureText } from '../learn/reading'
import { ReadingLookupsContext } from '../learn/readingLookups'
import { useRecords } from '../learn/recordsContext'

/** `page` changes when a paged reader shows other paragraphs: observation starts again on them. */
export function useFreeReading(doc: LiteratureText, enabled: boolean, article: RefObject<HTMLElement | null>, page = 0) {
  const { recordReading, registerBeforeFlush } = useRecords()
  const tracker = useContext(ReadingLookupsContext)
  const [log] = useState(() => createFreeReadingLog(doc, recordReading))
  useEffect(() => {
    const root = article.current?.closest<HTMLElement>('.reader-main') ?? document.getElementById('main-content')
    if (!enabled || !root || !article.current) return
    const stop = observeFreeReading(root, article.current, log.read)
    const unsubscribe = tracker?.subscribe(log.lookup)
    const unregister = registerBeforeFlush?.(log.save)
    const save = () => { void log.save().catch(() => undefined) } // The record provider retains failed writes for retry.
    window.addEventListener('pagehide', save)
    return () => {
      stop()
      unsubscribe?.()
      unregister?.()
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [enabled, article, tracker, registerBeforeFlush, log, page])
}
