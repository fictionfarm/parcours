import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import type { LessonContent } from '@/data/lessonContent'
import { flushLessonStudyWrites, loadLessonStudy, saveLessonStudy } from '@/lib/lessonStudyPersistence'
import { acceptsLessonStudyState, hasLessonStudyWork, initialLessonStudyState } from '../features/units/lessonStudyState'
import type { LessonStudyState } from '@/types/lessonStudy'

export function useLessonStudy(lesson: LessonContent) {
  const [study, setStudy] = useState(() => initialLessonStudyState(lesson))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const live = useRef(false)
  const ready = useRef(false)
  const draft = useRef(study)
  const editRevision = useRef(0)

  useEffect(() => {
    live.current = true
    ready.current = false
    let current = true
    const load = async () => {
      const saved = await loadLessonStudy(lesson)
      if (!current) return
      let restored: LessonStudyState = saved ?? initialLessonStudyState(lesson)
      if (!saved) {
        // Migrate only the still-open window's matching draft; durable data wins.
        let cached: unknown
        try {
          cached = JSON.parse(sessionStorage.getItem(`parcours.lesson.ui.1.${lesson.unitId}`) ?? 'null')
        } catch { /* An absent or corrupt window cache must not block a clean lesson. */ }
        if (acceptsLessonStudyState(cached, lesson) && hasLessonStudyWork(cached)) restored = await saveLessonStudy(lesson, cached)
      }
      if (!current) return
      draft.current = restored
      setStudy(restored)
      setSaveStatus(saved || hasLessonStudyWork(restored) ? 'saved' : 'idle')
      setLoadError(false)
      setLoading(false)
      ready.current = true
    }
    void load().catch(() => { if (current) { setLoadError(true); setLoading(false) } })
    return () => { current = false; live.current = false; ready.current = false }
  }, [lesson, loadAttempt])

  const update = useCallback((next: SetStateAction<LessonStudyState>) => {
    if (!ready.current) return
    const previous = draft.current
    const resolved = typeof next === 'function' ? next(previous) : next
    if (JSON.stringify(previous) === JSON.stringify(resolved)) return
    draft.current = resolved
    setStudy(resolved)
    const revision = ++editRevision.current
    setSaveStatus('saving')
    void saveLessonStudy(lesson, resolved).then(() => {
      if (live.current && revision === editRevision.current) setSaveStatus('saved')
    }).catch(() => {
      if (live.current && revision === editRevision.current) setSaveStatus('error')
    })
  }, [lesson])

  const retrySave = async () => {
    const revision = editRevision.current
    setSaveStatus('saving')
    try {
      await flushLessonStudyWrites()
      await saveLessonStudy(lesson, draft.current)
      if (live.current && revision === editRevision.current) setSaveStatus('saved')
    } catch { if (live.current && revision === editRevision.current) setSaveStatus('error') }
  }
  const retryLoad = () => { setLoadError(false); setLoading(true); setLoadAttempt((attempt) => attempt + 1) }
  return { study, update, loading, loadError, saveStatus, retryLoad, retrySave }
}
