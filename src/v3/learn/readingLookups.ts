import { createContext } from 'react'

/** Attribute success to the section active when the request started, never a later visit. */
export function createReadingLookups() {
  let listener: (() => void) | undefined
  return {
    subscribe(callback: () => void) {
      listener = callback
      return () => { if (listener === callback) listener = undefined }
    },
    start: () => {
      const current = listener
      return () => { if (current && listener === current) current() }
    },
  }
}
export const ReadingLookupsContext = createContext<ReturnType<typeof createReadingLookups> | undefined>(undefined)
