import { useRef, useState } from 'react'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  MemoryRouter,
  Link,
  Route,
  Routes,
  Outlet,
  useLocation,
} from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ContextMenuProvider } from './ContextMenuProvider'
import { useContextMenuRegion, menuPosition } from './contextMenuRegistry'
import {
  SelectionTranslate,
  type TranslateServices,
} from '../reading/SelectionTranslate'
import { TranscriptReading } from '../reading/TranscriptReading'
import { PlayerProvider } from '../shell/PlayerProvider'
import { wordsApi, frhelperApi, examplesApi } from '../api'

const rangeRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getBoundingClientRect',
)
const services: TranslateServices = {
  translate: vi.fn(() =>
    Promise.resolve({
      kind: 'lexical' as const,
      selection: 'poète',
      lemma: 'poète',
      partOfSpeech: '名词',
      gender: 'm' as const,
      meaningZh: '诗人',
      translationZh: '',
      noteZh: '',
      cached: false,
    }),
  ),
  speak: vi.fn(() => Promise.resolve(new Blob())),
}
function Frame() {
  const location = useLocation()
  return (
    <ContextMenuProvider route={location.pathname} enabled>
      <nav>
        <Link to="/a">阅读 A</Link>
        <Link to="/b">词库 B</Link>
        <Link to="/quiz">测验</Link>
      </nav>
      <Outlet />
    </ContextMenuProvider>
  )
}
function Reading() {
  const root = useRef<HTMLElement>(null)
  return (
    <>
      <SelectionTranslate root={root} services={services} contextMenus />
      <article ref={root}>
        <p lang="fr" tabIndex={0}>
          Le poète arrive.
        </p>
        <p lang="zh">正文说明</p>
        <input aria-label="阅读搜索" defaultValue="poète" />
      </article>
      <aside tabIndex={0}>目录区域</aside>
    </>
  )
}
function Words() {
  const root = useRef<HTMLElement>(null)
  useContextMenuRegion(root, () => [
    { id: 'favorite', label: '收藏 B', run: vi.fn() },
    { id: 'disabled', label: '不可用', disabled: true },
    { id: 'copy', label: '复制 B', run: vi.fn() },
  ])
  return (
    <section ref={root}>
      <button>词条 B</button>
      <textarea aria-label="修改词条" />
      <div contentEditable suppressContentEditableWarning>
        编辑文字
      </div>
    </section>
  )
}
function setup() {
  return render(
    <MemoryRouter initialEntries={['/a']}>
      <PlayerProvider>
        <Routes>
          <Route element={<Frame />}>
            <Route path="/a" element={<Reading />} />
            <Route path="/b" element={<Words />} />
            <Route
              path="/quiz"
              element={
                <p tabIndex={0} lang="fr">
                  Question secrète.
                </p>
              }
            />
          </Route>
        </Routes>
      </PlayerProvider>
    </MemoryRouter>,
  )
}
function selectWord() {
  const paragraph = screen.getByText('Le poète arrive.')
  const range = document.createRange()
  range.setStart(paragraph.firstChild!, 3)
  range.setEnd(paragraph.firstChild!, 8)
  window.getSelection()!.removeAllRanges()
  window.getSelection()!.addRange(range)
  return paragraph
}
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(30, 30, 250, 60),
  )
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(40, 50, 80, 20),
  })
  vi.spyOn(wordsApi, 'list').mockResolvedValue([])
  vi.spyOn(frhelperApi, 'status').mockResolvedValue({ available: false })
})
afterEach(() => {
  cleanup()
  window.getSelection()?.removeAllRanges()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  if (rangeRect)
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', rangeRect)
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

it('isolates A reading actions from B and removes every action on a quiz route', async () => {
  const user = userEvent.setup()
  setup()
  fireEvent.contextMenu(selectWord(), { clientX: 150, clientY: 100 })
  expect(screen.getByRole('menuitem', { name: '翻译' })).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: '收藏 B' })).toBeNull()
  await user.click(screen.getByRole('link', { name: '词库 B' }))
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.contextMenu(screen.getByText('词条 B'))
  expect(screen.getByRole('menuitem', { name: '收藏 B' })).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: '翻译' })).toBeNull()
  await user.click(screen.getByRole('link', { name: '测验' }))
  const quiz = screen.getByText('Question secrète.')
  expect(fireEvent.contextMenu(quiz)).toBe(true)
  fireEvent.pointerUp(quiz)
  fireEvent.keyDown(quiz, { key: 'F10', shiftKey: true })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.queryByRole('toolbar', { name: '划词工具' })).toBeNull()
})

