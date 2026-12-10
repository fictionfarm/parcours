import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BookContext, type BookContextValue } from './context'
import { PageSurface } from './PageSurface'
import { readSelection } from '../reading/selection'
import { fitPages } from './model'
import type { PageText, Textbook, TextbookPage } from './types'

const page: TextbookPage = { key: '54', page: 54, order: 1, width: 600, height: 800, sourceRef: { kind: 'textbook', id: 'latelier-b1', label: "L'atelier B1", unit: '3', page: 54 } }
const book: Textbook = { id: 'latelier-b1', title: "L'atelier B1", sourceRef: page.sourceRef, pageCount: 1, format: 'epub', pages: [page], units: [{ unit: '3', title: 'Jardin', startPage: 54, endPage: 55, sections: [] }], media: [], sections: [] }
const data: PageText = { lines: [
  { id: '1', text: 'Camille regarde le tra-', bbox: { x: 40, y: 60, width: 260, height: 20 }, accuracy: 'joined' },
  { id: '2', text: 'vail. Elle attend.', bbox: { x: 40, y: 85, width: 200, height: 20 }, accuracy: 'joined' },
  { id: '3', text: 'Autre paragraphe.', bbox: { x: 40, y: 150, width: 200, height: 20 }, accuracy: 'joined' },
], paragraphs: [{ text: 'Camille regarde le travail. Elle attend.', lineIds: ['1', '2'] }, { text: 'Autre paragraphe.', lineIds: ['3'] }], images: [{ src: '/api/textbooks/latelier-b1/assets/one.png', bbox: { x: 300, y: 200, width: 150, height: 100 } }] }
const rect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
beforeEach(() => {
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(300, 100, 150, 25) })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1040, 700))
})
afterEach(() => {
  cleanup(); window.getSelection()?.removeAllRanges(); vi.restoreAllMocks()
  if (rect) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rect); else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})
function mount(overrides: Partial<BookContextValue> = {}) {
  const value: BookContextValue = { book, text: vi.fn().mockResolvedValue(data), view: vi.fn().mockResolvedValue(undefined), play: vi.fn(), image: vi.fn(), ...overrides }
  render(<main><BookContext.Provider value={value}><PageSurface page={page} scale={0.5} /></BookContext.Provider></main>)
  return value
}
it('uses decoded lines in their paragraph, canonical joined text and source metadata for keyboard selection', async () => {
  mount()
  const p = await screen.findByLabelText(/Camille regarde le travail.*回车划选/)
  fireEvent.keyDown(p, { key: 'Enter' })
  expect(readSelection(document.querySelector('main'))).toMatchObject({ text: 'Camille regarde le travail. Elle attend.', context: 'Camille regarde le travail. Elle attend.', sourceRef: { kind: 'textbook', id: 'latelier-b1', label: "L'atelier B1", unit: '3', page: 54, paragraph: 0 }, accuracy: 'joined' })
  const range = document.createRange(), second = document.querySelector('[data-line="2"]')!
  range.setStart(second.firstChild!, 9); range.setEnd(second.firstChild!, 11)
  window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range)
  expect(readSelection(document.querySelector('main'))?.sentence).toBe('Elle attend.')
  window.getSelection()!.getRangeAt(0).setEnd(document.querySelector('[data-line="3"]')!.firstChild!, 5)
  expect(readSelection(document.querySelector('main'))).toBeUndefined()
})
it('disables publisher scripts and interactions; opens original image without changing pages', async () => {
  const value = mount(), iframe = document.querySelector('iframe')!
  expect(iframe.getAttribute('sandbox')).toBe('allow-same-origin')
  expect(iframe.tabIndex).toBe(-1)
  const picture = await screen.findByRole('button', { name: '放大图片 1 · p.54' })
  fireEvent.click(picture)
  expect(value.image).toHaveBeenCalledWith(data.images![0].src, '图片 1 · p.54', picture)
  expect(document.querySelector('.textbook3-canvas')).toHaveStyle({ transform: 'scale(0.5)' })
})
it('records only a loaded page and keeps a local retry when persistence fails', async () => {
  const view = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined)
  mount({ view })
  await screen.findByLabelText(/Camille regarde/)
  expect(view).not.toHaveBeenCalled()
  fireEvent.load(document.querySelector('iframe')!)
  expect(await screen.findByRole('alert')).toHaveTextContent('阅读进度没有保存上')
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(view).toHaveBeenCalledTimes(2)
})

