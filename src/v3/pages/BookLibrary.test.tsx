import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { LIBRARY_CHANGED } from '../learn/reading'
import { catalogApi, statusText, SEGMENT_KEY, type AuthorEvent, type CatalogItem } from '../learn/catalog'
import { uploadedBooksApi, useLibraryFocusRefresh, type ProcessEvent, type UploadedBookSummary } from '../learn/uploadedBooks'
import { BookLibraryPage } from './BookLibrary'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'

// Every item here is made up for the test.
const flags = { canDelete: false, canProcess: false, canFillAuthors: false, editable: true, cover: false }
const upload = (over: Partial<UploadedBookSummary>): UploadedBookSummary => ({ id: 'book-1111111111111111', title: 'x', author: '', format: 'pdf', importedAt: '2026-11-26T08:00:00.000Z',
  textSource: 'text', paragraphCount: 12, processing: { status: 'unprocessed' }, ...over })
const issue = (n: number, over: Partial<CatalogItem> = {}): CatalogItem => ({ ...flags, id: `cahiers-inv${n}`, segment: 'magazine', source: 'bundled', title: `Revue inventée · N° ${n}`,
  author: 'Rédactrice Inventée', info: [`N° ${n}`, '80 页', '30 篇'], sort: String(1000 - n), status: 'new', canFillAuthors: true, ...over })
const importedIssue: CatalogItem = { ...flags, id: 'book-3333333333333333', segment: 'magazine', source: 'imported', title: 'Revue inventée · N° 5', author: '', info: ['N° 5'], sort: '9999',
  status: 'unprocessed', canDelete: true, canProcess: true, duplicateOf: { id: 'cahiers-inv5', number: '5' }, upload: upload({ id: 'book-3333333333333333', kind: 'magazine', title: 'Revue inventée · N° 5' }) }
const novel: CatalogItem = { ...flags, id: 'book-1111111111111111', segment: 'literature', source: 'imported', title: 'Le Départ', author: 'Autrice Inventée', info: ['EPUB'], sort: 'inventee', status: 'new',
  canDelete: true, canProcess: true, upload: upload({ kind: 'literature', title: 'Le Départ', format: 'epub', author: 'Autrice Inventée' }) }
const tale: CatalogItem = { ...flags, id: 'literature-conte', segment: 'literature', source: 'bundled', title: 'Un conte inventé', author: '', info: [], sort: 'zz', status: 'reading', progress: { read: 40, total: 100, unit: 'percent' } }
const method: CatalogItem = { ...flags, id: 'textbook-methode', segment: 'textbook', source: 'bundled', title: 'Méthode inventée A1', author: 'Éditions inventées', info: ['A1'], sort: 'a1', status: 'new', cover: true }

/** A plain in-memory Storage: this environment has no usable localStorage of its own. */
function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return { get length() { return values.size }, clear: () => values.clear(), getItem: (key) => values.get(key) ?? null, key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key) }, setItem: (key, value) => { values.set(key, String(value)) } }
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); vi.spyOn(uploadedBooksApi, 'deleted').mockResolvedValue([]) })
const show = (pollMs?: number) => render(<MemoryRouter><BookLibraryPage pollMs={pollMs} /></MemoryRouter>)
const row = (title: string) => screen.getByRole('listitem', { name: title })
const menu = async (title: string) => {
  await userEvent.setup().click(within(row(title)).getByRole('button', { name: `《${title}》的操作` }))
  return screen.getByRole('menu', { name: `《${title}》的操作` })
}
const reading = '#/library/(cahiers|magazines|literature|textbooks)|^/library/(cahiers|magazines|literature|textbooks)'

