import { sourceRef, type SourceRef } from '../../learn/sourceRef.mjs'

export interface SelectionPayload {
  text: string
  sentence: string
  context: string
  sourceRef: SourceRef
  accuracy: 'original' | 'joined' | 'ocr' | 'ocr-verified'
  rect: { left: number; top: number; bottom: number; width: number }
}
const LATIN = /[A-Za-zÀ-ÖØ-öø-ÿŒœÆæ]/u

/** Legacy readers keep their label until they declare a stable content id. */
export function selectionSource(anchor: Element, root: Element | null): SourceRef | undefined {
  const attr = (name: string) => anchor.closest(`[${name}]`)?.getAttribute(name) ?? undefined
  const label = attr('data-source-label') ?? attr('data-reading-source') ?? root?.querySelector('h1')?.textContent ?? '阅读'
  const number = (name: string) => attr(name) === undefined ? undefined : Number(attr(name))
  try {
    return sourceRef({ kind: attr('data-source-kind') ?? 'free', id: attr('data-source-id') ?? 'reading', label,
      unit: attr('data-source-unit'), paragraph: number('data-paragraph'), page: number('data-page') })
  } catch { return undefined }
}

const WORD_CHAR = /[\p{L}\p{M}-]/u

/** Imported paragraphs may join a word split at a printed line ending. Map
 * DOM offsets to that paragraph without searching for a possibly repeated word.
 * Only whitespace and a line-ending hyphen may differ; otherwise keep the DOM.
 */
function canonicalSelection(raw: string, canonical: string | null, start: number, end: number) {
  if (!canonical) return undefined
  const offsets: number[] = []
  let i = 0, j = 0
  while (i < raw.length) {
    offsets[i] = j
    if (raw[i] === canonical[j]) { i++; j++ }
    else if (/\s/u.test(raw[i])) { i++; if (/\s/u.test(canonical[j] ?? '')) j++ }
    else if (/\s/u.test(canonical[j] ?? '')) j++
    else if (raw[i] === '-' && /\s/u.test(raw[i + 1] ?? '')) i++
    else return undefined
  }
  offsets[i] = j
  if (canonical.slice(j).trim()) return undefined
  let from = offsets[start], to = offsets[end]
  while (from > 0 && WORD_CHAR.test(canonical[from - 1]) && WORD_CHAR.test(canonical[from] ?? '')) from--
  while (to < canonical.length && WORD_CHAR.test(canonical[to - 1] ?? '') && WORD_CHAR.test(canonical[to])) to++
  return { paragraphText: canonical, offset: from, length: to - from, text: canonical.slice(from, to).trim() }
}

/** A drag that stops mid-word is widened to whole words, so half a word is never sent. */
function snapToWords(selection: Selection) {
  if (!selection.rangeCount) return
  const range = selection.getRangeAt(0)
  let changed = false
  const { startContainer, endContainer } = range
  let start = range.startOffset
  let end = range.endOffset
  if (startContainer instanceof Text) {
    const text = startContainer.data
    while (start > 0 && WORD_CHAR.test(text[start - 1]) && WORD_CHAR.test(text[start] ?? '')) { start -= 1; changed = true }
  }
  if (endContainer instanceof Text) {
    const text = endContainer.data
    while (end < text.length && WORD_CHAR.test(text[end]) && WORD_CHAR.test(text[end - 1] ?? '')) { end += 1; changed = true }
  }
  if (!changed) return
  const next = document.createRange()
  next.setStart(startContainer, start)
  next.setEnd(endContainer, end)
  selection.removeAllRanges()
  selection.addRange(next)
}