it('retains system menus in inputs, editable content, navigation and undeclared regions', async () => {
  const user = userEvent.setup()
  setup()
  fireEvent.contextMenu(selectWord())
  expect(screen.getByRole('menu')).toBeVisible()
  expect(fireEvent.contextMenu(screen.getByText('正文说明'))).toBe(true)
  expect(screen.queryByRole('menu')).toBeNull()
  window.getSelection()?.removeAllRanges()
  for (const target of [
    screen.getByLabelText('阅读搜索'),
    screen.getByText('目录区域'),
    screen.getByText('正文说明'),
    screen.getByRole('link', { name: '阅读 A' }),
  ]) {
    expect(fireEvent.contextMenu(target)).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  }
  await user.click(screen.getByRole('link', { name: '词库 B' }))
  for (const target of [
    screen.getByLabelText('修改词条'),
    screen.getByText('编辑文字'),
  ]) {
    expect(fireEvent.contextMenu(target)).toBe(true)
    fireEvent.keyDown(target, { key: 'F10', shiftKey: true })
    expect(screen.queryByRole('menu')).toBeNull()
  }
})

it('supports Shift+F10, skips disabled rows, executes Enter and restores focus on Esc', async () => {
  const user = userEvent.setup()
  setup()
  await user.click(screen.getByRole('link', { name: '词库 B' }))
  const trigger = screen.getByRole('button', { name: '词条 B' })
  trigger.focus()
  await user.keyboard('{Shift>}{F10}{/Shift}')
  expect(screen.getByRole('menuitem', { name: '收藏 B' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: '复制 B' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(trigger).toHaveFocus()
  fireEvent.keyDown(trigger, { key: 'ContextMenu' })
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  expect(trigger).toHaveFocus()
})

it('morphs the same menu surface into the existing translation card and reuses word saving', async () => {
  const add = vi.spyOn(wordsApi, 'add').mockResolvedValue({} as never)
  const user = userEvent.setup()
  setup()
  fireEvent.contextMenu(selectWord())
  const surface = screen.getByRole('menu')
  expect(services.translate).not.toHaveBeenCalled()
  await user.click(screen.getByRole('menuitem', { name: '加入词汇库' }))
  const dialog = await screen.findByRole('dialog', { name: '划词翻译' })
  expect(dialog.closest('.menu1-surface')).toBe(surface)
  expect(await within(dialog).findByText('诗人')).toBeVisible()
  await waitFor(() => expect(add).toHaveBeenCalledOnce())
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ lemma: 'poète', meaningZh: '诗人' }),
  )
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(fireEvent.contextMenu(within(dialog).getByLabelText('修改划选文字'))).toBe(true)
  expect(screen.getByRole('dialog', { name: '划词翻译' })).toBe(dialog)
})

it('keeps a failed async operation available for retry', async () => {
  function Failure() {
    const root = useRef<HTMLDivElement>(null)
    useContextMenuRegion(root, () => [
      {
        id: 'fail',
        label: '失败动作',
        run: () => Promise.reject(new Error('保存失败')),
      },
    ])
    return (
      <div ref={root} tabIndex={0}>
        操作区域
      </div>
    )
  }
  render(
    <ContextMenuProvider route="/a" enabled>
      <Failure />
    </ContextMenuProvider>,
  )
  fireEvent.contextMenu(screen.getByText('操作区域'))
  fireEvent.click(screen.getByRole('menuitem', { name: '失败动作' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
  expect(screen.getByRole('menuitem')).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

it('flips at viewport edges while keeping the surface in bounds', () => {
  expect(
    menuPosition(
      { x: 980, y: 680 },
      { width: 200, height: 150 },
      { width: 1000, height: 700 },
    ),
  ).toEqual({ left: 780, top: 530, origin: 'right bottom' })
  expect(
    menuPosition(
      { x: 2, y: 2 },
      { width: 200, height: 150 },
      { width: 1000, height: 700 },
    ),
  ).toEqual({ left: 8, top: 8, origin: 'left top' })
})

it('offers sentence collection only for a sentence and uses the existing collection events', async () => {
  const add = vi.spyOn(examplesApi, 'add').mockResolvedValue({} as never)
  vi.mocked(services.translate)
    .mockResolvedValueOnce({
      kind: 'sentence',
      selection: 'Le poète arrive.',
      lemma: '',
      partOfSpeech: '',
      gender: '',
      meaningZh: '',
      translationZh: '诗人来了。',
      noteZh: '',
      cached: false,
    })
    .mockResolvedValueOnce({
      kind: 'sentence',
      selection: 'Le poète arrive.',
      lemma: '',
      partOfSpeech: '',
      gender: '',
      meaningZh: '',
      translationZh: '诗人来了。',
      noteZh: '',
      cached: false,
    })
  const user = userEvent.setup()
  setup()
  const paragraph = screen.getByText('Le poète arrive.')
  const range = document.createRange()
  range.selectNodeContents(paragraph)
  window.getSelection()!.addRange(range)
  fireEvent.contextMenu(paragraph)
  expect(screen.queryByRole('menuitem', { name: '加入词汇库' })).toBeNull()
  await user.click(screen.getByRole('menuitem', { name: '收藏为例句' }))
  await waitFor(() =>
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'collect', text: 'Le poète arrive.' }),
    ),
  )
  await waitFor(() =>
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'translate',
        translationZh: '诗人来了。',
      }),
    ),
  )
})