describe('书库 list', () => {
  it('gives a row without an image a monogram cover, drawn from the title without its article', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([novel, tale])
    localStorage.setItem(SEGMENT_KEY, 'literature')
    show()
    await screen.findByRole('list', { name: '文学' })
    expect(row('Le Départ').querySelector('.lib-cover[data-size="row"] .rd-cover-monogram')).toHaveTextContent(/^D$/u)
    expect(row('Un conte inventé').querySelector('.rd-cover-monogram')).toHaveTextContent(/^CI$/u)
  })
  it('shows one segment at a time, sorted by its key, remembers the segment, and links rows only to the item page', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(7), importedIssue, issue(9), novel, tale, method])
    const user = userEvent.setup()
    show()
    const list = await screen.findByRole('list', { name: '杂志' })
    expect(within(list).getAllByRole('listitem').map((item) => item.getAttribute('aria-label'))).toEqual(['Revue inventée · N° 9', 'Revue inventée · N° 7', 'Revue inventée · N° 5'])
    expect(within(row('Revue inventée · N° 9')).getByText('Rédactrice Inventée')).toBeVisible()
    expect(within(row('Revue inventée · N° 5')).getByText('署名不详')).toBeVisible()
    expect(within(row('Revue inventée · N° 5')).getByText('没整理 · 和内置第 5 期重复')).toBeVisible()
    expect(within(row('Revue inventée · N° 9')).getByRole('link')).toHaveAttribute('href', '/library/books/cahiers-inv9')
    await user.click(screen.getByRole('radio', { name: '文学' }))
    expect(localStorage.getItem(SEGMENT_KEY)).toBe('literature')
    expect(within(screen.getByRole('list', { name: '文学' })).getAllByRole('listitem').map((item) => item.getAttribute('aria-label'))).toEqual(['Le Départ', 'Un conte inventé'])
    expect(within(row('Un conte inventé')).getByText('作者不详')).toBeVisible()
    expect(within(row('Un conte inventé')).getByText('读了 40%')).toBeVisible()
    // No reader, no progress bar, no « 继续读 » anywhere in the list.
    for (const link of screen.getAllByRole('link')) expect(link.getAttribute('href')).not.toMatch(new RegExp(reading, 'u'))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/继续读|阅读/u)).not.toBeInTheDocument()
    cleanup()
    show()
    expect(await screen.findByRole('list', { name: '文学' })).toBeVisible()
  })

  it('draws a cover first and puts the image over it only once loaded', async () => {
    localStorage.setItem(SEGMENT_KEY, 'textbook')
    vi.spyOn(catalogApi, 'list').mockResolvedValue([method, { ...method, id: 'textbook-cahier', title: 'Cahier inventé', sort: 'b', cover: false }])
    show()
    await screen.findByRole('list', { name: '课本' })
    const image = row('Méthode inventée A1').querySelector('img')!
    expect(image).toHaveAttribute('src', '/api/library/catalog/textbook-methode/cover')
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('alt', '')
    expect(row('Méthode inventée A1').querySelector('.lib-cover')).not.toHaveAttribute('data-loaded')
    image.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(row('Méthode inventée A1').querySelector('.lib-cover')).toHaveAttribute('data-loaded'))
    expect(row('Cahier inventé').querySelector('img')).toBeNull()
    expect(row('Cahier inventé').querySelector('.rd-cover')).not.toBeNull()
  })

  it('says each status in words', () => {
    const base = issue(1, { duplicateOf: undefined })
    expect(statusText({ ...base, status: 'new' })).toBe('新增')
    expect(statusText({ ...base, status: 'reading', progress: { read: 3, total: 30, unit: 'articles' } })).toBe('读了 3 篇')
    expect(statusText({ ...base, status: 'processing' })).toBe('整理中')
    expect(statusText({ ...base, status: 'unprocessed' })).toBe('没整理')
    expect(statusText({ ...base, status: 'stale' })).toBe('需要重新整理')
    expect(statusText({ ...base, status: 'failed' })).toBe('整理失败')
    expect(statusText({ ...base, status: 'ocr', upload: upload({ ocr: { status: 'running', done: 12, total: 40 } }) })).toBe('识别中 12/40')
    expect(statusText({ ...base, status: 'unprocessed', upload: upload({ ocr: { status: 'failed', done: 3, total: 40 } }) })).toBe('识别失败')
  })

  it('offers in ••• only what the item allows', async () => {
    const failedScan: CatalogItem = { ...importedIssue, id: 'book-6666666666666666', title: 'Revue abîmée', sort: '9998', duplicateOf: undefined,
      upload: upload({ id: 'book-6666666666666666', kind: 'magazine', ocr: { status: 'failed', done: 3, total: 40, error: '自编识别失败。' } }) }
    const organised: CatalogItem = { ...importedIssue, id: 'book-7777777777777777', title: 'Revue rangée', sort: '9997', duplicateOf: undefined, status: 'new', canFillAuthors: true,
      upload: upload({ id: 'book-7777777777777777', kind: 'magazine', processing: { status: 'processed' } }) }
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9), importedIssue, failedScan, organised, { ...issue(8), editable: false, canFillAuthors: false }])
    show()
    await screen.findByRole('list', { name: '杂志' })
    const labels = async (title: string) => within(await menu(title)).getAllByRole('menuitem').map((item) => item.textContent)
    expect(await labels('Revue inventée · N° 9')).toEqual(['补全作者…', '编辑标题和作者…'])
    expect(await labels('Revue inventée · N° 5')).toEqual(['AI 整理…', '编辑标题和作者…', '删除…'])
    expect(await labels('Revue abîmée')).toEqual(['重新识别', '编辑标题和作者…', '删除…'])
    expect(await labels('Revue rangée')).toEqual(['重新整理…', '补全作者…', '编辑标题和作者…', '删除…'])
    expect(within(row('Revue inventée · N° 8')).queryByRole('button', { name: /的操作/u })).not.toBeInTheDocument()
    expect(within(row('Revue abîmée')).getByText('自编识别失败。')).toBeVisible()
  })

  it('imports into the segment shown, PDF only for magazines and textbooks', async () => {
    const list = vi.spyOn(catalogApi, 'list').mockResolvedValue([])
    const upload = vi.spyOn(uploadedBooksApi, 'upload').mockResolvedValueOnce({ book: { ...importedIssue.upload!, ocr: { status: 'running', done: 0, total: 40 } }, duplicate: false })
      .mockRejectedValueOnce(new ApiError('这个扫描版 PDF 太长了。', 413))
    const user = userEvent.setup({ applyAccept: false })
    show()
    await screen.findByText('这里还没有杂志。')
    const input = screen.getByLabelText('选择要导入的杂志（PDF）')
    expect(input).toHaveAttribute('accept', '.pdf,application/pdf')
    await user.upload(input, new File(['x'], 'revue.epub'))
    expect(await screen.findByRole('alert')).toHaveTextContent('杂志和教材只接受 PDF 文件。')
    const pdf = new File(['%PDF'], 'revue.pdf', { type: 'application/pdf' })
    await user.upload(input, pdf)
    expect(upload).toHaveBeenCalledWith(pdf, 'magazine')
    expect(await screen.findByText(/扫描版，正在本机识别文字/u)).toBeVisible()
    expect(list.mock.calls.length).toBeGreaterThan(1)
    await user.upload(input, pdf)
    expect(await screen.findByRole('alert')).toHaveTextContent('这个扫描版 PDF 太长了。')
    await user.click(screen.getByRole('radio', { name: '文学' }))
    expect(screen.getByLabelText('选择要导入的文学（EPUB、TXT 或 PDF）')).toHaveAttribute('accept', expect.stringContaining('.epub'))
  })

  it('with Codex saved from before, organising stops at a note leading to 设置 and sends nothing', async () => {
    localStorage.setItem(SEGMENT_KEY, 'literature')
    vi.spyOn(catalogApi, 'list').mockResolvedValue([novel])
    vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: novel.id, kind: 'literature', status: 'unprocessed', sends: { text: '会发送给 Codex：开头 40 段，调用 2 次。' } })
    const process = vi.spyOn(uploadedBooksApi, 'process')
    const user = userEvent.setup()
    render(<RecordsContext.Provider value={{ records: { settings: { generationService: 'codex' } } } as RecordsState}><MemoryRouter><BookLibraryPage /></MemoryRouter></RecordsContext.Provider>)
    await screen.findByRole('list', { name: '文学' })
    await user.click(within(await menu('Le Départ')).getByRole('menuitem', { name: 'AI 整理…' }))
    expect(await within(row('Le Départ')).findByText(/以前选的 Codex 不再提供/u)).toHaveTextContent('里重选一个服务后，可以整理。')
    expect(within(row('Le Départ')).queryByRole('button', { name: '发送并整理' })).not.toBeInTheDocument()
    expect(within(row('Le Départ')).getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    expect(process).not.toHaveBeenCalled()
  })
  it('organises in two steps: what would be sent, then send; follows the stages and reloads', async () => {
    localStorage.setItem(SEGMENT_KEY, 'literature')
    const list = vi.spyOn(catalogApi, 'list').mockResolvedValue([novel])
    const preview = vi.spyOn(uploadedBooksApi, 'preview').mockResolvedValue({ id: novel.id, kind: 'literature', status: 'unprocessed', sends: { text: '会发送给 DeepSeek：开头 40 段，调用 2 次。' } })
    let emit!: (event: ProcessEvent) => void, finish!: (book: UploadedBookSummary) => void
    const process = vi.spyOn(uploadedBooksApi, 'process').mockImplementation((_id, onEvent) => { emit = onEvent; return new Promise((resolve) => { finish = resolve }) })
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '文学' })
    await user.click(within(await menu('Le Départ')).getByRole('menuitem', { name: 'AI 整理…' }))
    expect(preview).toHaveBeenCalledWith(novel.id, expect.any(AbortSignal))
    expect(await within(row('Le Départ')).findByText('会发送给 DeepSeek：开头 40 段，调用 2 次。')).toBeVisible()
    expect(process).not.toHaveBeenCalled()
    await user.click(within(row('Le Départ')).getByRole('button', { name: '发送并整理' }))
    expect(process).toHaveBeenCalledWith(novel.id, expect.any(Function), expect.any(AbortSignal))
    emit({ type: 'progress', progress: { stage: 'retrying', call: 2, calls: 2 } })
    expect(await within(row('Le Départ')).findByText('重写 · 第 2/2 次')).toBeVisible()
    const before = list.mock.calls.length
    list.mockResolvedValue([{ ...novel, status: 'new', upload: { ...novel.upload!, processing: { status: 'processed' } } }])
    finish({ ...novel.upload!, processing: { status: 'processed' } })
    await vi.waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before))
    expect(within(row('Le Départ')).queryByText('重写 · 第 2/2 次')).not.toBeInTheDocument()
  })

  it('fills missing authors in two steps and can stop', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9)])
    const preview = vi.spyOn(catalogApi, 'authorsPreview').mockResolvedValue({ articles: 12, calls: 1, text: '会发送给 DeepSeek：12 篇没有作者的文章里找到的署名候选（« par 名字 » 前后各约 60 字的短片段，带编号），分 1 次发送。' })
    let emit!: (event: AuthorEvent) => void, signal!: AbortSignal
    const fill = vi.spyOn(catalogApi, 'fillAuthors').mockImplementation((_id, onEvent, given) => { emit = onEvent; signal = given!; return new Promise(() => undefined) })
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '杂志' })
    await user.click(within(await menu('Revue inventée · N° 9')).getByRole('menuitem', { name: '补全作者…' }))
    expect(preview).toHaveBeenCalledWith('cahiers-inv9', expect.any(AbortSignal))
    expect(await within(row('Revue inventée · N° 9')).findByText(/12 篇没有作者的文章里找到的署名候选/u)).toBeVisible()
    expect(fill).not.toHaveBeenCalled()
    await user.click(within(row('Revue inventée · N° 9')).getByRole('button', { name: '发送并补全' }))
    expect(fill).toHaveBeenCalledWith('cahiers-inv9', expect.any(Function), expect.any(AbortSignal))
    emit({ type: 'progress', done: 0, calls: 1 })
    expect(await within(row('Revue inventée · N° 9')).findByText('补全作者 · 已完成 0/1 批')).toBeVisible()
    await user.click(within(row('Revue inventée · N° 9')).getByRole('button', { name: '停止' }))
    expect(signal.aborted).toBe(true)
  })
  it('says so when no author is missing', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9)])
    vi.spyOn(catalogApi, 'authorsPreview').mockResolvedValue({ articles: 0, calls: 0, text: '' })
    const fill = vi.spyOn(catalogApi, 'fillAuthors')
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '杂志' })
    await user.click(within(await menu('Revue inventée · N° 9')).getByRole('menuitem', { name: '补全作者…' }))
    expect(await within(row('Revue inventée · N° 9')).findByText('这一期没有要补作者的文章。')).toBeVisible()
    expect(within(row('Revue inventée · N° 9')).queryByRole('button', { name: '发送并补全' })).not.toBeInTheDocument()
    expect(fill).not.toHaveBeenCalled()
  })

  it('edits title and author in place, sends only what changed, and Esc cancels', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9)])
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ item: { ...issue(9), author: 'Autre Nom' } }), { status: 200 }))
    const changed = vi.fn()
    window.addEventListener(LIBRARY_CHANGED, changed)
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '杂志' })
    await user.click(within(await menu('Revue inventée · N° 9')).getByRole('menuitem', { name: '编辑标题和作者…' }))
    const form = within(row('Revue inventée · N° 9')).getByRole('form', { name: '编辑《Revue inventée · N° 9》' })
    expect(within(form).getByRole('textbox', { name: '标题' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(within(row('Revue inventée · N° 9')).queryByRole('form')).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
    await user.click(within(await menu('Revue inventée · N° 9')).getByRole('menuitem', { name: '编辑标题和作者…' }))
    const author = within(row('Revue inventée · N° 9')).getByRole('textbox', { name: '作者' })
    await user.clear(author); await user.type(author, '  Autre   Nom ')
    await user.click(within(row('Revue inventée · N° 9')).getByRole('button', { name: '保存' }))
    expect(fetch.mock.calls[0][0]).toBe('/api/library/catalog/cahiers-inv9')
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'PATCH' })
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({ author: 'Autre Nom' })
    await vi.waitFor(() => expect(within(row('Revue inventée · N° 9')).queryByRole('form')).not.toBeInTheDocument())
    expect(changed).toHaveBeenCalled()
    window.removeEventListener(LIBRARY_CHANGED, changed)
  })
  it('keeps the fields and says why a save failed', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9)])
    vi.spyOn(catalogApi, 'patch').mockRejectedValue(new ApiError('标题最多 200 字。', 400))
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '杂志' })
    await user.click(within(await menu('Revue inventée · N° 9')).getByRole('menuitem', { name: '编辑标题和作者…' }))
    await user.type(within(row('Revue inventée · N° 9')).getByRole('textbox', { name: '标题' }), ' bis')
    await user.click(within(row('Revue inventée · N° 9')).getByRole('button', { name: '保存' }))
    expect(await within(row('Revue inventée · N° 9')).findByRole('alert')).toHaveTextContent('标题最多 200 字。')
    expect(within(row('Revue inventée · N° 9')).getByRole('textbox', { name: '标题' })).toHaveValue('Revue inventée · N° 9 bis')
  })

  it('deletes after asking, into 最近删除, and puts it back from the row', async () => {
    const list = vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9), importedIssue])
    const remove = vi.spyOn(uploadedBooksApi, 'remove').mockResolvedValue({ deleted: true, id: importedIssue.id })
    const restore = vi.spyOn(uploadedBooksApi, 'restoreDeleted').mockResolvedValue(importedIssue.upload!)
    const user = userEvent.setup()
    show()
    await screen.findByRole('list', { name: '杂志' })
    await user.click(within(await menu('Revue inventée · N° 5')).getByRole('menuitem', { name: '删除…' }))
    expect(within(row('Revue inventée · N° 5')).getByRole('alert')).toHaveTextContent('删除《Revue inventée · N° 5》？可在「最近删除」恢复')
    expect(within(row('Revue inventée · N° 5')).getByRole('button', { name: '删除' })).toHaveFocus()
    list.mockResolvedValue([issue(9)])
    await user.click(within(row('Revue inventée · N° 5')).getByRole('button', { name: '删除' }))
    expect(remove).toHaveBeenCalledWith(importedIssue.id)
    await vi.waitFor(() => expect(within(row('Revue inventée · N° 5')).getByRole('status')).toHaveTextContent('已删除「Revue inventée · N° 5」'))
    list.mockResolvedValue([issue(9), importedIssue])
    await user.click(within(row('Revue inventée · N° 5')).getByRole('button', { name: '恢复' }))
    expect(restore).toHaveBeenCalledWith(importedIssue.id)
    expect(await within(row('Revue inventée · N° 5')).findByRole('link')).toBeVisible()
  })
  it('lists the segment’s 最近删除 collapsed: restore, or remove for good after asking once more', async () => {
    vi.spyOn(catalogApi, 'list').mockResolvedValue([issue(9)])
    const gone = { id: 'book-8888888888888888', title: 'Revue partie', author: '', kind: 'magazine' as const, format: 'pdf' as const, deletedAt: '2026-11-26T09:00:00.000Z' }
    const novelGone = { ...gone, id: 'book-9999999999999999', title: 'Roman parti', kind: 'literature' as const }
    const deleted = vi.spyOn(uploadedBooksApi, 'deleted').mockResolvedValue([gone, novelGone])
    const purge = vi.spyOn(uploadedBooksApi, 'purgeDeleted').mockResolvedValue({ purged: true, id: gone.id })
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByText('最近删除 1'))
    await user.click(screen.getByRole('button', { name: '彻底删除《Revue partie》' }))
    expect(within(screen.getByRole('listitem', { name: 'Revue partie' })).getByRole('alert')).toHaveTextContent('不能恢复')
    deleted.mockResolvedValue([novelGone])
    await user.click(within(screen.getByRole('listitem', { name: 'Revue partie' })).getByRole('button', { name: '彻底删除' }))
    expect(purge).toHaveBeenCalledWith(gone.id)
    await vi.waitFor(() => expect(screen.queryByText(/最近删除/u)).not.toBeInTheDocument())
  })

  it('polls while a book is being read on this Mac, and stops once none is', async () => {
    const scanning = { ...importedIssue, status: 'ocr' as const, upload: upload({ kind: 'magazine', ocr: { status: 'running', done: 12, total: 40 } }) }
    const list = vi.spyOn(catalogApi, 'list').mockResolvedValueOnce([scanning])
      .mockResolvedValueOnce([{ ...scanning, upload: upload({ kind: 'magazine', ocr: { status: 'running', done: 30, total: 40 } }) }]).mockResolvedValue([importedIssue])
    show(20)
    expect(await screen.findByText('识别中 12/40 · 和内置第 5 期重复')).toBeVisible()
    expect(await screen.findByText('识别中 30/40 · 和内置第 5 期重复')).toBeVisible()
    expect(await screen.findByText('没整理 · 和内置第 5 期重复')).toBeVisible()
    const calls = list.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(list.mock.calls.length).toBe(calls)
  })
})

