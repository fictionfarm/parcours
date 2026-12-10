import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, fetchJson } from '../api'
import { importedReadingApi, LIBRARY_CHANGED, notifyLibraryChanged, type ImportedReadingText, type LiteratureText } from './reading'

/* 书架 › 书库: the literature, magazines and textbooks the learner imports (server/uploadedBooks.mjs,
   docs/library.md). Imported books stay on this Mac; their text goes to an AI only when the learner
   presses « AI 整理 » in 书库 and then « 发送并整理 ». Organised books read like the bundled ones. */

export type BookKind = 'literature' | 'magazine' | 'textbook'
export type BookFormat = 'epub' | 'txt' | 'pdf'
export type ProcessingStatus = 'unprocessed' | 'processing' | 'processed' | 'stale' | 'failed'
export interface BookOcr { status: 'pending' | 'running' | 'done' | 'failed'; done: number; total: number; error?: string }
export interface UploadedBookSummary {
  id: string; kind?: BookKind; title: string; author: string; format: BookFormat; importedAt: string; textSource?: 'text' | 'ocr'
  paragraphCount: number; pageCount?: number; ocr?: BookOcr; metadataEdited?: boolean
  processing?: { status: ProcessingStatus; error?: string; failedAt?: string; message?: string; processedAt?: string; service?: string; model?: string
    /** Set when some batches passed (they are cached) and `failed` of `total` did not: AI 整理 then sends only those. */
    batches?: { total: number; failed: number; pages?: string[] } }
  level?: string; chapterCount?: number; articleCount?: number; sectionCount?: number
}
export interface UploadedBook extends Omit<UploadedBookSummary, 'paragraphCount'> { paragraphs: string[]; pages?: { page: number; text: string }[] }
export interface UploadedBookImport { book: UploadedBookSummary; duplicate: boolean }
/** A book in 最近删除 (`.trash` in the books folder): not listed, read or backed up until put back. */
export interface DeletedBook { id: string; title: string; author: string; kind: BookKind; format: BookFormat; deletedAt: string }
/** What « AI 整理 » would send: `text` is the whole sentence to show before anything is sent. */
export interface ProcessSends { summary?: string; characters?: number; calls?: number; share?: number; service?: string; serviceName?: string; text: string }
/** A model chosen for one organising only (POST /process body); the settings' default is left as it is. */
export interface ProcessModel { service: string; model: string }
export type ProcessStage = 'sending' | 'retrying' | 'resending' | 'checking' | 'cached' | 'failed' | 'saving'
export type ProcessEvent = { type: 'sends'; sends: ProcessSends }
  | { type: 'progress'; progress: { stage: ProcessStage; call?: number; calls?: number; done?: number; attempt?: number } }
  | { type: 'result'; result: { book: UploadedBookSummary } }
  | { type: 'error'; error: string }

export interface ImportedChapter { title: string; from: number; to: number }
export interface ImportedLiterature {
  id: string; kind: 'literature'; uploaded: true; level: string; levelReasonZh: string; title: string; author: string
  format: BookFormat; textSource: 'text' | 'ocr'; processedAt: string; paragraphs: string[]; chapters: ImportedChapter[]
}
export type ImportedLiteratureSummary = ImportedReadingText
export interface ImportedArticleSummary {
  id: string; issueId: string; issueTitle: string; title: string; section?: string; author: string; level: string; pages: number[]; wordCount: number; readMinutes: number; textSource: 'text' | 'ocr'
}
export interface ImportedMagazine { book: UploadedBookSummary; articles: ImportedArticleSummary[] }
/** Shaped like a 电影手册 article reading (cahiersArticle), without page images. */
export interface ImportedArticleReading {
  issue: { id: string; title: string; number: string; documentId: string; textSource: 'text' | 'ocr' }
  article: { id: string; issueId: string; title: string; section?: string; author: string; level: string; pages: number[]; wordCount: number; readMinutes: number
    spreads: { page: number; text: string; wordCount: number }[]; paragraphs?: string[] }
  sequence: { index: number; total: number }
}
export interface ImportedTextbook {
  id: string; kind: 'textbook'; title: string; author: string; level: string; levelReasonZh: string; textSource: 'text' | 'ocr'; pageCount: number; processedAt: string
  sections: { title: string; pages: { from: number; to: number } }[]; exercisePages: number[]; listeningPages: number[]
  /** false: not organised yet, opened page by page from the imported pages (no sections, level or questions). */
  organised?: false
}
export interface ImportedTextbookPages { title: string; accuracy: 'original' | 'ocr'; section: string; pages: { page: number; text: string; wordCount: number }[]; organised?: false }

