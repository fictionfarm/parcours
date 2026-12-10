import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFreeReadingLog, observeFreeReading } from './freeReading'
import type { ReadingInput } from './types'
import type { LiteratureText } from './reading'

const doc: LiteratureText = { id: 'test', title: 'Test', author: 'Test', level: 'B1', ladder: 1, paragraphs: ['Il vient.', 'Elle parle.', 'Nous lisons.'] }

describe('free reading records', () => {
  it('does not record a passing visit, then saves the farthest read range with lookups only once', async () => {
    let now = 0
    const persist = vi.fn<(record: ReadingInput) => Promise<void>>().mockResolvedValue(undefined)
    const log = createFreeReadingLog(doc, persist, () => now)
    await log.save()
    expect(persist).not.toHaveBeenCalled()
    log.read(2); log.read(1); log.read(2); log.lookup(); log.lookup()
    now = 4500
    await log.save()
    expect(persist).toHaveBeenCalledOnce()
    expect(persist.mock.calls[0][0]).toMatchObject({ kind: 'free', source: 'literature', docId: 'test', from: 1, to: 2, words: 4, seconds: 4.5, lookups: 2 })
    await log.save()
    expect(persist).toHaveBeenCalledOnce()
  })
  it('keeps a failed snapshot for retry and includes reading continued after a canceled quit', async () => {
    const persist = vi.fn<(record: ReadingInput) => Promise<void>>().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
    const log = createFreeReadingLog(doc, persist)
    log.read(1); log.lookup()
    await expect(log.save()).rejects.toThrow('disk')
    log.read(2); log.lookup()
    await log.save()
    expect(persist.mock.calls[1][0]).toEqual(persist.mock.calls[0][0])
    expect(persist.mock.calls[2][0]).toMatchObject({ from: 2, to: 2, lookups: 1 })
    expect(persist.mock.calls[2][0].sessionId).not.toBe(persist.mock.calls[0][0].sessionId)
  })
  it('joins simultaneous quit and navigation saves without duplicate records', async () => {
    let resolve!: () => void
    const persist = vi.fn<(record: ReadingInput) => Promise<void>>().mockImplementation(() => new Promise((done) => { resolve = done }))
    const log = createFreeReadingLog(doc, persist)
    log.read(1)
    const first = log.save()
    const second = log.save()
    resolve()
    await Promise.all([first, second])
    expect(persist).toHaveBeenCalledOnce()
  })
})

class Observer {
  static instances: Observer[] = []
  callback: IntersectionObserverCallback
  observe = vi.fn()
  disconnect = vi.fn()
  constructor(callback: IntersectionObserverCallback) { this.callback = callback; Observer.instances.push(this) }
  emit(target: Element, ratio = 1) {
    this.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
}
const latest = () => Observer.instances.at(-1)!

describe('continuous whole-paragraph visibility', () => {
  let root: HTMLElement
  let article: HTMLElement
  let paragraph: HTMLElement
  let top: number
  let height: number
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IntersectionObserver', Observer)
    Observer.instances = []
    document.body.innerHTML = '<main><div class="reader3-bar"></div><article><div class="reading3-paragraph" data-paragraph="1"><p>Elle parle.</p></div></article></main>'
    root = document.querySelector('main')!
    article = document.querySelector('article')!
    paragraph = document.querySelector('p')!
    top = 100; height = 40
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 700))
    vi.spyOn(document.querySelector('.reader3-bar')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 900, 50))
    vi.spyOn(paragraph, 'getBoundingClientRect').mockImplementation(() => new DOMRect(200, top, 500, height))
  })
  afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('requires a full continuous two seconds and qualifies each paragraph once per visit', () => {
    const read = vi.fn()
    const stop = observeFreeReading(root, article, read)
    latest().emit(paragraph)
    vi.advanceTimersByTime(1999)
    expect(read).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(read).toHaveBeenCalledWith(2)
    latest().emit(paragraph)
    vi.advanceTimersByTime(3000)
    expect(read).toHaveBeenCalledOnce()
    stop()
  })
  it('excludes partially visible, toolbar-covered, and viewport-taller paragraphs and resets after scrolling away', () => {
    const read = vi.fn()
    const stop = observeFreeReading(root, article, read)
    latest().emit(paragraph, 0.5); vi.advanceTimersByTime(2100)
    top = 20; latest().emit(paragraph); vi.advanceTimersByTime(2100)
    top = 100; height = 800; latest().emit(paragraph); vi.advanceTimersByTime(2100)
    expect(read).not.toHaveBeenCalled()
    height = 40; latest().emit(paragraph); vi.advanceTimersByTime(1500)
    top = 20; root.dispatchEvent(new Event('scroll'))
    top = 100; latest().emit(paragraph); vi.advanceTimersByTime(500)
    expect(read).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    expect(read).toHaveBeenCalledOnce()
    stop()
  })
  it('does not count time in a hidden or inactive window or callbacks after leaving', () => {
    const read = vi.fn()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const stop = observeFreeReading(root, article, read)
    latest().emit(paragraph); vi.advanceTimersByTime(1500)
    visibility.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
    latest().emit(paragraph); vi.advanceTimersByTime(5000)
    visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'))
    latest().emit(paragraph); vi.advanceTimersByTime(1500)
    window.dispatchEvent(new Event('blur')); vi.advanceTimersByTime(5000)
    expect(read).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('focus')); latest().emit(paragraph); vi.advanceTimersByTime(1500)
    const old = latest()
    stop(); old.emit(paragraph); vi.advanceTimersByTime(5000)
    expect(read).not.toHaveBeenCalled()
  })
})
