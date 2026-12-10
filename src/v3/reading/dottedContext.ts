import { createContext, useContext, useMemo } from 'react'
import { dottedIn, type DottedIndex } from './dotted'

export const DottedContext = createContext<{ index: DottedIndex; open: (key: string, element: HTMLElement) => void } | undefined>(undefined)

/** The dotted words of `text` under the nearest <DottedWords>; none outside one. */
export function useDots(text: string) {
  const index = useContext(DottedContext)?.index
  return useMemo(() => index ? dottedIn(text, index) : [], [text, index])
}
