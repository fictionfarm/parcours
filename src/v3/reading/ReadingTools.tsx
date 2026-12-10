import { useContext, useEffect, useMemo, type RefObject } from 'react'
import { translateServices } from '../api'
import { ReadingLookupsContext } from '../learn/readingLookups'
import { READING_TOOLS_ATTRIBUTE, SelectionTranslate } from './SelectionTranslate'

/** Readers opt in with a body ref. Navigation and adjacent exercises stay outside it. */
export function ReadingTools({
  root,
}: {
  root: RefObject<HTMLElement | null>
}) {
  const lookups = useContext(ReadingLookupsContext)
  const services = useMemo(() => translateServices(lookups?.start), [lookups])
  // Mark the body so the app-wide selection tools leave its selections to this one.
  useEffect(() => {
    const element = root.current
    if (!element) return
    element.setAttribute(READING_TOOLS_ATTRIBUTE, '')
    return () => element.removeAttribute(READING_TOOLS_ATTRIBUTE)
  })
  return <SelectionTranslate root={root} services={services} contextMenus />
}
