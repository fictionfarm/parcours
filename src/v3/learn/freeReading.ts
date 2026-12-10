import { wordCount } from './fluency'
import type { LiteratureText } from './reading'
import type { ReadingInput } from './types'

/** A visit saves once on leaving. A quit check can also flush it without losing later reading if quitting is canceled. */
export function createFreeReadingLog(doc: LiteratureText, persist: (record: ReadingInput) => Promise<void>, now = () => performance.now()) {
  const paragraphs = new Set<number>()
  let started = now()
  let lookups = 0
  let captured: { record: ReadingInput; paragraphs: number[] } | undefined
  let pending: Promise<void> | undefined
  const save = (): Promise<void> => {
    if (pending) return pending.then(() => paragraphs.size ? save() : undefined)
    if (!captured) {
      if (paragraphs.size === 0) return Promise.resolve()
      const seen = [...paragraphs]
      const from = Math.min(...seen)
      const to = Math.max(...seen)
      captured = { paragraphs: seen, record: {
        kind: 'free', source: 'literature', docId: doc.id, from, to,
        words: doc.paragraphs.slice(from - 1, to).reduce((sum, text) => sum + wordCount(text), 0),
        seconds: Math.min(86_400, Math.max(0.001, (now() - started) / 1000)), lookups, sessionId: `r-free-${crypto.randomUUID()}`,
      } }
    }
    const snapshot = captured
    pending = persist(snapshot.record).then(() => {
      for (const number of snapshot.paragraphs) paragraphs.delete(number)
      lookups -= snapshot.record.lookups
      started = now()
      captured = undefined
    }).finally(() => { pending = undefined })
    return pending.then(() => paragraphs.size ? save() : undefined)
  }
  return {
    read: (number: number) => { if (number >= 1 && number <= doc.paragraphs.length) paragraphs.add(number) },
    lookup: () => { lookups += 1 },
    save,
  }
}

/** Only whole French paragraphs continuously visible for two seconds qualify. */
export function observeFreeReading(root: HTMLElement, article: HTMLElement, onRead: (number: number) => void) {
  const paragraphs = [...article.querySelectorAll<HTMLElement>('.reading3-paragraph > p')]
  const bar = root.querySelector<HTMLElement>('.reader3-bar')
  const timers = new Map<Element, ReturnType<typeof setTimeout>>()
  const read = new Set<Element>()
  let active = true
  let disposed = false
  let generation = 0
  let observer: IntersectionObserver
  const fullyVisible = (element: Element) => {
    const bounds = root.getBoundingClientRect()
    const box = element.getBoundingClientRect()
    return active && document.visibilityState !== 'hidden' && element.isConnected && box.height > 0 && box.width > 0
      && box.top >= Math.max(bounds.top, bar?.getBoundingClientRect().bottom ?? bounds.top, 0)
      && box.bottom <= Math.min(bounds.bottom, window.innerHeight)
      && box.left >= Math.max(bounds.left, 0) && box.right <= Math.min(bounds.right, window.innerWidth)
  }
  const cancel = (element: Element) => { clearTimeout(timers.get(element)); timers.delete(element) }
  const restart = () => {
    const current = ++generation
    observer?.disconnect()
    for (const element of timers.keys()) cancel(element)
    observer = new IntersectionObserver((entries) => {
      if (disposed || current !== generation) return
      for (const entry of entries) {
        const element = entry.target
        if (!entry.isIntersecting || entry.intersectionRatio < 1 || !fullyVisible(element)) { cancel(element); continue }
        if (read.has(element) || timers.has(element)) continue
        timers.set(element, setTimeout(() => {
          timers.delete(element)
          if (!fullyVisible(element)) return
          read.add(element)
          const data = (element.parentElement as HTMLElement).dataset
          onRead(data.readingNumber === undefined ? Number(data.paragraph) + 1 : Number(data.readingNumber))
        }, 2000))
      }
    }, { root, rootMargin: `-${bar?.getBoundingClientRect().height ?? 0}px 0px 0px 0px`, threshold: [0, 1] })
    if (active && document.visibilityState !== 'hidden') for (const element of paragraphs) if (!read.has(element)) observer.observe(element)
  }
  const scroll = () => { for (const element of timers.keys()) if (!fullyVisible(element)) cancel(element) }
  const blur = () => { active = false; restart() }
  const focus = () => { active = true; restart() }
  restart()
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(restart)
  resize?.observe(root)
  if (bar) resize?.observe(bar)
  root.addEventListener('scroll', scroll, { passive: true })
  document.addEventListener('visibilitychange', restart)
  window.addEventListener('blur', blur)
  window.addEventListener('focus', focus)
  return () => {
    disposed = true
    observer.disconnect()
    resize?.disconnect()
    for (const element of timers.keys()) cancel(element)
    root.removeEventListener('scroll', scroll)
    document.removeEventListener('visibilitychange', restart)
    window.removeEventListener('blur', blur)
    window.removeEventListener('focus', focus)
  }
}
