import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exampleState, type ExampleEvent } from '@/learn/examples.mjs'
import { examplesApi } from '../api'
import { ExampleText } from './marks'
import { anchorRange, sourceUrl } from './anchors'
import { ExamplesPage } from './Examples'
import { ContextMenuProvider } from '../ui/ContextMenuProvider'
import { DailyExample } from './DailyExample'
import { DailySentence } from '../pages/Today'

const at = '2026-10-22T00:00:00Z', id = `ex-${'c'.repeat(64)}`
const ref = { kind: 'literature' as const, id: 'invented', label: 'Une histoire', paragraph: 0 }
const collected: ExampleEvent = { type: 'collect', exampleId: id, itemId: id, sourceRef: ref, at, sessionId: 'test', text: 'Elle marche près du fleuve.', translationZh: '她在河边走。', style: 'underline', anchor: 'Elle marche près du fleuve.' }
let events: ExampleEvent[]
beforeEach(() => {
  events = [collected]
  vi.spyOn(examplesApi, 'list').mockImplementation(() => Promise.resolve(exampleState(events)))
  vi.spyOn(examplesApi, 'add').mockImplementation((event) => { events.push(event); window.dispatchEvent(new Event('parcours:examples-changed')); return Promise.resolve(event) })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
describe('anchors and source links', () => {
  it('matches normalized whitespace but skips changed or ambiguous anchors and never replaces source text', () => {
    expect(anchorRange('Un\n mot arrive.', 'Un mot')).toEqual({ start: 0, end: 7 })
    expect(anchorRange('☀️ 🌞 Un mot.', 'Un mot.')).toEqual({ start: 6, end: 13 })
    expect(anchorRange('Un mot. Un mot.', 'Un mot.')).toBeUndefined()
    expect(anchorRange('Elle marche.', 'Il marche.')).toBeUndefined()
    const item = exampleState([collected, { ...collected, type: 'edit', text: 'Il marche près du fleuve.' }]).examples[0]
    const { container } = render(<p><ExampleText text={collected.text!} sourceRef={ref} examples={[item]} /></p>)
    expect(container.querySelector('.is-underline')).toHaveTextContent(collected.text!)
    expect(container).not.toHaveTextContent('Il marche')
    expect(sourceUrl(item)).toBe(`/library/literature/invented?example=${id}&paragraph=0`)
  })
})
describe('example library controls', () => {
  it('hides the whole daily card when no eligible textbook sentence is returned, including after library changes', async () => {
    const daily = vi.spyOn(examplesApi, 'daily').mockResolvedValue(exampleState(events))
    const { container } = render(<DailyExample />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
    expect(screen.queryByRole('region', { name: '今日例句' })).not.toBeInTheDocument()
    fireEvent(window, new Event('parcours:examples-changed'))
    await waitFor(() => expect(daily).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText(collected.text!)).not.toBeInTheDocument()
  })
  it('filters, edits, clears outdated translation and requires explicit deletion confirmation', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><ExamplesPage /></MemoryRouter>)
    const detail = screen.getByRole('region', { name: '例句详情' })
    const row = (await within(detail).findByText(collected.text!)).closest('li')!
    await user.click(within(row).getByRole('button', { name: '收藏' }))
    await waitFor(() => expect(events.at(-1)?.type).toBe('favorite'))
    await user.click(within(row).getByRole('button', { name: '改文字' }))
    await user.clear(screen.getByRole('textbox', { name: '修改例句' }))
    await user.type(screen.getByRole('textbox', { name: '修改例句' }), 'Il marche près du fleuve.')
    await user.click(screen.getByRole('button', { name: '保存修改' }))
    expect(await within(detail).findByText('Il marche près du fleuve.')).toBeVisible()
    expect(screen.queryByText('她在河边走。')).not.toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: '出处类型' }), 'magazine')
    expect(screen.queryAllByText('Il marche près du fleuve.')).toHaveLength(0); expect(within(detail).queryByText('Il marche près du fleuve.')).not.toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: '出处类型' }), 'all')
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(events.some((e) => e.type === 'remove')).toBe(false)
    await user.click(screen.getByRole('button', { name: '保留例句' }))
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(screen.queryAllByText('Il marche près du fleuve.')).toHaveLength(0))
  })
  it('removes an example from its context menu only after the same confirmation as the row', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><ContextMenuProvider route="/examples" enabled><ExamplesPage /></ContextMenuProvider></MemoryRouter>)
    const list = await screen.findByRole('list', { name: '例句列表' })
    const open = () => fireEvent.contextMenu(within(list).getByText(collected.text!), { clientX: 120, clientY: 80 })
    open()
    await user.click(screen.getByRole('menuitem', { name: '删除例句' }))
    const confirm = await screen.findByRole('group', { name: '确认删除例句' })
    expect(within(confirm).getByRole('button', { name: '保留例句' })).toHaveFocus()
    await user.click(within(confirm).getByRole('button', { name: '保留例句' }))
    expect(events.some((e) => e.type === 'remove')).toBe(false)
    open()
    await user.click(screen.getByRole('menuitem', { name: '删除例句' }))
    await user.click(within(await screen.findByRole('group', { name: '确认删除例句' })).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'remove', exampleId: collected.exampleId }))
    await waitFor(() => expect(within(list).queryByText(collected.text!)).not.toBeInTheDocument())
  })
  it('keeps French hidden until reveal and only records a user self-assessment', async () => {
    events.push({ ...collected, type: 'favorite', at: '2020-01-01T00:00:00Z' })
    const user = userEvent.setup()
    render(<MemoryRouter><ExamplesPage /></MemoryRouter>)
    await user.click(await screen.findByRole('button', { name: '例句回想（1 条到期）' }))
    expect(screen.queryByText(collected.text!)).not.toBeInTheDocument()
    expect(screen.getByText('她在河边走。')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '看原句' }))
    expect(screen.getByText(collected.text!)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '没记得' }))
    expect(await screen.findByRole('status')).toHaveTextContent('这组例句回想完成了')
    expect(events.at(-1)).toMatchObject({ type: 'review', result: 'forgot', exampleId: id })
    expect(events.at(-1)).not.toHaveProperty('correct')
  })
  it('reveals and hides cached Chinese through a named icon button without retranslating', async () => {
    const user = userEvent.setup()
    const date = new Date().toLocaleDateString('sv-SE')
    events.push({ ...collected, type: 'daily', date })
    const daily = vi.spyOn(examplesApi, 'daily').mockImplementation(() => Promise.resolve(exampleState(events)))
    const fetcher = vi.spyOn(globalThis, 'fetch')
    render(<DailyExample />)
    await screen.findByText(collected.text!)
    const translation = screen.getByText('她在河边走。')
    const toggle = screen.getByRole('button', { name: '看中文' })
    expect(translation).not.toBeVisible()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAttribute('aria-controls', translation.parentElement!.id)
    await user.click(toggle)
    expect(screen.getByRole('button', { name: '收起中文' })).toBe(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(translation).toBeVisible()
    await user.click(toggle)
    expect(screen.getByRole('button', { name: '看中文' })).toBe(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(translation).not.toBeVisible()
    expect(screen.getByRole('button', { name: `朗读 ‹${collected.text}›` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '收藏' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('heading', { name: '今日例句' })).not.toBeInTheDocument()
    expect(screen.queryByText('Une histoire')).not.toBeInTheDocument()
    expect(daily.mock.calls[0][0]).toBe(date)
    expect(daily.mock.calls[0][2]?.sourceRef.kind).toBe('literature')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('offers the daily sentence\'s own three buttons, a copy and the way to 例句 from its context menu, and leaves selected words to the page', async () => {
    const user = userEvent.setup()
    const date = new Date().toLocaleDateString('sv-SE')
    events.push({ ...collected, type: 'daily', date })
    vi.spyOn(examplesApi, 'daily').mockImplementation(() => Promise.resolve(exampleState(events)))
    render(<MemoryRouter><ContextMenuProvider route="/" enabled><DailySentence /></ContextMenuProvider></MemoryRouter>)
    const sentence = await screen.findByText(collected.text!)
    const open = () => fireEvent.contextMenu(sentence, { clientX: 120, clientY: 80 })
    open()
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['看中文', '朗读', '收藏', '拷贝例句', '去例句'])
    // The menu presses the card's button: the same Chinese, the same label afterwards.
    await user.click(screen.getByRole('menuitem', { name: '看中文' }))
    expect(screen.getByText('她在河边走。')).toBeVisible()
    open()
    expect(screen.getByRole('menuitem', { name: '收起中文' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: '收藏' }))
    await waitFor(() => expect(events.at(-1)?.type).toBe('favorite'))
    open()
    await user.click(screen.getByRole('menuitem', { name: '拷贝例句' }))
    // user-event stands in for the clipboard.
    expect(await navigator.clipboard.readText()).toBe(collected.text)
    // With words selected in the sentence this menu stands aside (the page's French menu takes them).
    const range = document.createRange()
    range.selectNodeContents(sentence)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    expect(fireEvent.contextMenu(sentence)).toBe(true)
    expect(screen.queryByRole('menuitem')).toBeNull()
    window.getSelection()!.removeAllRanges()
  })
  it('sends an untranslated daily sentence to translation only after the learner asks for Chinese', async () => {
    const user = userEvent.setup()
    const date = new Date().toLocaleDateString('sv-SE')
    events = [{ ...collected, translationZh: undefined }, { ...collected, type: 'daily', date, translationZh: undefined }]
    vi.spyOn(examplesApi, 'daily').mockImplementation(() => Promise.resolve(exampleState(events)))
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ translationZh: '她在河边走。' }), { status: 200 })))
    render(<DailyExample />)
    await screen.findByText(collected.text!)
    // Give any mount-time follow-up a chance to run: nothing may go to the translation service yet.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(fetcher).not.toHaveBeenCalled()
    expect(events.some((e) => e.type === 'translate')).toBe(false)

    await user.click(screen.getByRole('button', { name: '看中文' }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    expect(fetcher.mock.calls[0][0]).toBe('/api/translate/selection')
    expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toMatchObject({ selection: collected.text, mode: 'sentence' })
    expect(await screen.findByText('她在河边走。')).toBeVisible()
    expect(events.at(-1)).toMatchObject({ type: 'translate', translationZh: '她在河边走。' })

    // Hiding and showing again reuses the saved translation.
    await user.click(screen.getByRole('button', { name: '收起中文' }))
    await user.click(screen.getByRole('button', { name: '看中文' }))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('offers 补翻译 after a failed translation and retries only on that click', async () => {
    const user = userEvent.setup()
    const date = new Date().toLocaleDateString('sv-SE')
    events = [{ ...collected, translationZh: undefined }, { ...collected, type: 'daily', date, translationZh: undefined }]
    vi.spyOn(examplesApi, 'daily').mockImplementation(() => Promise.resolve(exampleState(events)))
    const fetcher = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(new Response(JSON.stringify({ error: '翻译服务暂时不可用。' }), { status: 503 })))
      .mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ translationZh: '她在河边走。' }), { status: 200 })))
    render(<DailyExample />)
    await screen.findByText(collected.text!)
    expect(fetcher).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '看中文' }))
    expect(await screen.findByText(/翻译服务暂时不可用/u)).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: '补翻译' }))
    expect(await screen.findByText('她在河边走。')).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