export const BOOK_ACCEPT = '.epub,.txt,.pdf,application/epub+zip,text/plain,application/pdf'
export const PDF_ACCEPT = '.pdf,application/pdf'
export const MAX_BOOK_BYTES = 50 * 1024 * 1024
export const UPLOADED_BOOK_ID = /^book-[a-f0-9]{16}$/u
export const IMPORTED_ARTICLE_ID = /^book-[a-f0-9]{16}-a\d{1,4}$/u
export const KIND_NAMES: Record<BookKind, string> = { literature: '文学', magazine: '杂志', textbook: '教材' }
export const bookKind = (book: Pick<UploadedBookSummary, 'kind'>): BookKind => book.kind ?? 'literature'
export const processingOf = (book: UploadedBookSummary): ProcessingStatus => book.processing?.status ?? 'unprocessed'
/** Still being read on this Mac (a scanned PDF): nothing can be organised yet. */
export const ocrRunning = (book: UploadedBookSummary) => book.ocr?.status === 'pending' || book.ocr?.status === 'running'

const id = (value: string) => encodeURIComponent(value)
/** After a change to 书库 succeeds, lists read from it (今天's reading, 我的) refresh: see LIBRARY_CHANGED. */
const changes = <T,>(request: Promise<T>) => request.then((value) => { notifyLibraryChanged(); return value })
/** Both starts below need a JSON Content-Type (fetchJson sets it): the service refuses them otherwise, so another page cannot start them. */
export const uploadedBooksApi = {
  list: () => fetchJson<{ books: UploadedBookSummary[] }>('/api/library/books').then((result) => result.books),
  get: (bookId: string, signal?: AbortSignal) => fetchJson<UploadedBook>(`/api/library/books/${id(bookId)}`, { signal }),
  upload: (file: File, kind?: BookKind) => changes(fetchJson<UploadedBookImport>(`/api/library/books${kind ? `?kind=${kind}` : ''}`, {
    method: 'POST', body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Parcours-File-Name': encodeURIComponent(file.name) },
  })),
  update: (bookId: string, edits: { kind?: BookKind; title?: string; author?: string }) =>
    changes(fetchJson<{ book: UploadedBookSummary }>(`/api/library/books/${id(bookId)}`, { method: 'PATCH', body: JSON.stringify(edits) }).then((result) => result.book)),
  /** Moves the book to 最近删除; « 恢复 » puts it back as it was. */
  remove: (bookId: string) => changes(fetchJson<{ deleted: true; id: string }>(`/api/library/books/${id(bookId)}`, { method: 'DELETE' })),
  deleted: () => fetchJson<{ books: DeletedBook[] }>('/api/library/books/trash').then((result) => result.books),
  restoreDeleted: (bookId: string) => changes(fetchJson<{ book: UploadedBookSummary }>(`/api/library/books/trash/${id(bookId)}/restore`, { method: 'POST', body: '{}' }).then((result) => result.book)),
  purgeDeleted: (bookId: string) => fetchJson<{ purged: true; id: string }>(`/api/library/books/trash/${id(bookId)}`, { method: 'DELETE' }),
  /** A fingerprint of the books folder on disk (names, sizes, times); changes when Finder adds or removes a book. */
  signature: () => fetchJson<{ signature: string }>('/api/library/books/state').then((result) => result.signature),
  retryOcr: (bookId: string) => changes(fetchJson<{ book: UploadedBookSummary }>(`/api/library/books/${id(bookId)}/ocr`, { method: 'POST', body: '{}' }).then((result) => result.book)),
  /** `use` (AI 页 › 做成杂志/书): the model for this one organising only; without it, the service chosen in 设置. */
  preview: (bookId: string, signal?: AbortSignal, use?: ProcessModel) => fetchJson<{ id: string; kind: BookKind; status: ProcessingStatus; sends: ProcessSends }>(
    `/api/library/books/${id(bookId)}/process${use ? `?service=${encodeURIComponent(use.service)}&model=${encodeURIComponent(use.model)}` : ''}`, { signal }),
  process: (bookId: string, onEvent: (event: ProcessEvent) => void, signal?: AbortSignal, use?: ProcessModel) => changes(streamProcess(bookId, onEvent, signal, use)),
  /** Organised literature only, without text (importedReading.mjs; 今天's reading uses the same list). */
  literatureList: (signal?: AbortSignal): Promise<ImportedLiteratureSummary[]> => importedReadingApi.literature(signal),
  literature: (bookId: string, signal?: AbortSignal) => fetchJson<ImportedLiterature>(`/api/library/books/${id(bookId)}/literature`, { signal }),
  magazine: (bookId: string, signal?: AbortSignal) => fetchJson<ImportedMagazine>(`/api/library/books/${id(bookId)}/articles`, { signal }),
  /** One article, through importedReading.mjs: opening it counts as read for 阶梯任务. The service sends the full reading, page texts included. */
  article: (articleId: string, signal?: AbortSignal) => importedReadingApi.magazineArticle(articleId, signal) as unknown as Promise<ImportedArticleReading>,
  textbook: (bookId: string, signal?: AbortSignal) => fetchJson<ImportedTextbook>(`/api/library/books/${id(bookId)}/textbook`, { signal }),
  textbookPages: (bookId: string, pages: number[], signal?: AbortSignal) =>
    fetchJson<ImportedTextbookPages>(`/api/library/books/${id(bookId)}/pages?pages=${pages.join(',')}`, { signal }),
}

