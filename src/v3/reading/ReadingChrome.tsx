import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { WordRecord } from '@/learn/words.mjs'
import { wordReviewStatus } from '@/learn/wordReviews.mjs'
import { useWords } from '../words/hooks'
import { RecordsContext } from '../learn/recordsContext'
import { localDate } from '../learn/schedule'
import { wordReviewNote } from '../learn/wordReviews'
import { prefersReducedMotion } from '../shell/appearance'
import { ToolbarActions } from '../shell/toolbarSlots'
import { QuickLookup } from '../reference/QuickLookup'
import '../pages/pages7.css'
import './reader8.css'

/* Around the three readers (UI v7). The readers themselves are the v6 ones, unchanged: their
   sections, records, explanations, exercises and page turning. Around them this adds
   - a margin beside the text, where the words you looked up are written; once a word has been
     looked up twice, the margin says when it joins review, as the review queue has it;
   - a focus mode: the head and the sidebar put away, and in running text one paragraph at a time.
   pages7.css lays running text out as one readable column with paragraph numbers in the gutter.
   Each reader module exports its page already wrapped (LiteratureReader.tsx, Reader.tsx,
   textbook/Reader.tsx). */

interface Note { lemma: string; meaning: string; review?: string }

/** The element matching `selector` under `root`, once the reader has mounted it. */
function useFound(root: RefObject<HTMLElement | null>, selector: string): HTMLElement | undefined {
  const [found, setFound] = useState<HTMLElement>()
  useEffect(() => {
    const node = root.current
    if (!node) return
    const find = () => setFound(node.querySelector<HTMLElement>(selector) ?? undefined)
    find()
    const observer = new MutationObserver(find)
    observer.observe(node, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [root, selector])
  return found
}

/** Focus mode puts the sidebar away and brings it back if it was open. */
function useFocusMode() {
  const [focus, setFocus] = useState(false)
  const collapsed = useRef(false)
  const enter = () => {
    const shell = document.querySelector('.app3')
    if (shell && !shell.classList.contains('is-collapsed')) {
      document.querySelector<HTMLButtonElement>('.sidebar-toggle')?.click()
      collapsed.current = true
    }
    setFocus(true)
  }
  const leave = () => {
    setFocus(false)
    if (collapsed.current) document.querySelector<HTMLButtonElement>('.sidebar-toggle')?.click()
    collapsed.current = false
  }
  return { focus, enter, leave }
}

/** 专注 and 速查 sit in the toolbar with the page's other actions; while focused the toolbar is put
    away and the only control left is the way out. */
function FocusButtons({ ready, focus, enter, leave }: { ready: boolean; focus: boolean; enter: () => void; leave: () => void }) {
  return <>
    {ready && !focus && <ToolbarActions><button type="button" className="btn3 quiet rd-focus-enter" onClick={enter}>专注</button></ToolbarActions>}
    {ready && <QuickLookup />}
    {focus && <button type="button" className="rd-focus-exit" onClick={leave}>退出专注</button>}
  </>
}

/** Running text: literature and Cahiers articles. */
export function ReadingChrome({ children }: { children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null)
  const { words } = useWords()
  const article = useFound(wrap, '.reader-article')
  const [host, setHost] = useState<HTMLElement>()
  const [tops, setTops] = useState(new Map<number, number>())
  const { focus, enter: enterFocus, leave } = useFocusMode()
  const [current, setCurrent] = useState(0)

  useEffect(() => {
    if (!article) return
    const node = document.createElement('aside')
    node.className = 'rd-margin'
    node.setAttribute('aria-label', '这一页查过的词')
    article.append(node)
    // The reader scrolls to where you left off and puts focus there, which can be before this
    // page has its final height (the column, the fonts, the notes above the text). For the first
    // two seconds, or until you scroll yourself, keep that paragraph in the middle.
    let settled = false
    const settle = () => { settled = true }
    const scroller = article.closest<HTMLElement>('.reader-main')
    for (const type of ['wheel', 'pointerdown', 'keydown'] as const) scroller?.addEventListener(type, settle, { once: true, passive: true })
    const until = performance.now() + 2000
    let frame = requestAnimationFrame(function recentre() {
      const resumed = document.activeElement
      if (settled || performance.now() > until || !scroller) return
      if (resumed instanceof HTMLElement && article.contains(resumed) && resumed.dataset.readingNumber) {
        const box = scroller.getBoundingClientRect(), rect = resumed.getBoundingClientRect()
        if (Math.abs(rect.top + rect.height / 2 - (box.top + box.height / 2)) > 2) resumed.scrollIntoView({ block: 'center' })
      }
      frame = requestAnimationFrame(recentre)
    })
    // Runs once when observation starts and again whenever the text reflows.
    const measure = () => {
      setHost(node)
      setTops(new Map([...article.querySelectorAll<HTMLElement>('[data-reading-number]')]
        .map((paragraph) => [Number(paragraph.dataset.readingNumber), paragraph.offsetTop + (paragraph.offsetParent === article ? 0 : (paragraph.offsetParent as HTMLElement | null)?.offsetTop ?? 0)])))
    }
    const resize = new ResizeObserver(measure)
    resize.observe(article)
    return () => { resize.disconnect(); cancelAnimationFrame(frame); settled = true; node.remove() }
  }, [article])

  // The article says what it is (data-source-kind, data-source-id); a looked-up word says where it was met.
  const note = useNote()
  const notes = new Map<number, Note[]>()
  for (const word of words ?? []) {
    const here = word.forms.filter((form) => form.sourceRef?.kind === article?.dataset.sourceKind && form.sourceRef?.id === article?.dataset.sourceId && form.sourceRef?.paragraph !== undefined)
    if (here.length === 0) continue
    const number = here[0].sourceRef!.paragraph! + 1
    notes.set(number, [...(notes.get(number) ?? []), note(word)])
  }

  const paragraphs = () => [...(article?.querySelectorAll<HTMLElement>('[data-reading-number]') ?? [])]
  const go = (number: number, smooth = true) => {
    const target = paragraphs().find((paragraph) => Number(paragraph.dataset.readingNumber) === number)
    if (!target) return
    setCurrent(number)
    target.scrollIntoView({ block: 'center', behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' })
  }
  // A paged book shows paragraphs 201–400 on its second page: move to the neighbour on this page,
  // by the paragraphs' own numbers, rather than counting from 1.
  const step = (direction: 1 | -1) => {
    const numbers = paragraphs().map((paragraph) => Number(paragraph.dataset.readingNumber))
    const at = numbers.indexOf(current)
    const next = at < 0 ? numbers[direction > 0 ? 0 : numbers.length - 1] : numbers[Math.max(0, Math.min(numbers.length - 1, at + direction))]
    if (next !== undefined) go(next)
  }
  const enter = () => {
    // Start on the paragraph nearest the middle of what is on screen.
    const box = article?.closest('.reader-main')?.getBoundingClientRect()
    const middle = box ? box.top + box.height / 2 : window.innerHeight / 2
    const nearest = paragraphs().reduce<HTMLElement | undefined>((best, paragraph) => {
      const distance = (node: HTMLElement) => { const rect = node.getBoundingClientRect(); return Math.abs(rect.top + rect.height / 2 - middle) }
      return !best || distance(paragraph) < distance(best) ? paragraph : best
    }, undefined)
    article?.closest('.reader-main')?.dispatchEvent(new Event('pointerdown'))
    enterFocus()
    requestAnimationFrame(() => go(Number(nearest?.dataset.readingNumber ?? 1), false))
  }

  // A paragraph with several notes can be shorter than its notes: the next card starts below the one before.
  useLayoutEffect(() => {
    let floor = 0
    for (const card of host?.querySelectorAll<HTMLElement>(':scope > .rd-note') ?? []) {
      const top = Math.max(Number(card.dataset.top), floor)
      card.style.top = `${top}px`
      floor = top + card.offsetHeight + 8
    }
  })
  useEffect(() => {
    for (const paragraph of article?.querySelectorAll<HTMLElement>('[data-reading-number]') ?? [])
      paragraph.toggleAttribute('data-rd-current', focus && Number(paragraph.dataset.readingNumber) === current)
  }, [article, focus, current])
  useEffect(() => {
    if (!focus) return
    const keys = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, textarea, select, [contenteditable="true"]')) return
      if (event.key === 'Escape') leave()
      else if (event.key === 'ArrowDown' || event.key === 'j') { event.preventDefault(); step(1) }
      else if (event.key === 'ArrowUp' || event.key === 'k') { event.preventDefault(); step(-1) }
    }
    const pick = (event: MouseEvent) => {
      const paragraph = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-reading-number]') : null
      if (paragraph && article?.contains(paragraph)) setCurrent(Number(paragraph.dataset.readingNumber))
    }
    document.addEventListener('keydown', keys)
    document.addEventListener('click', pick)
    return () => { document.removeEventListener('keydown', keys); document.removeEventListener('click', pick) }
  })

  return <div className="rd-read" ref={wrap} data-focus={focus || undefined}>
    {children}
    {host && createPortal([...notes].sort(([a], [b]) => a - b).map(([number, list]) => tops.has(number) && <ul key={number} className="rd-note" data-top={tops.get(number)}
      data-current={focus && number === current || undefined} aria-label={`第 ${number} 段`}>
      {list.map((note) => <NoteItem key={note.lemma} note={note} />)}
    </ul>), host)}
    <FocusButtons ready={Boolean(article)} focus={focus} enter={enter} leave={leave} />
    {focus && <p className="sr-only" role="status">专注模式：上下方向键换段，Esc 退出。第 {current} 段</p>}
  </div>
}

function NoteItem({ note }: { note: Note }) {
  return <li>
    <b lang="fr">{note.lemma}</b> {note.meaning}
    {note.review && <small>{note.review}</small>}
  </li>
}

/** A margin note: the word, its meaning, and what the review queue says about it. */
function useNote() {
  const reviews = useContext(RecordsContext)?.records?.wordReviews
  const today = localDate(new Date())
  return (word: WordRecord): Note => ({ lemma: word.lemma, meaning: word.meaningZh, review: wordReviewNote(wordReviewStatus(word, reviews, today), today) })
}

/** Page images: the textbook. The page keeps its own turning keys; focus only clears the room around it. */
export function BookChrome({ children }: { children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null)
  const { words } = useWords()
  const note = useNote()
  const area = useFound(wrap, '.textbook3-reading-area')
  const { focus, enter, leave } = useFocusMode()
  const [shown, setShown] = useState<{ book?: string; pages: number[]; room: boolean }>({ pages: [], room: false })

  // Which printed pages are open, and whether there is room beside them for the looked-up words.
  useEffect(() => {
    if (!area) return
    const measure = () => {
      const open = [...area.querySelectorAll<HTMLElement>('.textbook3-page [data-source-kind="textbook"][data-page]')]
      const pages = [...new Set(open.map((node) => Number(node.dataset.page)))]
      const viewport = area.querySelector<HTMLElement>('.textbook3-viewport'), spread = area.querySelector<HTMLElement>('.textbook3-spread')
      const room = Boolean(viewport && spread && !viewport.classList.contains('is-zoomed') && (viewport.clientWidth - spread.offsetWidth) / 2 >= 196)
      setShown((before) => before.book === open[0]?.dataset.sourceId && before.room === room && before.pages.join() === pages.join() ? before : { book: open[0]?.dataset.sourceId, pages, room })
    }
    const mutation = new MutationObserver(measure), resize = new ResizeObserver(measure)
    mutation.observe(area, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
    resize.observe(area)
    return () => { mutation.disconnect(); resize.disconnect() }
  }, [area])
  useEffect(() => {
    if (!focus) return
    const keys = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) leave() }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  })

  const notes: Note[] = (words ?? []).filter((word) => word.forms.some((form) => form.sourceRef?.kind === 'textbook' && form.sourceRef.id === shown.book
    && form.sourceRef.page !== undefined && shown.pages.includes(form.sourceRef.page)))
    .map(note)

  return <div className="rd-read rd-book" ref={wrap} data-focus={focus || undefined}>
    {children}
    {area && shown.room && notes.length > 0 && createPortal(<ul className="rd-note rd-book-notes" aria-label="这一页查过的词">
      {notes.map((note) => <NoteItem key={note.lemma} note={note} />)}
    </ul>, area)}
    <FocusButtons ready={Boolean(area)} focus={focus} enter={enter} leave={leave} />
    {focus && <p className="sr-only" role="status">专注模式：左右方向键翻页，Esc 退出。</p>}
  </div>
}
