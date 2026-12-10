import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PagedList } from './PagedList'
const original = globalThis.ResizeObserver
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = original })
function sizes(initial: number) {
  let height = initial
  const observers = new Set<ResizeObserverCallback>()
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) { observers.add(callback) }
    observe() { this.callback([{ contentRect: { height } } as ResizeObserverEntry], this) }
    unobserve() {} disconnect() { observers.delete(this.callback) }
  }
  return (value: number) => act(() => { height = value; for (const callback of [...observers]) callback([{ contentRect: { height } } as ResizeObserverEntry], {} as ResizeObserver) })
}
it('keeps the requested record visible when available height changes', () => {
  const resize = sizes(320)
  render(<PagedList label="条目" initialIndex={10} rowHeight={80} items={Array.from({ length: 30 }, (_, i) => <li key={i}>条目 {i}</li>)} />)
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByText('条目 10')).toBeInTheDocument()
  resize(480); expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(6)
  expect(screen.getByText('条目 10')).toBeInTheDocument()
})
it('reduces the page size for wrapped rows instead of clipping the final row', () => {
  sizes(320)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return new DOMRect(0, 0, 300, this.tagName === 'LI' ? 140 : 320) })
  render(<PagedList label="长条目" rowHeight={80} items={Array.from({ length: 10 }, (_, i) => <li key={i}>换行条目 {i}</li>)} />)
  expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getByRole('status')).toHaveTextContent('1 / 5')
})
