import { useEffect, useRef } from 'react'

/** Keeps the selected entry of an index in view. */
export function useSelectedInView(key: string | undefined) {
  const index = useRef<HTMLElement>(null)
  useEffect(() => { index.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' }) }, [key])
  return index
}
