import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '../api'
import { LIBRARY_CHANGED } from '../learn/reading'
import { ToolbarActions } from '../shell/toolbarSlots'
import { useContextMenuRegion } from '../ui/contextMenuRegistry'
import { Segmented } from '../ui/Segmented'
import { SEGMENTS, authorLine, readSegment, saveSegment, sortItems, statusText, useCatalog, type CatalogItem, type CatalogSegment } from '../learn/catalog'
import { BOOK_ACCEPT, KIND_NAMES, PDF_ACCEPT, checkBookFile, ocrRunning, uploadedAuthor, uploadedBooksApi, type DeletedBook } from '../learn/uploadedBooks'
import { LibraryItemPane } from './LibraryItem'
import { CatalogCover, ItemMenu, ItemPanel } from './LibraryParts'
import { useItemActions } from './libraryActions'
import './pages7.css'
import './library7.css'
import './books8.css'

/* 书架 › 书库 (docs/tasks/library-redesign-contract.md §6): every magazine issue, literary text and
   textbook, bundled or imported, as a list with covers, one title and one author line, by segment.
   书库 lists and manages only: a row opens the item's contents (/library/books/:id), never a reader;
   reading is on the 课本, 文学 and 电影手册 pages. The ••• menu organises, edits, fills authors or deletes.
   A deleted book goes to 最近删除 (collapsed under the list). The page does not scroll; the list does.
   Neon: the same split as the three shelves beside it: the list on the left under its segment, the
   selected item's contents on the right (BooksPage); /library/books/:id only says which row is
   selected. 导入… is the toolbar's one action here. */

type Notice = { kind: 'busy' | 'done' | 'failed'; text: string }

function importMessage(status: number | undefined, message: string) {
  if (status === 413) return message || '文件太大，暂时无法导入。'
  if (status === 415) return message || '只支持 EPUB、TXT 和 PDF 文件。'
  if (status === 422) return message || '这个文件没有读出来。'
  return message || '这本书没有导入成功。'
}

/** The route's page: the list with the selected item's contents beside it. */
export function BooksPage() {
  const { id } = useParams()
  return <BookLibraryPage selected={id} pane />
}

