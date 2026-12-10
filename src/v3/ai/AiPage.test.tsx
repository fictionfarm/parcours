import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useMemo, useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { LearnSettings } from '../learn/types'
import { uploadedBooksApi, type ProcessEvent, type UploadedBookSummary } from '../learn/uploadedBooks'
import { Sidebar } from '../shell/Sidebar'
import { AiPage } from './AiPage'
import type { AiChatEvent } from './api'

// Every chat, model name and book below is made up for the test; nothing is sent anywhere.
const catalog = { checkModel: 'deepseek-flash', services: [
  { service: 'deepseek', name: 'DeepSeek', available: true },
  { service: 'claude', name: 'Claude', available: true },
  { service: 'codex', name: 'Codex', available: false, reason: '本机没有登录 Codex' },
] }
const baseModels: Record<string, object> = {
  deepseek: { service: 'deepseek', models: [{ id: 'deepseek-v4-pro', label: 'deepseek-v4-pro' }, { id: 'deepseek-flash', label: 'deepseek-flash' }] },
  claude: { service: 'claude', models: [{ id: 'claude-test-large', label: 'claude-test-large' }] },
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** An NDJSON body the test writes to line by line. */
function liveStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c } })
  return {
    response: new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }),
    push: (event: AiChatEvent) => act(async () => { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); await new Promise((resolve) => setTimeout(resolve, 0)) }),
    close: () => act(async () => { controller.close(); await new Promise((resolve) => setTimeout(resolve, 0)) }),
  }
}

