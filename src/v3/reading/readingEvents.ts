/* Two requests a reading page's parts make of each other without knowing each other:
   the dotted word's card asks the selection tools for a translation in context, and anything asks
   for the verb-and-tense quick lookup. Both happen only on a click. */

const TRANSLATE = 'parcours:translate-selection'
const QUICK = 'parcours:quick-lookup'

export interface QuickLookupRequest { verb?: string; tense?: string; anchor?: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width'> }

/** Selects `element`'s text and asks the reader's selection tools to translate it. */
export function askTranslation(element: HTMLElement) {
  const selection = window.getSelection()
  if (!selection || !element.isConnected) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
  document.dispatchEvent(new CustomEvent(TRANSLATE))
}
export function onTranslationAsked(run: () => void) {
  document.addEventListener(TRANSLATE, run)
  return () => document.removeEventListener(TRANSLATE, run)
}
export function askQuickLookup(request: QuickLookupRequest = {}) {
  document.dispatchEvent(new CustomEvent<QuickLookupRequest>(QUICK, { detail: request }))
}
let listeners = 0
/** Whether a quick lookup is on this page to answer (a menu offers it only then). */
export const quickLookupHere = () => listeners > 0
export function onQuickLookupAsked(run: (request: QuickLookupRequest) => void) {
  const listen = (event: Event) => run((event as CustomEvent<QuickLookupRequest>).detail ?? {})
  document.addEventListener(QUICK, listen)
  listeners += 1
  return () => { listeners -= 1; document.removeEventListener(QUICK, listen) }
}
