// The content library's ready-made questions (exercise-book chapters, ac-fle pages) under the grammar
// points of 练习. They are read unit by unit through the same reviewed routes as a unit's exercises, so
// every gate there (blind check, unit approval, placement, OCR hold-backs) still applies; this file only
// says which grammar point lists them (content/grammar/library-map.json).
import { useEffect, useState } from 'react'
import libraryMap from '../../../content/grammar/library-map.json'
import { SYLLABI, unitExerciseRegistry, unitSyllabus } from '@/learn/unitExercises.mjs'
import { levelOf } from '@/learn/unitSteps.mjs'
import { acfleCache, prefetchAcfle } from './acfle'
import { booksCache, prefetchBooks } from './books'
import type { BankItem } from './types'

const FAMILIES = libraryMap.families as Record<string, string>
const UNITS: [string, string][] = (SYLLABI as { book: string; units: Record<string, unknown> }[]).flatMap((syllabus) => Object.keys(syllabus.units).map((unit): [string, string] => [syllabus.book, unit]))

/** The grammar point of a content-library item, or undefined when its family is not listed. */
export const libraryPoint = (item: Pick<BankItem, 'family' | 'point'>, families = FAMILIES): string | undefined => families[item.family ?? item.point]

/** Listed items of the loaded units, each once, tagged with its practice point. */
export function libraryPracticeItems(families = FAMILIES): BankItem[] {
  const items = new Map<string, BankItem>()
  for (const [book, unit] of UNITS) {
    const level = levelOf(book)
    for (const item of unitExerciseRegistry.items({ book, unit, level, syllabus: unitSyllabus(book, unit) }) as BankItem[]) {
      const point = libraryPoint(item, families)
      if (point && item.status !== 'held' && !items.has(item.id)) items.set(item.id, { ...item, practicePoint: point })
    }
  }
  return [...items.values()]
}

let loaded: Promise<void> | undefined
const complete = () => UNITS.every(([book, unit]) => acfleCache.has(book, unit) && booksCache.has(book, unit))
/** Reads every unit's library questions once. A unit that cannot be read leaves its questions out; the rest still load. */
export function prefetchLibrary(): Promise<void> {
  loaded ??= Promise.all(UNITS.flatMap(([book, unit]) => [prefetchAcfle(book, unit).catch(() => undefined), prefetchBooks(book, unit).catch(() => undefined)])).then(() => undefined)
  return loaded
}

/** `{ ready, items }`: `ready` once every unit was asked for; the listed questions read so far. */
export function useLibraryItems(): { ready: boolean; items: BankItem[] } {
  const [ready, setReady] = useState(complete)
  useEffect(() => {
    if (ready) return
    let live = true
    void prefetchLibrary().then(() => { if (live) setReady(true) })
    return () => { live = false }
  }, [ready])
  return { ready, items: ready ? libraryPracticeItems() : [] }
}