type Chat = (init: RequestInit) => Response | Promise<Response>
let modelLists: Record<string, object>
let chatReply: Chat
let extra: (method: string, url: URL) => Response | undefined
const fetchMock = vi.fn<typeof globalThis.fetch>()
beforeEach(() => {
  modelLists = { ...baseModels }
  extra = () => undefined
  chatReply = () => json({ error: '测试没有准备回复。' }, 500)
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input, 'http://test.local'), method = (init?.method ?? 'GET').toUpperCase()
    const custom = extra(method, url)
    if (custom) return custom
    if (url.pathname === '/api/ai/models') {
      const service = url.searchParams.get('service')
      return json(service ? modelLists[service] : catalog)
    }
    if (url.pathname === '/api/ai/chat' && method === 'POST') return chatReply(init!)
    if (url.pathname === '/api/ai/chats') return json({ chats: [] })
    return json({ error: `没有准备 ${method} ${url.pathname}` }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const saveSettings = vi.fn<(settings: Partial<LearnSettings>) => Promise<void>>()
function Harness({ initial }: { initial: LearnSettings }) {
  const [settings, setSettings] = useState(initial)
  const value = useMemo(() => ({
    records: { settings },
    saveSettings: async (next: Partial<LearnSettings>) => { setSettings((current) => ({ ...current, ...next })); await saveSettings(next) },
    recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(),
    recordSpeaking: vi.fn(), recordWriting: vi.fn(), flagItem: vi.fn(), reload: vi.fn(), flush: vi.fn(),
  }) as unknown as RecordsState, [settings])
  return <RecordsContext.Provider value={value}><AiPage /></RecordsContext.Provider>
}
// StrictMode as in appRoot.tsx: effects mount twice in development, so mount guards must reset.
const show = (settings: LearnSettings = {}) => render(<StrictMode><MemoryRouter initialEntries={['/ai']}><Harness initial={settings} /></MemoryRouter></StrictMode>)
const ready = (label = 'DeepSeek › deepseek-v4-pro') => screen.findByRole('button', { name: label })
const book = (overrides: Partial<UploadedBookSummary> = {}): UploadedBookSummary => ({ id: 'book-abcdefabcdefabcd', kind: 'magazine', title: 'Revue de test', author: '', format: 'pdf',
  importedAt: '2026-12-04T08:00:00.000Z', paragraphCount: 20, pageCount: 6, processing: { status: 'unprocessed' }, ...overrides })
const pdf = () => new File(['%PDF-1.4 test'], 'revue-de-test.pdf', { type: 'application/pdf' })
async function attach(user: ReturnType<typeof userEvent.setup>, file = pdf()) {
  await user.upload(screen.getByLabelText('选择要做成杂志或书的文件（PDF 或 EPUB）'), file)
  return screen.getByRole('region', { name: `文件 ${file.name}` })
}

describe('AI 页', () => {
  it('is reached from the sidebar after 我的 and shows no visible title', async () => {
    render(<MemoryRouter initialEntries={['/ai']}><Sidebar collapsed={false} toggle={() => undefined} /><Harness initial={{}} /></MemoryRouter>)
    const nav = screen.getByRole('navigation', { name: '主导航' })
    const entry = within(nav).getByRole('link', { name: 'AI' })
    expect(entry).toHaveAttribute('href', '/ai')
    expect(entry).toHaveAttribute('aria-current', 'page')
    await ready()
    const headings = screen.getAllByRole('heading')
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent('AI')
    expect(headings[0]).toHaveClass('sr-only')
  })

  it('lists only available services, defaults to the first model without saving, and saves a choice', async () => {
    modelLists.claude = { service: 'claude', models: [], error: 'Claude 的模型列表没有读到：网络不通' }
    const user = userEvent.setup()
    show()
    // 12-05: while the lists are read the box does not claim there is no model.
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveAttribute('placeholder', '正在读取模型…')
    const picker = await ready()
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveAttribute('placeholder', '问点什么，⌘↩ 发送')
    expect(saveSettings).not.toHaveBeenCalled()
    await user.click(picker)
    const menu = screen.getByRole('menu', { name: '模型' })
    expect(within(menu).getByRole('group', { name: 'DeepSeek' })).toBeVisible()
    expect(within(menu).getByRole('group', { name: 'Claude' })).toHaveTextContent('Claude 的模型列表没有读到：网络不通')
    expect(within(menu).queryByRole('group', { name: 'Codex' })).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitemradio', { name: /codex/iu })).not.toBeInTheDocument()
    // Codex is no longer offered: not as a group, not as a note about why it is missing.
    expect(menu).not.toHaveTextContent('Codex')
    expect(within(menu).getByRole('menuitemradio', { name: 'deepseek-v4-pro' })).toHaveAttribute('aria-checked', 'true')
    await user.click(within(menu).getByRole('menuitemradio', { name: 'deepseek-flash' }))
    expect(saveSettings).toHaveBeenCalledWith({ aiChat: { service: 'deepseek', model: 'deepseek-flash' } })
    expect(await ready('DeepSeek › deepseek-flash')).toBeVisible()
  })

  it('uses the saved choice and says how to set up a service when none is available', async () => {
    show({ aiChat: { service: 'claude', model: 'claude-test-large' } })
    expect(await ready('Claude › claude-test-large')).toBeVisible()
    cleanup()
    extra = (_method, url) => url.pathname === '/api/ai/models' && !url.searchParams.get('service')
      ? json({ checkModel: 'deepseek-flash', services: catalog.services.map((entry) => ({ ...entry, available: false, reason: '没有密钥' })) }) : undefined
    show()
    expect(await screen.findByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  })

  it('asks a profile that chose Codex to choose again instead of answering with another service', async () => {
    saveSettings.mockClear()
    show({ aiChat: { service: 'codex', model: 'gpt-test' } })
    expect(await screen.findByRole('button', { name: '选择模型' })).toBeVisible()
    expect(await screen.findByText('以前选的 Codex 不再提供，请在工具栏里重选一个模型。')).toBeVisible()
    expect(screen.getByRole('textbox', { name: '消息' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    expect(saveSettings).not.toHaveBeenCalled()
  })
  it('streams a reply into place, names its model, and marks it 已停止 when stopped', async () => {
    const stream = liveStream()
    let signal: AbortSignal | undefined, body: unknown
    chatReply = (init) => { signal = init.signal ?? undefined; body = JSON.parse(init.body as string); return stream.response }
    const user = userEvent.setup()
    show()
    await ready()
    await user.type(screen.getByRole('textbox', { name: '消息' }), 'Comment dit-on « bonjour » le soir ?')
    await user.keyboard('{Meta>}{Enter}{/Meta}')
    expect(body).toEqual({ service: 'deepseek', model: 'deepseek-v4-pro', message: 'Comment dit-on « bonjour » le soir ?' })
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveValue('')
    await stream.push({ type: 'start', chatId: 'a1b2c3d4e5f60718', title: 'Comment dit-on « bonjour » le soir' })
    await stream.push({ type: 'delta', text: '晚上见面说 ' })
    await stream.push({ type: 'delta', text: '**Bonsoir**。' })
    const thread = screen.getByRole('region', { name: '对话内容' })
    expect(thread).toHaveTextContent('晚上见面说 Bonsoir。')
    expect(within(thread).getByText('Bonsoir').tagName).toBe('STRONG')
    expect(screen.getByText('Comment dit-on « bonjour » le soir', { selector: '.ai-chat-title' })).toBeVisible()
    expect(within(thread).getByText(/DeepSeek › deepseek-v4-pro/u)).toBeVisible()
    await user.click(screen.getByRole('button', { name: '停止' }))
    expect(signal?.aborted).toBe(true)
    expect(thread).toHaveTextContent('已停止')
    expect(thread).toHaveTextContent('晚上见面说 Bonsoir。')
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
  })

  it('continues the same chat and shows a service error under the reply without retrying', async () => {
    const first = liveStream(), second = liveStream(), bodies: unknown[] = []
    const replies = [first, second]
    chatReply = (init) => { bodies.push(JSON.parse(init.body as string)); return replies.shift()!.response }
    const user = userEvent.setup()
    show()
    await ready()
    const box = screen.getByRole('textbox', { name: '消息' })
    await user.type(box, 'Bonjour'); await user.keyboard('{Meta>}{Enter}{/Meta}')
    await first.push({ type: 'start', chatId: 'a1b2c3d4e5f60718', title: 'Bonjour' })
    await first.push({ type: 'done', message: { role: 'assistant', text: 'Bonjour ! Je suis là pour t’aider.', service: 'deepseek', model: 'deepseek-v4-pro', at: '2026-12-04T08:00:00.000Z' } })
    await first.close()
    expect(screen.getByText('Bonjour ! Je suis là pour t’aider.').closest('[lang="fr"]')).not.toBeNull()
    await user.type(box, 'Encore'); await user.keyboard('{Meta>}{Enter}{/Meta}')
    expect(bodies[1]).toMatchObject({ chatId: 'a1b2c3d4e5f60718', message: 'Encore' })
    await second.push({ type: 'error', message: 'DeepSeek 账户余额不足。', code: 'quota' })
    await second.close()
    expect(screen.getByRole('alert')).toHaveTextContent('额度：DeepSeek 账户余额不足。')
    expect(bodies).toHaveLength(2)
  })

  it('keeps the typed text and shows the reason when the service refuses it before sending', async () => {
    const error = '模型 deepseek-imaginaire 不在列表里，请重新选择。'
    chatReply = () => json({ error }, 400)
    const user = userEvent.setup()
    show()
    await ready()
    const box = screen.getByRole('textbox', { name: '消息' })
    await user.type(box, 'Un texte collé pour le test')
    await user.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(error)
    expect(box).toHaveValue('Un texte collé pour le test')
    expect(screen.getByRole('region', { name: '对话内容' })).not.toHaveTextContent('Un texte collé')
  })

  it('opens a recent chat and deletes it only after confirming', async () => {
    let deleted = false
    extra = (method, url) => {
      if (url.pathname === '/api/ai/chats') return json({ chats: [{ id: 'a1b2c3d4e5f60718', title: 'Les articles partitifs', updatedAt: '2026-12-03T09:00:00.000Z', messageCount: 2 }] })
      if (url.pathname === '/api/ai/chats/a1b2c3d4e5f60718' && method === 'GET') return json({ id: 'a1b2c3d4e5f60718', title: 'Les articles partitifs', createdAt: '2026-12-03T08:00:00.000Z', updatedAt: '2026-12-03T09:00:00.000Z',
        messages: [{ role: 'user', text: '什么时候用 du？', at: '2026-12-03T08:00:00.000Z' }, { role: 'assistant', text: 'Je bois du café.', service: 'claude', model: 'claude-test-large', at: '2026-12-03T08:00:01.000Z', stopped: true }] })
      if (url.pathname === '/api/ai/chats/a1b2c3d4e5f60718' && method === 'DELETE') { deleted = true; return json({ deleted: true }) }
      return undefined
    }
    const user = userEvent.setup()
    show()
    await ready()
    const chats = screen.getByRole('navigation', { name: '对话' })
    await user.click(await within(chats).findByRole('button', { name: /Les articles partitifs/u }))
    const thread = screen.getByRole('region', { name: '对话内容' })
    expect(await within(thread).findByText('Je bois du café.')).toBeVisible()
    expect(thread).toHaveTextContent('Claude › claude-test-large · 已停止')
    await user.click(within(chats).getByRole('button', { name: '删除当前对话…' }))
    const ask = screen.getByRole('alertdialog', { name: '删除对话' })
    expect(ask).toHaveTextContent('删除对话「Les articles partitifs」？')
    expect(deleted).toBe(false)
    await user.click(within(ask).getByRole('button', { name: '取消' }))
    expect(deleted).toBe(false)
    expect(thread).toHaveTextContent('Je bois du café.')
    await user.click(within(chats).getByRole('button', { name: '删除当前对话…' }))
    await user.click(within(screen.getByRole('alertdialog', { name: '删除对话' })).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(deleted).toBe(true))
    expect(thread).not.toHaveTextContent('Je bois du café.')
    expect(within(chats).queryByRole('button', { name: /Les articles partitifs/u })).not.toBeInTheDocument()
  })
})

describe('文件卡', () => {
  it('disables both buttons when the chosen model is the one that checks', async () => {
    const upload = vi.spyOn(uploadedBooksApi, 'upload')
    const user = userEvent.setup({ applyAccept: false })
    show({ aiChat: { service: 'deepseek', model: 'deepseek-flash' } })
    await ready('DeepSeek › deepseek-flash')
    const card = await attach(user)
    expect(within(card).getByText('revue-de-test.pdf')).toBeVisible()
    expect(within(card).getByRole('button', { name: '做成杂志' })).toBeDisabled()
    expect(within(card).getByRole('button', { name: '做成书' })).toBeDisabled()
    expect(card).toHaveTextContent('核对用的也是这个模型，请换一个起草模型')
    expect(upload).not.toHaveBeenCalled()
  })

  it('imports, shows what would be sent, organises with the chosen model and links to the result', async () => {
    const imported = book()
    const upload = vi.spyOn(uploadedBooksApi, 'upload').mockResolvedValue({ book: imported, duplicate: false })
    const preview = vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: imported.id, kind: 'magazine', status: 'unprocessed',
      sends: { calls: 2, text: '会发送给 Claude 的 claude-test-large：《Revue de test》6 页，分 2 次。' } })
    let onEvent: ((event: ProcessEvent) => void) | undefined, finish: ((book: UploadedBookSummary) => void) | undefined
    const processing = vi.spyOn(uploadedBooksApi, 'process').mockImplementation((_id, listener) => { onEvent = listener; return new Promise((resolve) => { finish = resolve }) })
    const user = userEvent.setup({ applyAccept: false })
    show({ aiChat: { service: 'claude', model: 'claude-test-large' } })
    await ready('Claude › claude-test-large')
    const file = pdf()
    const card = await attach(user, file)
    await user.click(within(card).getByRole('button', { name: '做成杂志' }))
    expect(upload).toHaveBeenCalledWith(file, 'magazine')
    const confirm = await within(card).findByRole('group', { name: '确认发送' })
    expect(preview).toHaveBeenCalledWith(imported.id, expect.any(AbortSignal), { service: 'claude', model: 'claude-test-large' })
    expect(confirm).toHaveTextContent('会发送给 Claude 的 claude-test-large：《Revue de test》6 页，分 2 次。')
    expect(card).toHaveTextContent('6 页')
    expect(processing).not.toHaveBeenCalled()
    await user.click(within(confirm).getByRole('button', { name: '开始' }))
    expect(processing).toHaveBeenCalledWith(imported.id, expect.any(Function), expect.any(AbortSignal), { service: 'claude', model: 'claude-test-large' })
    act(() => { onEvent!({ type: 'progress', progress: { stage: 'sending', call: 2, calls: 2, done: 1 } }) })
    const steps = within(card).getByRole('list', { name: '整理进度' })
    expect(steps).toHaveTextContent('发送中 1/2 批')
    act(() => { onEvent!({ type: 'progress', progress: { stage: 'checking' } }) })
    expect(within(steps).getByText('核对')).toHaveAttribute('aria-current', 'step')
    act(() => { onEvent!({ type: 'progress', progress: { stage: 'saving' } }) })
    expect(within(steps).getByText('保存')).toHaveAttribute('aria-current', 'step')
    act(() => { finish!({ ...imported, processing: { status: 'processed' }, articleCount: 3 }) })
    expect(await within(card).findByText(/已做成杂志《Revue de test》/u)).toBeVisible()
    expect(within(card).getByRole('link', { name: '打开' })).toHaveAttribute('href', `/library/cahiers?issue=${imported.id}`)
    expect(within(card).getByRole('link', { name: '在书库查看' })).toHaveAttribute('href', '/library/books')
  })

  it('stops the request and moves the new book to 最近删除 when cancelled', async () => {
    const imported = book({ kind: 'literature', format: 'epub', pageCount: undefined })
    vi.spyOn(uploadedBooksApi, 'upload').mockResolvedValue({ book: imported, duplicate: false })
    vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: imported.id, kind: 'literature', status: 'unprocessed', sends: { calls: 3, text: '会发送 3 次。' } })
    let signal: AbortSignal | undefined
    vi.spyOn(uploadedBooksApi, 'process').mockImplementation((_id, _listener, given) => { signal = given; return new Promise(() => undefined) })
    const remove = vi.spyOn(uploadedBooksApi, 'remove').mockResolvedValue({ deleted: true, id: imported.id })
    const user = userEvent.setup({ applyAccept: false })
    show({ aiChat: { service: 'deepseek', model: 'deepseek-v4-pro' } })
    await ready()
    const card = await attach(user, new File(['epub'], 'roman-de-test.epub', { type: 'application/epub+zip' }))
    // An EPUB cannot be a magazine.
    expect(within(card).getByRole('button', { name: '做成杂志' })).toBeDisabled()
    await user.click(within(card).getByRole('button', { name: '做成书' }))
    await user.click(await within(card).findByRole('button', { name: '开始' }))
    expect(within(card).getByRole('list', { name: '整理进度' })).toHaveTextContent('发送中 0/3 批')
    await user.click(within(card).getByRole('button', { name: '取消' }))
    expect(signal?.aborted).toBe(true)
    expect(remove).toHaveBeenCalledWith(imported.id)
    expect(await within(card).findByText('已取消，这本没有留在书库（可在最近删除里找回）。')).toBeVisible()
  })

  it('opens a finished book in the literature reader', async () => {
    const imported = book({ kind: 'literature', format: 'epub', pageCount: undefined, title: 'Roman de test' })
    vi.spyOn(uploadedBooksApi, 'upload').mockResolvedValue({ book: imported, duplicate: false })
    vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: imported.id, kind: 'literature', status: 'unprocessed', sends: { calls: 1, text: '会发送 1 次。' } })
    vi.spyOn(uploadedBooksApi, 'process').mockResolvedValue({ ...imported, processing: { status: 'processed' } })
    const user = userEvent.setup({ applyAccept: false })
    show()
    await ready()
    const card = await attach(user, new File(['epub'], 'roman-de-test.epub', { type: 'application/epub+zip' }))
    await user.click(within(card).getByRole('button', { name: '做成书' }))
    await user.click(await within(card).findByRole('button', { name: '开始' }))
    expect(await within(card).findByRole('link', { name: '打开' })).toHaveAttribute('href', `/library/literature/${imported.id}`)
    expect(within(card).getByRole('link', { name: '在书库查看' })).toHaveAttribute('href', '/library/books')
  })

  it('stops at an import the service refuses and shows its reason', async () => {
    vi.spyOn(uploadedBooksApi, 'upload').mockRejectedValue(new ApiError('Édito 有自己的入口，不需要导入书库，也不用 AI 整理。', 400))
    const preview = vi.spyOn(uploadedBooksApi, 'preview')
    const user = userEvent.setup({ applyAccept: false })
    show()
    await ready()
    const card = await attach(user, new File(['%PDF'], 'edito-test.pdf', { type: 'application/pdf' }))
    await user.click(within(card).getByRole('button', { name: '做成杂志' }))
    expect(await within(card).findByRole('alert')).toHaveTextContent('Édito 有自己的入口，不需要导入书库，也不用 AI 整理。')
    expect(preview).not.toHaveBeenCalled()
    expect(within(card).queryByRole('button', { name: '开始' })).not.toBeInTheDocument()
  })

  it('never deletes a book that was already in 书库 when cancelled', async () => {
    const existing = book()
    vi.spyOn(uploadedBooksApi, 'upload').mockResolvedValue({ book: existing, duplicate: true })
    vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: existing.id, kind: 'magazine', status: 'unprocessed', sends: { text: '会发送 1 次。' } })
    const remove = vi.spyOn(uploadedBooksApi, 'remove')
    const user = userEvent.setup({ applyAccept: false })
    show()
    await ready()
    const card = await attach(user)
    await user.click(within(card).getByRole('button', { name: '做成杂志' }))
    await within(card).findByRole('group', { name: '确认发送' })
    await user.click(within(card).getByRole('button', { name: '取消' }))
    expect(remove).not.toHaveBeenCalled()
    expect(card).toHaveTextContent('已取消，书库里原有的这本没有动。')
  })
})