it('gives the place to the region around it when the nearest region offers nothing there', () => {
  const outer = vi.fn(), inner = vi.fn()
  function Nested({ offer }: { offer: boolean }) {
    const page = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null)
    useContextMenuRegion(page, () => [{ id: 'page', label: '页面动作', run: outer }])
    useContextMenuRegion(card, () => (offer ? [{ id: 'card', label: '卡片动作', run: inner }] : []))
    return (
      <div ref={page}>
        <div ref={card}>卡片文字</div>
      </div>
    )
  }
  const { rerender } = render(
    <ContextMenuProvider route="/a" enabled>
      <Nested offer />
    </ContextMenuProvider>,
  )
  fireEvent.contextMenu(screen.getByText('卡片文字'))
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['卡片动作'])
  fireEvent.keyDown(document, { key: 'Escape' })
  rerender(
    <ContextMenuProvider route="/a" enabled>
      <Nested offer={false} />
    </ContextMenuProvider>,
  )
  fireEvent.contextMenu(screen.getByText('卡片文字'))
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['页面动作'])
})

it('keeps the page menu off the parts a page marks as its own, and offers no reading aloud for a stem with blanks', () => {
  function Practice() {
    const root = useRef<HTMLElement>(null)
    return (
      <>
        <SelectionTranslate root={root} services={services} contextMenus skip="[data-no-model]" />
        <article ref={root}>
          <p lang="fr">Elle écoute la radio.</p>
          <p lang="fr">Elle ____ la radio.</p>
          <div data-no-model>
            <p lang="fr">Texte du manuel.</p>
          </div>
        </article>
      </>
    )
  }
  render(
    <MemoryRouter>
      <PlayerProvider>
        <ContextMenuProvider route="/session" enabled>
          <Practice />
        </ContextMenuProvider>
      </PlayerProvider>
    </MemoryRouter>,
  )
  fireEvent.contextMenu(screen.getByText('Elle écoute la radio.'))
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['朗读本段'])
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(fireEvent.contextMenu(screen.getByText('Elle ____ la radio.'))).toBe(true)
  expect(screen.queryByRole('menuitem')).toBeNull()
  expect(fireEvent.contextMenu(screen.getByText('Texte du manuel.'))).toBe(true)
  expect(screen.queryByRole('menuitem')).toBeNull()
})

it('offers only paragraph speech when the body has no selection or explanation capability', () => {
  setup()
  fireEvent.contextMenu(screen.getByText('Le poète arrive.'))
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent),
  ).toEqual(['朗读本段'])
})

it('uses only opacity frames when reduced motion is enabled', () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList)
  const previous = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'animate',
  )
  const animate = vi.fn(() => ({
    cancel: vi.fn(),
    finish: vi.fn(),
    onfinish: null,
  }))
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: animate,
  })
  try {
    setup()
    fireEvent.contextMenu(selectWord())
    expect(animate).toHaveBeenCalledWith(
      [{ opacity: 0 }, { opacity: 1 }],
      expect.objectContaining({ duration: 150 }),
    )
    fireEvent.keyDown(screen.getByRole('menuitem', { name: '翻译' }), {
      key: 'Escape',
    })
    expect(animate).toHaveBeenLastCalledWith(
      expect.arrayContaining([{ opacity: 0 }]),
      expect.objectContaining({ duration: 150 }),
    )
  } finally {
    if (previous)
      Object.defineProperty(HTMLElement.prototype, 'animate', previous)
    else Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  }
})

it('does not intercept any menu when the preview provider is disabled', () => {
  render(
    <ContextMenuProvider route="/b" enabled={false}>
      <Words />
    </ContextMenuProvider>,
  )
  const trigger = screen.getByRole('button', { name: '词条 B' })
  expect(fireEvent.contextMenu(trigger)).toBe(true)
  fireEvent.keyDown(trigger, { key: 'ContextMenu' })
  expect(screen.queryByRole('menu')).toBeNull()
})

it('registers a body that appears after the initial loading render', () => {
  function DelayedBody() {
    const root = useRef<HTMLDivElement>(null)
    const [loaded, setLoaded] = useState(false)
    useContextMenuRegion(root, () => [{ id: 'loaded', label: '已载入的动作' }])
    return (
      <>
        <button onClick={() => setLoaded(true)}>显示正文</button>
        {loaded && <div ref={root}>后载入的正文</div>}
      </>
    )
  }
  render(
    <ContextMenuProvider route="/a" enabled>
      <DelayedBody />
    </ContextMenuProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: '显示正文' }))
  fireEvent.contextMenu(screen.getByText('后载入的正文'))
  expect(screen.getByRole('menuitem', { name: '已载入的动作' })).toBeVisible()
})

it('opens the completed listening transcript menu from its keyboard focus target', () => {
  const view = render(
    <PlayerProvider>
      <ContextMenuProvider route="/listening" enabled>
        <TranscriptReading text="Le poète arrive." blindEvidence={[]} />
      </ContextMenuProvider>
    </PlayerProvider>,
  )
  const body = view.container.querySelector<HTMLElement>(
    '[data-transcript-reading]',
  )!
  body.focus()
  fireEvent.keyDown(body, { key: 'F10', shiftKey: true })
  expect(screen.getByRole('menuitem', { name: '朗读本段' })).toHaveFocus()
  expect(screen.queryByRole('menuitem', { name: '讲解本段' })).toBeNull()
})