/** The current text selection, if it is French text inside `root` and outside form fields and controls. */
export function readSelection(root: Element | null): SelectionPayload | undefined {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return undefined
  const initial = selection.getRangeAt(0)
  const anchor = initial.startContainer instanceof Element ? initial.startContainer : initial.startContainer.parentElement
  const end = initial.endContainer instanceof Element ? initial.endContainer : initial.endContainer.parentElement
  if (!anchor || !end || root && (!root.contains(anchor) || !root.contains(end))) return undefined
  if (anchor.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], button, nav, [role="menu"], .selection-translate, .selection-action-trigger, .selection-tutor-dialog, .selection-vocabulary-capture')) return undefined
  if (!selection.isCollapsed) snapToWords(selection)
  const text = selection.toString().replace(/\s+/gu, ' ').trim()
  if (!text || text.length > 800 || !LATIN.test(text)) return undefined
  const range = selection.getRangeAt(0)
  const box = selection.getRangeAt(0).getBoundingClientRect()
  if (!box.width && !box.height) return undefined
  const viewport = (root?.closest('.reader-main,.textbook3-viewport,.page5-scroll') ?? root)?.getBoundingClientRect()
  const visibleTop = Math.max(0, viewport?.top ?? 0), visibleBottom = Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight)
  if (box.bottom <= visibleTop || box.top >= visibleBottom) return undefined
  return describe(anchor, range, text, root, box)
}

/** The payload of `range` (which starts in `anchor`): its text as the paragraph has it, its sentence, its source and how the text was obtained. */
function describe(anchor: Element, range: Range, text: string, root: Element | null, box: Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>): SelectionPayload | undefined {
  const paragraph = anchor.closest('p, blockquote, li, figcaption') ?? anchor
  if (!paragraph.contains(range.endContainer)) return undefined
  let paragraphText = paragraph.textContent ?? text
  // Locate this occurrence, including repeated words, and retain its sentence.
  const before = document.createRange()
  before.selectNodeContents(paragraph)
  before.setEnd(range.startContainer, range.startOffset)
  let offset = before.toString().length
  let length = range.toString().length
  const canonical = canonicalSelection(paragraphText, paragraph.getAttribute('data-selection-context'), offset, offset + length)
  if (canonical) { paragraphText = canonical.paragraphText; offset = canonical.offset; length = canonical.length; text = canonical.text }
  // Keep offsets unchanged while shielding common French honorifics from ICU's
  // sentence break after the dot (M. Seguin is not two sentences).
  const segmented = paragraphText.replace(/\b(M|Mme|Mlle|MM|Dr|Pr)\.(?=\s+\p{L})/gu, '$1\u00b7')
  const sentences = [...new Intl.Segmenter('fr', { granularity: 'sentence' }).segment(segmented)]
    .filter((entry) => entry.index < offset + length && entry.index + entry.segment.length > offset)
  const first = sentences[0], last = sentences.at(-1)
  const sentence = (first && last ? paragraphText.slice(first.index, last.index + last.segment.length) : paragraphText).replace(/\s+/gu, ' ').trim().slice(0, 1_800)
  const context = paragraphText.replace(/\s+/gu, ' ').trim().slice(0, 1_800)
  const ref = selectionSource(anchor, root)
  if (!ref) return undefined
  const accuracy = anchor.closest('[data-accuracy]')?.getAttribute('data-accuracy') ?? 'original'
  if (!['original', 'joined', 'ocr', 'ocr-verified'].includes(accuracy)) return undefined
  return { text, context, sentence, sourceRef: ref, accuracy: accuracy as SelectionPayload['accuracy'], rect: { left: box.left, top: box.top, bottom: box.bottom, width: box.width } }
}

/** What selecting the whole of `element` would give (its text, sentence, source, accuracy), read from the page without touching the selection. */
export function readElement(element: Element): SelectionPayload | undefined {
  const text = (element.textContent ?? '').replace(/\s+/gu, ' ').trim()
  if (!element.isConnected || !text || text.length > 800 || !LATIN.test(text)) return undefined
  const range = document.createRange()
  range.selectNodeContents(element)
  return describe(element, range, text, null, element.getBoundingClientRect())
}