it('preloads a page without recording a visit until it becomes visible', async () => {
  const value: BookContextValue = { book, text: vi.fn().mockResolvedValue(data), view: vi.fn().mockResolvedValue(undefined), play: vi.fn(), image: vi.fn() }
  const element = (active: boolean) => <main><BookContext.Provider value={value}><PageSurface page={page} scale={0.5} active={active} /></BookContext.Provider></main>
  const mounted = render(element(false))
  await waitFor(() => expect(document.querySelectorAll('.textbook3-line')).toHaveLength(3))
  const iframe = document.querySelector('iframe')!
  fireEvent.load(iframe)
  expect(value.view).not.toHaveBeenCalled()
  mounted.rerender(element(true))
  await waitFor(() => expect(value.view).toHaveBeenCalledTimes(1))
  expect(document.querySelector('iframe')).toBe(iframe)
})

it('does not attach unplaced media hotspots to an unnumbered page through null equality', () => {
  const medium = { id: 'unknown', kind: 'audio' as const, file: '42.wav', piste: 42, unit: null, locations: [{ page: null, bbox: { x: 10, y: 20, width: 50, height: 50 } }] }
  const value: BookContextValue = { book: { ...book, media: [medium] }, text: vi.fn().mockResolvedValue(data), view: vi.fn(), play: vi.fn(), image: vi.fn() }
  render(<BookContext.Provider value={value}><PageSurface page={{ ...page, key: 'front-67', page: null }} scale={0.5} /></BookContext.Provider>)
  expect(screen.queryByRole('button', { name: '播放 Piste 42' })).not.toBeInTheDocument()
})

it.each([
  { width: 800, height: 400, double: false, zoomScale: 1 },
  { width: 916, height: 960, double: true, zoomScale: 1.5 },
  { width: 616, height: 700, double: true, zoomScale: 1 },
])('keeps decoded text, image and media coordinates aligned at 2x ($width × $height, double=$double)', async ({ width, height, double, zoomScale }) => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(130)
  const box = { x: 480, y: 240, width: 60, height: 60 }
  const medium = { id: 'one', kind: 'audio' as const, file: 'one.wav', piste: 1, locations: [{ page: 54, bbox: box }] }
  const value: BookContextValue = { book: { ...book, media: [medium] }, text: vi.fn().mockResolvedValue(data), view: vi.fn(), play: vi.fn(), image: vi.fn() }
  const group = double ? [page, { ...page, key: '55', page: 55 }] : [page]
  const scale = fitPages(group, width, height)
  const element = (s: number) => <main><BookContext.Provider value={value}>{group.map((p) => <PageSurface key={p.key} page={p} scale={s} />)}</BookContext.Provider></main>
  const mounted = render(element(scale))
  await screen.findAllByLabelText(/Camille regarde le travail.*回车划选/)
  mounted.rerender(element(scale * 2))
  const surfaces = document.querySelectorAll<HTMLElement>('.textbook3-page')
  expect(scale * 2).toBe(zoomScale)
  for (const surface of surfaces) {
    const canvas = surface.querySelector<HTMLElement>('.textbook3-canvas')!
    expect(canvas.style.transform).toBe(`scale(${zoomScale})`)
    expect(surface).toHaveStyle({ width: `${600 * zoomScale}px`, height: `${800 * zoomScale}px` })
    const line = canvas.querySelector<HTMLElement>('[data-line="1"]')!, paragraph = line.closest('p')!
    // Compose paragraph/line offsets and the shared canvas transform in page pixels.
    expect((parseFloat(paragraph.style.left) + parseFloat(line.style.left)) * zoomScale).toBe(40 * zoomScale)
    expect((parseFloat(paragraph.style.top) + parseFloat(line.style.top)) * zoomScale).toBe(60 * zoomScale)
    expect(line.style.transform).toBe('scaleX(2)')
    const picture = canvas.querySelector<HTMLElement>('.textbook3-picture')!
    expect([picture.style.left, picture.style.top, picture.style.width, picture.style.height].map((v) => parseFloat(v) * zoomScale)).toEqual([300, 200, 150, 100].map((v) => v * zoomScale))
    fireEvent.keyDown(paragraph, { key: 'Enter' })
    expect(readSelection(document.querySelector('main'))).toMatchObject({ text: 'Camille regarde le travail. Elle attend.', sourceRef: { page: Number(surface.getAttribute('aria-label')!.split('p.')[1]) } })
  }
  const hotspot = screen.getByRole('button', { name: '播放 Piste 1' })
  expect(hotspot).toHaveStyle({ left: '480px', top: '240px', width: '60px', height: '60px' })
  expect(hotspot.closest('.textbook3-canvas')).toHaveStyle({ transform: `scale(${zoomScale})` })
  fireEvent.click(hotspot)
  expect(value.play).toHaveBeenCalledWith(medium, hotspot, 54)
})