export function BookLibraryPage({ pollMs, selected, pane }: { pollMs?: number; selected?: string; pane?: boolean }) {
  const catalog = useCatalog(pollMs)
  const navigate = useNavigate()
  // Coming back to 书库 through the app (a link to it, even from 书库 itself) reads the list again.
  const { key } = useLocation(), shownKey = useRef(key), { reload } = catalog
  useEffect(() => {
    if (key === shownKey.current) return
    shownKey.current = key
    void reload()
  }, [key, reload])
  const [segment, setSegment] = useState<CatalogSegment>(readSegment)
  const choose = (next: CatalogSegment) => { setSegment(next); saveSegment(next); if (selected) void navigate('/library/books', { replace: true }) }
  // A row opened by its address shows its own segment.
  const [followed, setFollowed] = useState<string>()
  const target = selected && selected !== followed ? catalog.items?.find((item) => item.id === selected) : undefined
  if (target) { setFollowed(selected); if (target.segment !== segment) setSegment(target.segment) }
  const [notice, setNotice] = useState<Notice>()
  const input = useRef<HTMLInputElement>(null)
  const importFile = async (file: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!file) return
    const refused = checkBookFile(file, segment)
    if (refused) { setNotice({ kind: 'failed', text: refused }); return }
    setNotice({ kind: 'busy', text: `正在导入《${file.name}》…` })
    try {
      const { book, duplicate } = await uploadedBooksApi.upload(file, segment)
      void reload()
      setNotice({ kind: 'done', text: duplicate ? `《${book.title}》已经在书库里了` : ocrRunning(book) ? `已加入《${book.title}》· 扫描版，正在本机识别文字` : `已加入《${book.title}》` })
    } catch (reason) {
      setNotice({ kind: 'failed', text: importMessage(reason instanceof ApiError ? reason.status : undefined, reason instanceof Error ? reason.message : '') })
    }
  }
  // Deleted on this page: the row stays where it was, as « 已删除「书名」 · 恢复 », until the page is left.
  const [removed, setRemoved] = useState<CatalogItem[]>([])
  const [deleted, setDeleted] = useState<DeletedBook[]>([])
  const loadDeleted = useCallback(() => uploadedBooksApi.deleted().then(setDeleted, () => undefined), [])
  useEffect(() => {
    void loadDeleted()
    const again = () => { void loadDeleted() }
    window.addEventListener(LIBRARY_CHANGED, again)
    return () => window.removeEventListener(LIBRARY_CHANGED, again)
  }, [loadDeleted])
  const onRemoved = (item: CatalogItem) => { setRemoved((current) => [...current.filter((entry) => entry.id !== item.id), item]); void reload(); void loadDeleted() }
  const onRestored = (itemId: string) => { setRemoved((current) => current.filter((entry) => entry.id !== itemId)); void reload(); void loadDeleted() }
  const onPurged = (itemId: string) => { setRemoved((current) => current.filter((entry) => entry.id !== itemId)); void loadDeleted() }
  const gone = new Set(removed.map((item) => item.id))
  const shown = sortItems([...(catalog.items ?? []).filter((item) => !gone.has(item.id)), ...removed].filter((item) => item.segment === segment))
  const segmentName = SEGMENTS.find(([value]) => value === segment)![1]
  const trash = deleted.filter((book) => book.kind === segment)
  const pdfOnly = segment !== 'literature'
  const current = pane ? shown.find((item) => item.id === selected && !gone.has(item.id)) ?? shown.find((item) => !gone.has(item.id)) : undefined
  return <div className="page3 page5-fixed rd-books lib-page v8-page v8-books">
    <h1 className="sr-only">书库</h1>
    <ToolbarActions><div className="rd-books-import">
      <button type="button" className="btn3 primary small" disabled={notice?.kind === 'busy'} onClick={() => input.current?.click()}>{notice?.kind === 'busy' ? '正在导入…' : '导入…'}</button>
      <input ref={input} className="sr-only" type="file" accept={pdfOnly ? PDF_ACCEPT : BOOK_ACCEPT} tabIndex={-1}
        aria-label={pdfOnly ? `选择要导入的${KIND_NAMES[segment]}（PDF）` : '选择要导入的文学（EPUB、TXT 或 PDF）'}
        onChange={(event) => void importFile(event.target.files?.[0])} />
    </div></ToolbarActions>
    <div className="v8-books-split">
    <div className="v8-books-side">
    <div className="v8-books-filter"><Segmented label="书库分类" items={SEGMENTS} value={segment} onChange={choose} />
      {catalog.items && <span className="v8-meta">{segmentName} {shown.filter((item) => !gone.has(item.id)).length} 项</span>}</div>
    <p className={notice?.kind === 'failed' ? 'rd-books-notice is-failed' : 'rd-books-notice'} role={notice?.kind === 'failed' ? 'alert' : 'status'}>{notice?.text}</p>
    <div className="rd-books-list lib-list" tabIndex={shown.length ? 0 : -1} aria-label={`${segmentName}列表`}>
      {!catalog.items && !catalog.error && <p className="rd-books-empty">正在读取书库…</p>}
      {catalog.error && <p className="error3" role="alert">{catalog.error} <button type="button" className="btn3 quiet" onClick={() => void reload()}>重试</button></p>}
      {catalog.items && !shown.length && <p className="rd-books-empty">这里还没有{segmentName}。</p>}
      {shown.length > 0 && <ul className="lib-rows" aria-label={segmentName}>{shown.map((item) => gone.has(item.id)
        ? <RemovedRow key={item.id} item={item} onRestored={onRestored} />
        : <CatalogRow key={item.id} item={item} current={item.id === current?.id} onChanged={() => void reload()} onRemoved={onRemoved} />)}</ul>}
    </div>
    {trash.length > 0 && <RecentlyDeleted books={trash} onRestored={onRestored} onPurged={onPurged} />}
    </div>
    {pane && <section className="v8-zone v8-books-pane" data-primary aria-label="目录">
      {current && <LibraryItemPane key={current.id} id={current.id} />}
    </section>}
    </div>
  </div>
}