/** POST /:id/process: the ndjson events, in order; resolves with the organised book. Aborting the signal cancels on the service too. */
async function streamProcess(bookId: string, onEvent: (event: ProcessEvent) => void, signal?: AbortSignal, use?: ProcessModel): Promise<UploadedBookSummary> {
  let response: Response
  try {
    response = await fetch(`/api/library/books/${id(bookId)}/process`, { method: 'POST', body: use ? JSON.stringify({ service: use.service, model: use.model }) : '{}', headers: { 'Content-Type': 'application/json' }, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('本机服务没有响应，请稍后再试。', { cause: error })
  }
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new ApiError(payload.error ?? `整理没有开始（${response.status}）。`, response.status)
  }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  // Stopping lets go of the body at once, even one that did not come over the network.
  signal?.addEventListener('abort', () => { void reader.cancel().catch(() => undefined) }, { once: true })
  let buffered = '', book: UploadedBookSummary | undefined, failure: string | undefined
  const take = (line: string) => {
    if (!line.trim()) return
    let event: ProcessEvent
    try { event = JSON.parse(line) as ProcessEvent } catch { return }
    if (event.type === 'result') book = event.result.book
    if (event.type === 'error') failure = event.error
    onEvent(event)
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (signal?.aborted) throw new DOMException('整理已取消。', 'AbortError')
    buffered += decoder.decode(value, { stream: !done })
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    lines.forEach(take)
    if (done) break
  }
  take(buffered)
  if (failure) throw new Error(failure)
  if (!book) throw new Error('整理没有完成，请重试。')
  return book
}

/** Checks the service would make, before the file is sent at all. */
export function checkBookFile(file: File, kind: BookKind) {
  if (file.size > MAX_BOOK_BYTES) return '文件超过 50 MB，暂时无法导入。'
  if (kind !== 'literature' && !/\.pdf$/iu.test(file.name)) return '杂志和教材只接受 PDF 文件。'
  if (!/\.(?:epub|txt|pdf)$/iu.test(file.name)) return '只支持 EPUB、TXT 和 PDF 文件。'
  return undefined
}

/** An imported book in the reader's shape. Organised: its kept paragraphs and level; not yet: the imported text, no level. */
export const uploadedLiterature = (book: UploadedBook | ImportedLiterature): LiteratureText => ({
  id: book.id, ladder: Number.MAX_SAFE_INTEGER, level: 'chapters' in book ? book.level : '',
  author: book.author, title: book.title, paragraphs: book.paragraphs, uploaded: true,
})
export const uploadedAuthor = (author: string) => author || '自己导入'

/** 文学's imported books: only organised literature (AI 整理 done and current). The rest is in 书库 alone. */
export function useUploadedBooks() {
  const [books, setBooks] = useState<ImportedLiteratureSummary[]>([])
  useEffect(() => {
    let live = true
    void uploadedBooksApi.literatureList().then((list) => { if (live) setBooks(list) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  return { books }
}

/**
 * Changes made to the books folder outside the app (Finder): when the window comes back (focus, or the
 * page becoming visible) the folder's fingerprint is read once; if it differs from the last one seen,
 * LIBRARY_CHANGED goes out and every list read from 书库 reloads. No polling. Mounted once, app-wide.
 */
export function useLibraryFocusRefresh() {
  useEffect(() => {
    let last: string | undefined, live = true, busy = false
    const check = async () => {
      if (busy || document.visibilityState === 'hidden') return
      busy = true
      try {
        const next = await uploadedBooksApi.signature()
        if (live && last !== undefined && next !== last) notifyLibraryChanged()
        last = next
      } catch { /* The service may be restarting; the next focus tries again. */ } finally { busy = false }
    }
    // A change made by the app itself also moves the fingerprint: take it as seen.
    const changed = () => { void uploadedBooksApi.signature().then((next) => { last = next }, () => undefined) }
    const onBack = () => { void check() }
    onBack()
    window.addEventListener('focus', onBack)
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener(LIBRARY_CHANGED, changed)
    return () => {
      live = false
      window.removeEventListener('focus', onBack)
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener(LIBRARY_CHANGED, changed)
    }
  }, [])
}

/** 书库: every imported book, refreshed about every two seconds while one is being read on this Mac. */
export function useBookLibrary(pollMs = 2000) {
  const [books, setBooks] = useState<UploadedBookSummary[]>()
  const [error, setError] = useState<string>()
  const load = useCallback(() => uploadedBooksApi.list()
    .then((list) => { setBooks(list); setError(undefined) })
    .catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : '书库暂时读不到。') }), [])
  useEffect(() => {
    let live = true
    void uploadedBooksApi.list().then((list) => { if (live) setBooks(list) })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : '书库暂时读不到。') })
    return () => { live = false }
  }, [])
  // A change from elsewhere (Finder, seen when the window comes back; 最近删除's « 恢复 ») reloads the list.
  // So does coming back to 书库 in the same page (a link or a hash change to it, even to the route already
  // shown): the list is read again rather than kept from the last visit.
  useEffect(() => {
    const reload = () => { void load() }
    window.addEventListener(LIBRARY_CHANGED, reload)
    window.addEventListener('hashchange', reload)
    return () => { window.removeEventListener(LIBRARY_CHANGED, reload); window.removeEventListener('hashchange', reload) }
  }, [load])
  const reading = books?.some(ocrRunning) ?? false
  // A scanned book finishing its reading on this Mac changes 书库 too.
  const wasReading = useRef(false)
  useEffect(() => {
    if (wasReading.current && !reading) notifyLibraryChanged()
    wasReading.current = reading
  }, [reading])
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => { void load() }, pollMs)
    return () => clearInterval(timer)
  }, [reading, load, pollMs])
  const put = useCallback((book: UploadedBookSummary) => setBooks((current) => {
    const list = current ?? []
    return list.some((entry) => entry.id === book.id) ? list.map((entry) => entry.id === book.id ? book : entry) : [...list, book]
  }), [])
  const drop = useCallback((bookId: string) => setBooks((current) => current?.filter((entry) => entry.id !== bookId)), [])
  return { books, error, reload: load, put, drop }
}
