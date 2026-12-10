import { describe, expect, it } from 'vitest'
import { fitPages, lineStyle, pageRange, playbackKey, printedPage, seekTime, sideMedia, spreads, turnPage, unitBoundary, unpagedMedia, visiblePages } from './model'
import { sourceUrl } from '../examples/anchors'
import type { Textbook, TextbookPage } from './types'

const page = (n: number): TextbookPage => ({ key: String(n), page: n, order: n, width: 600, height: 800, sourceRef: { kind: 'textbook', id: 'latelier-b1', label: 'Livre', page: n } })
const pages = [{ ...page(0), key: 'front-1', page: null }, ...[1, 2, 3, 4, 6, 7].map(page)]
const book: Textbook = { id: 'latelier-b1', title: 'Livre', sourceRef: page(1).sourceRef, format: 'epub', pageCount: pages.length, pages, units: [{ unit: '1', title: 'Jardin', startPage: 2, endPage: 4, sections: [] }, { unit: '2', title: 'Mer', startPage: 6, endPage: 7, sections: [] }], sections: [], media: [] }
describe('textbook page geometry and navigation', () => {
  it('pairs even-left printed pages and keeps unnumbered or missing neighbours separate', () => {
    expect(spreads(pages, true).map((g) => g.map((p) => p.key))).toEqual([['front-1'], ['1'], ['2', '3'], ['4'], ['6', '7']])
    expect(visiblePages(pages, '3', true).map((p) => p.page)).toEqual([2, 3])
    expect(turnPage(pages, '2', true, 1)?.page).toBe(4)
    expect(turnPage(pages, '3', false, -1)?.page).toBe(2)
    expect(turnPage(pages, '7', true, 1)).toBeUndefined()
    expect(turnPage(pages, 'front-1', true, -1)).toBeUndefined()
  })
  it('fits both width and height after a window change without distorting either page', () => {
    expect(fitPages([page(2)], 800, 600)).toBe(0.75)
    expect(fitPages([page(2), page(3)], 916, 960)).toBe(0.75)
    expect(fitPages([page(2), page(3)], 616, 700)).toBe(0.5)
    expect(fitPages([page(2)], 800, 400)).toBe(0.5)
    expect(fitPages([], 1, 1)).toBe(0)
    expect(lineStyle({ x: 40, y: 60, width: 240, height: 20 }, 120)).toEqual({ left: 40, top: 60, fontSize: 20, height: 20, transform: 'scaleX(2)' })
  })
  it('only jumps to real printed page numbers and resolves unit boundaries', () => {
    expect(printedPage(pages, ' 03 ')?.page).toBe(3)
    for (const input of ['5', '-1', 'front-1', '2.5', '1e0', '']) expect(printedPage(pages, input)).toBeUndefined()
    expect(unitBoundary(book, page(3), false)?.page).toBe(2)
    expect(unitBoundary(book, page(3), true)?.page).toBe(4)
    expect(unitBoundary(book, page(7), false)?.page).toBe(6)
    expect(sourceUrl({ sourceRef: page(3).sourceRef, exampleId: 'ex-test' })).toBe('/library/textbooks/latelier-b1/3?example=ex-test')
  })
  it.each(['epub', 'scan'] as const)('lists visible-page media first, then only unpaged current-unit media (%s)', (format) => {
    const media = [
      { id: 'unit-1', file: 'unit.webm', kind: 'video' as const, unit: '1', locations: [] },
      { id: '1', file: '1.wav', kind: 'audio' as const, locations: [{ page: 2 }] },
      { id: '2', file: '2.wav', kind: 'audio' as const, locations: [{ page: 2, bbox: { x: 0, y: 0, width: 50, height: 50 } }] },
      { id: '3', file: '3.wav', kind: 'audio' as const, unit: '1', locations: [{ page: 3 }] },
      { id: '4', file: '4.wav', kind: 'audio' as const, unit: '1', locations: [{ page: 4 }] },
      { id: 'unit-2', file: 'unit-2.webm', kind: 'video' as const, unit: '2', locations: [] },
      { id: 'unknown', file: 'unknown.wav', kind: 'audio' as const, locations: [] },
      { id: 'null-page', file: '42.wav', kind: 'audio' as const, page: null, unit: null, locations: [{ page: null, bbox: { x: 0, y: 0, width: 50, height: 50 } }] },
      { id: 'unit-null-page', file: 'unit-null.wav', kind: 'audio' as const, unit: '1', locations: [{ page: null }] },
      { id: 'top-level-page', file: 'top.wav', kind: 'audio' as const, unit: '1', page: 4, locations: [] },
      { id: 'both', file: 'both.wav', kind: 'audio' as const, locations: [{ page: 2 }, { page: 3 }] },
    ]
    const fixture = { ...book, format, media }
    expect(sideMedia(fixture, [page(2)]).map((m) => m.id)).toEqual(['1', '2', 'both', 'unit-1', 'unit-null-page'])
    expect(sideMedia(fixture, visiblePages(pages, '3', true)).map((m) => m.id)).toEqual(['1', '2', '3', 'both', 'unit-1', 'unit-null-page'])
    expect(sideMedia(fixture, [page(6)]).map((m) => m.id)).toEqual(['unit-2'])
    expect(sideMedia(fixture, [pages[0]])).toEqual([])
    expect(sideMedia(fixture, [page(1)])).toEqual([])
    expect(unpagedMedia(fixture).map((m) => m.id)).toEqual(['unknown', 'null-page'])
    expect(unpagedMedia(fixture, '1').map((m) => m.id)).toEqual(['unit-1', 'unit-null-page'])
  })
  it('formats one-page and multi-page sections consistently', () => {
    expect(pageRange({ title: 'La fabrique', startPage: 22, endPage: 22 })).toBe('p.22')
    expect(pageRange({ title: 'Unité 1', startPage: 12, endPage: 23 })).toBe('p.12–23')
  })
})
describe('audio keyboard actions', () => {
  const key = (key: string, target: EventTarget | null = document.body, shiftKey = false) => playbackKey({ key, target, shiftKey, altKey: false, metaKey: false, ctrlKey: false })
  it('supports space and shifted arrows while preserving editing and native button controls', () => {
    expect(key(' ')).toBe('toggle'); expect(key('ArrowLeft', document.body, true)).toBe('back'); expect(key('ArrowRight', document.body, true)).toBe('forward')
    expect(key('ArrowRight')).toBeUndefined()
    for (const tag of ['input', 'textarea', 'select']) {
      expect(key(' ', document.createElement(tag))).toBeUndefined()
      expect(key('ArrowLeft', document.createElement(tag), true)).toBeUndefined()
    }
    expect(key(' ', document.createElement('button'))).toBeUndefined()
    const dialog = document.createElement('dialog'), button = document.createElement('button'); dialog.append(button)
    expect(key('ArrowLeft', button, true)).toBeUndefined()
  })
  it('clamps seeking to the loaded duration', () => {
    expect(seekTime(5, -10, 30)).toBe(0)
    expect(seekTime(25, 10, 30)).toBe(30)
    expect(seekTime(5, 10, NaN)).toBe(0)
  })
})