/** Cover, title, author and one line of status; the whole of it opens the item's contents. */
function CatalogRow({ item, current, onChanged, onRemoved }: { item: CatalogItem; current?: boolean; onChanged: () => void; onRemoved: (item: CatalogItem) => void }) {
  const actions = useItemActions(item, { onChanged, onRemoved })
  // Right-click offers what ••• offers, for this row only.
  const root = useRef<HTMLLIElement>(null)
  useContextMenuRegion(root, () => actions.entries.map((entry) => ({ id: entry.key, label: entry.label, disabled: entry.disabled, danger: entry.danger, run: entry.run })))
  const failure = item.upload?.ocr?.status === 'failed' ? item.upload.ocr.error : item.status === 'failed' ? item.upload?.processing?.error : undefined
  return <li ref={root} className="lib-row" aria-label={item.title}>
    <div className="lib-row-line">
      <Link className="lib-row-link" aria-current={current || undefined} to={`/library/books/${encodeURIComponent(item.id)}`}>
        <CatalogCover item={item} size="row" />
        <span className="lib-row-text">
          <span className="lib-row-title" lang="fr">{item.title}</span>
          <span className="lib-row-author" lang={item.author ? 'fr' : undefined}>{authorLine(item.author, item.segment)}</span>
          <span className="lib-row-status" data-state={item.upload?.ocr?.status === 'failed' ? 'failed' : item.status}>{statusText(item)}</span>
        </span>
      </Link>
      <ItemMenu item={item} actions={actions} />
    </div>
    {failure && actions.panel?.mode !== 'organise' && <p className="lib-row-error">{failure}</p>}
    <ItemPanel item={item} actions={actions} />
  </li>
}

/** Where a book was just deleted: one line and « 恢复 ». */
function RemovedRow({ item, onRestored }: { item: CatalogItem; onRestored: (id: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const restore = useRef<HTMLButtonElement>(null)
  useEffect(() => { restore.current?.focus() }, [])
  const undo = async () => {
    setBusy(true); setError(undefined)
    try { await uploadedBooksApi.restoreDeleted(item.id); onRestored(item.id) } catch (reason) { setBusy(false); setError(reason instanceof Error ? reason.message : '没有恢复，请重试。') }
  }
  return <li className="lib-row is-removed" aria-label={item.title}>
    <div className="lib-row-line">
      <p className="lib-panel-text" role="status">已删除「<span lang="fr">{item.title}</span>」{error && <span className="lib-error" role="alert"> · {error}</span>}</p>
      <button ref={restore} type="button" className="btn3 quiet" disabled={busy} onClick={() => void undo()}>{busy ? '正在恢复…' : '恢复'}</button>
    </div>
  </li>
}

/** 最近删除, collapsed under the list: put a book back, or remove it for good after asking once more. */
function RecentlyDeleted({ books, onRestored, onPurged }: { books: DeletedBook[]; onRestored: (id: string) => void; onPurged: (id: string) => void }) {
  const [asking, setAsking] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<{ id: string; text: string }>()
  const run = async (id: string, action: () => Promise<void>) => {
    setBusy(id); setError(undefined)
    try { await action(); setAsking(undefined) } catch (reason) { setError({ id, text: reason instanceof Error ? reason.message : '没有完成，请重试。' }) } finally { setBusy(undefined) }
  }
  return <details className="rd-books-trash">
    <summary>最近删除 {books.length}</summary>
    <ul className="rd-books-rows">{books.map((book) => <li key={book.id} className="rd-books-row" aria-label={book.title}>
      {asking === book.id
        ? <p className="rd-books-ask" role="alert">彻底删除《<span lang="fr">{book.title}</span>》？不能恢复</p>
        : <div className="rd-books-main"><span className="rd-books-title" lang="fr">{book.title}</span>
          <span className="rd-books-meta">{[uploadedAuthor(book.author), KIND_NAMES[book.kind] ?? '文学'].join(' · ')}</span></div>}
      {error?.id === book.id && <span className="rd-books-error" role="alert">{error.text}</span>}
      <div className="rd-books-actions">{asking === book.id ? <>
        <button type="button" className="btn3 primary" disabled={busy === book.id} onClick={() => void run(book.id, async () => { await uploadedBooksApi.purgeDeleted(book.id); onPurged(book.id) })}>{busy === book.id ? '正在删除…' : '彻底删除'}</button>
        <button type="button" className="btn3 quiet" disabled={busy === book.id} onClick={() => setAsking(undefined)}>取消</button>
      </> : <>
        <button type="button" className="btn3 quiet" disabled={busy === book.id} onClick={() => void run(book.id, async () => { await uploadedBooksApi.restoreDeleted(book.id); onRestored(book.id) })}>恢复</button>
        <button type="button" className="btn3 quiet" aria-label={`彻底删除《${book.title}》`} disabled={busy === book.id} onClick={() => setAsking(book.id)}>彻底删除…</button>
      </>}</div>
    </li>)}</ul>
  </details>
}
