import { useState } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Panel } from './Panel'
import { FilterTabs } from './FilterTabs'
import { Pager } from './Pager'
import { usePageSize } from './usePageSize'
import { ScrollArea } from './ScrollArea'

const OriginalResizeObserver = globalThis.ResizeObserver
afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = OriginalResizeObserver })
it('warns about nested panels in development, but not siblings', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { rerender } = render(<><Panel title="甲">一</Panel><Panel title="乙">二</Panel></>)
  expect(warn).not.toHaveBeenCalled()
  rerender(<Panel title="甲"><Panel title="乙">二</Panel></Panel>)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Panel 不应嵌套'))
})
it('filters with one Tab stop, wrapping arrows, Home/End and disabled items', async () => {
  const user = userEvent.setup()
  function Filters() {
    const [value, setValue] = useState('all')
    return <><FilterTabs label="例句筛选" items={[
      { value: 'all', label: '全部', id: 'all', panelId: 'all-panel' },
      { value: 'disabled', label: '暂缺', id: 'disabled', panelId: 'disabled-panel', disabled: true },
      { value: 'star', label: '星标', id: 'star', panelId: 'star-panel' },
      { value: 'due', label: '待复习', id: 'due', panelId: 'due-panel' },
    ]} value={value} onChange={setValue} /><div role="tabpanel" id={`${value}-panel`} aria-labelledby={value}>{value}</div><button>后续操作</button></>
  }
  render(<Filters />)
  await user.tab(); expect(screen.getByRole('tab', { name: '全部' })).toHaveFocus()
  await user.keyboard('{ArrowRight}'); expect(screen.getByRole('tab', { name: '星标' })).toHaveFocus()
  expect(screen.getByRole('tabpanel')).toHaveTextContent('star')
  await user.keyboard('{End}'); expect(screen.getByRole('tab', { name: '待复习' })).toHaveFocus()
  await user.keyboard('{ArrowRight}'); expect(screen.getByRole('tab', { name: '全部' })).toHaveFocus()
  await user.keyboard('{ArrowLeft}'); expect(screen.getByRole('tab', { name: '待复习' })).toHaveFocus()
  await user.keyboard('{Home}'); expect(screen.getByRole('tab', { name: '全部' })).toHaveFocus()
  await user.tab(); expect(screen.getByRole('button', { name: '后续操作' })).toHaveFocus()
})
it('paginates using keyboard and disables only the unavailable direction', async () => {
  const user = userEvent.setup()
  function Pages() { const [page, setPage] = useState(1); return <Pager page={page} pages={3} onChange={setPage} /> }
  render(<Pages />)
  expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()
  await user.tab(); await user.keyboard('{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent('2 / 3')
  await user.keyboard(' ')
  expect(screen.getByRole('status')).toHaveTextContent('3 / 3')
  expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '上一页' }))
  expect(screen.getByRole('status')).toHaveTextContent('2 / 3')
})
it('keeps empty and reduced page ranges within bounds', () => {
  const change = vi.fn(), { rerender } = render(<Pager page={9} pages={2} onChange={change} />)
  expect(screen.getByRole('status')).toHaveTextContent('2 / 2')
  rerender(<Pager page={0} pages={0} onChange={change} />)
  expect(screen.getByRole('status')).toHaveTextContent('1 / 1')
  expect(screen.getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
})
it('recomputes page size from available content height and disconnects on unmount', () => {
  let resize: ResizeObserverCallback = () => {}
  const disconnect = vi.fn(), observe = vi.fn()
  globalThis.ResizeObserver = class { constructor(callback: ResizeObserverCallback) { resize = callback } observe = observe; disconnect = disconnect; unobserve = vi.fn() }
  function List({ rowHeight }: { rowHeight: number }) {
    const { containerRef, pageSize } = usePageSize(rowHeight)
    return <div ref={containerRef} data-testid="list">{pageSize}</div>
  }
  const { rerender, unmount } = render(<List rowHeight={48} />)
  expect(observe).toHaveBeenCalledWith(screen.getByTestId('list'))
  const measure = (height: number) => act(() => resize([{ contentRect: { height } } as ResizeObserverEntry], {} as ResizeObserver))
  measure(250); expect(screen.getByTestId('list')).toHaveTextContent('5')
  measure(95); expect(screen.getByTestId('list')).toHaveTextContent('1')
  rerender(<List rowHeight={80} />); measure(240); expect(screen.getByTestId('list')).toHaveTextContent('3')
  measure(0); expect(screen.getByTestId('list')).toHaveTextContent('1')
  rerender(<List rowHeight={0} />); measure(240); expect(screen.getByTestId('list')).toHaveTextContent('1')
  unmount(); expect(disconnect).toHaveBeenCalledTimes(3)
})

it('does not oscillate around a row boundary and still responds to real resizing', () => {
  let resize: ResizeObserverCallback = () => {}
  globalThis.ResizeObserver = class { constructor(callback: ResizeObserverCallback) { resize = callback } observe() {} disconnect() {} unobserve() {} }
  function List() {
    const { containerRef, pageSize } = usePageSize(64)
    return <div ref={containerRef} data-testid="list">{pageSize}</div>
  }
  render(<List />)
  const measure = (height: number) => act(() => resize([{ contentRect: { height } } as ResizeObserverEntry], {} as ResizeObserver))
  measure(256); expect(screen.getByTestId('list')).toHaveTextContent('4')
  // A fractional loss must drop the last row rather than clip it. Subsequent
  // measurements around the same threshold must not keep adding it back.
  for (const height of [255.75, 256.25, 255.75, 256, 255.9, 257.9]) {
    measure(height); expect(screen.getByTestId('list')).toHaveTextContent('3')
  }
  measure(258); expect(screen.getByTestId('list')).toHaveTextContent('4')
  measure(256.1); expect(screen.getByTestId('list')).toHaveTextContent('4')
  measure(194); expect(screen.getByTestId('list')).toHaveTextContent('3')
  measure(514); expect(screen.getByTestId('list')).toHaveTextContent('8')
  measure(0); expect(screen.getByTestId('list')).toHaveTextContent('1')
})
it('makes a scroll area focusable and labelled only while it overflows', () => {
  let height = 100
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  let measure = () => {}
  globalThis.ResizeObserver = class { constructor(callback: () => void) { measure = callback } observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  render(<ScrollArea label="题目"><p>短内容</p></ScrollArea>)
  expect(screen.queryByRole('region', { name: '题目' })).toBeNull()
  height = 400
  act(() => measure())
  expect(screen.getByRole('region', { name: '题目' })).toHaveAttribute('tabindex', '0')
})

it('rechecks overflow when asynchronously loaded content replaces the initial children', () => {
  let height = 100
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  const { rerender } = render(<ScrollArea label="讲解"><p>读取中</p></ScrollArea>)
  expect(screen.queryByRole('region', { name: '讲解' })).toBeNull()
  height = 600
  rerender(<ScrollArea label="讲解"><article>载入的长讲解</article></ScrollArea>)
  expect(screen.getByRole('region', { name: '讲解' })).toHaveAttribute('tabindex', '0')
})
