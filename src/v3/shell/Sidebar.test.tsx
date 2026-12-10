import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlayerProvider } from './PlayerProvider'
import { usePlayer } from './playerContext'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { StepContext } from './stepContext'
import { LAST_TAB_STORE } from './navigation'

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { store.set(key, value) }),
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function Shell({ initiallyCollapsed }: { initiallyCollapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initiallyCollapsed)
  const location = useLocation()
  const { player } = usePlayer()
  return <><button onClick={() => player.load({ src: '/authored.wav', title: '自编盲听', playLabel: '播放第一遍' })}>载入盲听</button>
    <Sidebar collapsed={collapsed} toggle={() => setCollapsed(!collapsed)} /><Topbar />
    <output aria-label="当前路径">{location.pathname}{location.search}</output></>
}
function renderShell(path = '/', collapsed = true) { return render(<MemoryRouter initialEntries={[path]}><PlayerProvider><Shell initiallyCollapsed={collapsed} /></PlayerProvider></MemoryRouter>) }

it('lists six entries on one level, each a link, and marks the entry that owns the current page', () => {
  renderShell('/library/textbooks/x/3', false)
  const nav = screen.getByRole('navigation', { name: '主导航' })
  expect(within(nav).getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual(['今天', '书架', '盲听', '练习', '我的', 'AI'])
  expect(within(nav).queryByRole('button')).not.toBeInTheDocument()
  // 设置 is not a place: a button at the sidebar's foot that opens a sheet.
  expect(screen.getByRole('button', { name: '设置' })).toHaveAttribute('aria-haspopup', 'dialog')
  expect(within(nav).getByRole('link', { name: '书架' })).toHaveAttribute('aria-current', 'page')
  expect(within(nav).getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toHaveLength(1)
  // Every entry carries an icon, which is all that stays when the sidebar is collapsed.
  for (const link of within(nav).getAllByRole('link')) expect(link.querySelector('svg')).not.toBeNull()
})

it('shows an entry\'s tabs in the toolbar, and the way back instead of them on a deeper page', async () => {
  renderShell('/library/literature', false)
  const user = userEvent.setup()
  const tabs = screen.getByRole('navigation', { name: '本区页签' })
  expect(within(tabs).getAllByRole('link').map((link) => link.textContent)).toEqual(['课本', '文学', '电影手册', '书库'])
  expect(within(tabs).getByRole('link', { name: '文学' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('link', { name: /^返回/u })).not.toBeInTheDocument()
  await user.click(within(tabs).getByRole('link', { name: '课本' }))
  expect(screen.getByLabelText('当前路径')).toHaveTextContent('/library/textbooks')
  cleanup()
  renderShell('/library/textbooks/x/3', false)
  expect(screen.queryByRole('navigation', { name: '本区页签' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: '返回目录' }))
  expect(screen.getByLabelText('当前路径')).toHaveTextContent('/library/textbooks/x')
  await user.click(screen.getByRole('link', { name: '返回课本' }))
  expect(screen.getByLabelText('当前路径')).toHaveTextContent('/library/textbooks')
  expect(screen.getByRole('navigation', { name: '本区页签' })).toBeInTheDocument()
})

it('goes back to where a step was started from', () => {
  renderShell('/session?mode=today', false)
  expect(screen.getByRole('link', { name: '返回今天' })).toHaveAttribute('href', '/')
  cleanup()
  renderShell('/session?source=point&point=x', false)
  expect(screen.getByRole('link', { name: '返回语法与错题' })).toHaveAttribute('href', '/practice')
  expect(screen.getByRole('link', { name: '练习' })).toHaveAttribute('aria-current', 'page')
})

it('opens an entry on the tab it was last left on', async () => {
  renderShell('/', false)
  const user = userEvent.setup()
  await user.click(screen.getByRole('link', { name: '书架' }))
  expect(screen.getByLabelText('当前路径')).toHaveTextContent('/library/textbooks')
  await user.click(screen.getByRole('link', { name: '电影手册' }))
  expect(JSON.parse(localStorage.getItem(LAST_TAB_STORE)!)).toEqual({ '/library': '/library/cahiers' })
  await user.click(screen.getByRole('link', { name: '今天' }))
  expect(screen.getByRole('link', { name: '书架' })).toHaveAttribute('href', '/library/cahiers')
})

it('keeps one playable topbar audio across sidebar toggles', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  renderShell()
  const user = userEvent.setup()
  expect(screen.queryByRole('region', { name: '音频播放' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '载入盲听' }))
  expect(play).not.toHaveBeenCalled()
  const first = screen.getByRole('button', { name: '播放第一遍' })
  expect(first).toHaveAttribute('id', 'global-play')
  first.focus(); await user.keyboard('{Enter}')
  expect(play).toHaveBeenCalledOnce()
  const audio = document.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 60 }); fireEvent.durationChange(audio)
  audio.currentTime = 13; fireEvent.timeUpdate(audio)
  // The capsule shows the time left.
  expect(screen.getByRole('region', { name: '音频播放' })).toHaveTextContent('−0:47')
  const pause = screen.getByRole('button', { name: '暂停' })
  await user.click(screen.getByRole('button', { name: '展开左栏' }))
  expect(screen.getByRole('button', { name: '暂停' })).toBe(pause)
  expect(within(screen.getByRole('complementary', { name: '学习侧栏' })).queryByRole('region', { name: '音频播放' })).not.toBeInTheDocument()
  expect(document.querySelectorAll('audio')).toHaveLength(1)
})

it('shows the step title and progress without the former skill hint', () => {
  render(<MemoryRouter><PlayerProvider><StepContext.Provider value={{ step: { title: '语言聚焦', progress: '4/16', skill: '语法' }, report: vi.fn(), clear: vi.fn() }}><Topbar /></StepContext.Provider></PlayerProvider></MemoryRouter>)
  expect(screen.getByRole('banner', { name: '学习工具栏' })).toHaveTextContent('语言聚焦 · 4/16')
  expect(screen.queryByText(/本步练/)).not.toBeInTheDocument()
})
