import { createContext, useContext, useState, useSyncExternalStore, type SetStateAction } from 'react'
import { localDate } from '../learn/schedule'
import type { ListeningRecord } from '../learn/types'

/** Old records have no entry identity: do not guess from the programme or unit. */
export function latestDailyListening(records: ListeningRecord[], now = new Date()) {
  return records.filter((record) => record.dailyPractice === true && localDate(record.at) === localDate(now))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
}

export interface ListeningSlot<T> {
  value: T
  subscribe: (listener: () => void) => () => void
  get: () => T
  set: (value: SetStateAction<T>) => void
}
/** Scoped to one mounted App, never localStorage or the learning archive. */
export class ListeningDraft {
  private slots = new Map<string, unknown>()
  slot<T>(key: string, initial: T | (() => T)): ListeningSlot<T> {
    let slot = this.slots.get(key) as ListeningSlot<T> | undefined
    if (!slot) {
      const listeners = new Set<() => void>()
      const created: ListeningSlot<T> = {
        value: typeof initial === 'function' ? (initial as () => T)() : initial,
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
        get: () => created.value,
        set: (next) => {
          created.value = typeof next === 'function' ? (next as (previous: T) => T)(created.value) : next
          listeners.forEach((listener) => listener())
        },
      }
      slot = created; this.slots.set(key, created)
    }
    return slot
  }
}
export const ListeningDraftsContext = createContext<Map<string, ListeningDraft> | undefined>(undefined)
export function useListeningDraft(key: string) {
  const drafts = useContext(ListeningDraftsContext)
  if (!drafts) throw new Error('Listening drafts require the App provider')
  const [draft] = useState(() => {
    let value = drafts.get(key)
    if (!value) { value = new ListeningDraft(); drafts.set(key, value) }
    return value
  })
  return { draft, clear: () => { if (drafts.get(key) === draft) drafts.delete(key) } }
}
export function useDraftState<T = undefined>(draft: ListeningDraft, key: string, initial?: T | (() => T)) {
  const slot = draft.slot(key, initial as T | (() => T))
  return [useSyncExternalStore(slot.subscribe, slot.get), slot.set] as const
}
export function useDraftRef<T>(draft: ListeningDraft, key: string, initial: T) {
  return draft.slot(key, () => ({ current: initial })).value
}
