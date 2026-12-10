import { useEffect, useState, type ReactNode } from 'react'
import { TodayPlanContext, calculateTodayPlan } from '../learn/useTodayPlan'
import { useRecords } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import { mainlineApi } from '../api'
import type { Textbook } from '../textbook/types'
import { acfleContexts } from '@/learn/acfle.mjs'
import { acfleCache, prefetchAcfle } from '../learn/acfle'
import { booksCache, prefetchBooks } from '../learn/books'
import { importedReadingApi, LIBRARY_CHANGED, type ImportedReadingText, type LibraryBookTitle } from '../learn/reading'
import { useLibraryFocusRefresh } from '../learn/uploadedBooks'

export function TodayPlanProvider({ children }: { children: ReactNode }) {
  const { records, error } = useRecords()
  const [books, setBooks] = useState<Textbook[]>([])
  const [loaded, setLoaded] = useState(false)
  const [catalogueError, setCatalogueError] = useState<string>()
  const [exerciseState, setExerciseState] = useState<{ key: string; error?: string }>()
  const [retry, setRetry] = useState(0)
  const [today, setToday] = useState(() => localDate(new Date()))
  // Organised 书库 literature joins the reading rotation; if the list cannot be read, the bundled texts serve alone.
  // The full 书库 list only names books (我的 tells an unorganised book from a deleted one). Both are read again
  // whenever 书库 changes (LIBRARY_CHANGED); a session already started keeps its frozen tasks.
  const [imported, setImported] = useState<{ texts: ImportedReadingText[] }>()
  const [library, setLibrary] = useState<LibraryBookTitle[]>()
  const [libraryVersion, setLibraryVersion] = useState(0)
  // Books added or removed in Finder show when the window comes back (no polling).
  useLibraryFocusRefresh()
  useEffect(() => {
    const changed = () => setLibraryVersion((value) => value + 1)
    window.addEventListener(LIBRARY_CHANGED, changed)
    return () => window.removeEventListener(LIBRARY_CHANGED, changed)
  }, [])
  useEffect(() => {
    let live = true
    // The previous lists stay in use until the new ones arrive, so a refresh never unreadies the plan.
    void Promise.resolve().then(() => importedReadingApi.literature()).then((texts) => { if (live) setImported({ texts }) })
      .catch(() => { if (live) setImported((current) => current ?? { texts: [] }) })
    void Promise.resolve().then(() => importedReadingApi.library()).then((books) => { if (live) setLibrary(books) }).catch(() => undefined)
    return () => { live = false }
  }, [retry, libraryVersion])
  useEffect(() => {
    let live = true
    void mainlineApi.catalogue().then((value) => { if (live) { setBooks(value); setLoaded(true); setCatalogueError(undefined) } }).catch((reason: unknown) => { if (live) { setCatalogueError(reason instanceof Error ? reason.message : '主线教材读取失败。'); setLoaded(true) } })
    const timer = window.setInterval(() => setToday(localDate(new Date())), 30_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [retry])
  const hasRecords = Boolean(records)
  const contextKey = JSON.stringify(acfleContexts(books, records))
  useEffect(() => {
    if (!loaded || !hasRecords) return
    let live = true
    const contexts = JSON.parse(contextKey) as [string, string][]
    void Promise.all(contexts.flatMap(([book, unit]) => [prefetchAcfle(book, unit), prefetchBooks(book, unit)]))
      .then(() => { if (live) setExerciseState({ key: contextKey }) })
      .catch((reason: unknown) => { if (live) setExerciseState({ key: contextKey, error: reason instanceof Error ? reason.message : '本单元练习读取失败。' }) })
    return () => { live = false }
  }, [contextKey, loaded, hasRecords, retry])
  const exercisesReady = exerciseState?.key === contextKey && !exerciseState.error && acfleContexts(books, records).every(([book, unit]) => acfleCache.has(book, unit) && booksCache.has(book, unit))
  const ready = Boolean(records) && loaded && Boolean(exercisesReady) && !catalogueError && Boolean(imported)
  // No candidate can be frozen until the reviewed sources have loaded, including prior units.
  const plan = { ...calculateTodayPlan(ready ? records : undefined, today, books, imported?.texts), books, ready, importedLiterature: imported?.texts, libraryBooks: library,
    error: error ?? catalogueError ?? exerciseState?.error, retryContent: () => setRetry((value) => value + 1) }
  return <TodayPlanContext.Provider value={plan}>{children}</TodayPlanContext.Provider>
}