describe('书库 changed outside the app', () => {
  function Watcher() { useLibraryFocusRefresh(); return null }
  it('reads the folder fingerprint when the window comes back, and tells the lists only when it changed', async () => {
    const signature = vi.spyOn(uploadedBooksApi, 'signature').mockResolvedValue('a')
    const changed = vi.fn()
    window.addEventListener(LIBRARY_CHANGED, changed)
    try {
      render(<Watcher />)
      await vi.waitFor(() => expect(signature).toHaveBeenCalledTimes(1))
      window.dispatchEvent(new Event('focus'))
      await vi.waitFor(() => expect(signature).toHaveBeenCalledTimes(2))
      expect(changed).not.toHaveBeenCalled()
      signature.mockResolvedValue('b')
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    } finally { window.removeEventListener(LIBRARY_CHANGED, changed) }
  })
  it('reads the list again on LIBRARY_CHANGED, a hash change, and a link back to 书库', async () => {
    const list = vi.spyOn(catalogApi, 'list').mockResolvedValue([])
    render(<MemoryRouter initialEntries={['/library/books']}><Link to="/library/books">书库</Link><BookLibraryPage /></MemoryRouter>)
    await screen.findByText('这里还没有杂志。')
    list.mockResolvedValue([issue(1)])
    window.dispatchEvent(new Event(LIBRARY_CHANGED))
    expect(await screen.findByRole('listitem', { name: 'Revue inventée · N° 1' })).toBeVisible()
    list.mockResolvedValue([issue(1), issue(2)])
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('listitem', { name: 'Revue inventée · N° 2' })).toBeVisible()
    list.mockResolvedValue([issue(3)])
    await userEvent.setup().click(screen.getByRole('link', { name: '书库' }))
    expect(await screen.findByRole('listitem', { name: 'Revue inventée · N° 3' })).toBeVisible()
  })
})
