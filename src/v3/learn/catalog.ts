import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, fetchJson, libraryApi } from '../api'
import { LIBRARY_CHANGED, notifyLibraryChanged } from './reading'
import type { UploadedBookSummary } from './uploadedBooks'

/* 书架 › 书库 as a catalogue (docs/tasks/library-redesign-contract.md §1–§3, §6): every magazine issue,
   literary text and textbook, bundled or imported, with a cover, one title and one author line. 书库 only
   lists and manages; reading happens on the 课本, 文学 and 电影手册 pages. */

export type CatalogSegment = 'magazine' | 'literature' | 'textbook'
export type CatalogStatus = 'new' | 'reading' | 'processing' | 'unprocessed' | 'stale' | 'failed' | 'ocr'
export interface CatalogItem {
  id: string
  segment: CatalogSegment
  source: 'bundled' | 'imported'
  title: string
  /** Empty: the page says 署名不详 (magazine) or 作者不详. */
  author: string
  authorSource?: 'index' | 'rule' | 'model' | 'metadata' | 'manifest' | 'publisher' | 'edited' | 'fallback'
  /** Pieces of the info line, joined with « · ». */
  info: string[]
  /** Sort key within the segment, ascending. */
  sort: string
  /** false: no image is asked for, the drawn cover stays. */
  cover: boolean
  status: CatalogStatus
  progress?: { read: number; total: number; unit: 'articles' | 'percent' }
  duplicateOf?: { id: string; number: string }
  canDelete: boolean
  canProcess: boolean
  canFillAuthors: boolean
  editable: boolean
  upload?: UploadedBookSummary
}
export interface CatalogArticle { id: string; title: string; author: string; pages: [number, number]; readMinutes: number; level: string }
export type CatalogContents =
  | { kind: 'magazine'; sections: { name: string; articles: CatalogArticle[] }[] }
  | { kind: 'literature'; chapters: { title: string; from: number }[]; paragraphCount: number }
  | { kind: 'textbook'; units: { title: string; pages?: [number, number] }[] }
  | { kind: 'none'; reason: string }
export interface CatalogDetail { item: CatalogItem; contents: CatalogContents }
/** What « 补全作者 » would send (GET …/authors). `articles: 0`: nothing left to fill. */
export interface AuthorSends { articles: number; calls: number; text: string }
export type AuthorEvent = { type: 'progress'; done: number; calls: number } | { type: 'result'; filled: number; total: number } | { type: 'error'; message: string }

/** 电影手册's issue picker: bundled issues first, then organised imported ones (one per issue number). */
export interface CahiersIssue {
  id: string; title: string; number?: string; source: 'bundled' | 'imported'
  articles: { id: string; title: string; author: string; pages: number[]; readMinutes: number; section?: string }[]
}

export const SEGMENTS: readonly (readonly [CatalogSegment, string])[] = [['magazine', '杂志'], ['literature', '文学'], ['textbook', '课本']]
export const SEGMENT_KEY = 'parcours.library.segment'
export function readSegment(): CatalogSegment {
  try {
    const value = localStorage.getItem(SEGMENT_KEY)
    return SEGMENTS.some(([key]) => key === value) ? value as CatalogSegment : 'magazine'
  } catch { return 'magazine' }
}
export function saveSegment(segment: CatalogSegment) {
  try { localStorage.setItem(SEGMENT_KEY, segment) } catch { /* A convenience only. */ }
}

/** The author line as shown: magazines and their articles say 署名不详, books 作者不详. */
export const authorLine = (author: string, segment: CatalogSegment) => author || (segment === 'magazine' ? '署名不详' : '作者不详')
/** The one small status line under a row. */
export function statusText(item: CatalogItem): string {
  const ocr = item.upload?.ocr
  let text: string
  if (ocr?.status === 'failed') text = '识别失败'
  else if (item.status === 'ocr') text = ocr ? `识别中 ${ocr.done}/${ocr.total}` : '识别中'
  else if (item.status === 'reading') text = !item.progress ? '在读' : item.progress.unit === 'articles' ? `读了 ${item.progress.read} 篇` : `读了 ${item.progress.read}%`
  else text = ({ new: '新增', processing: '整理中', unprocessed: '没整理', stale: '需要重新整理', failed: '整理失败' } as const)[item.status]
  return item.duplicateOf ? `${text} · 和内置第 ${item.duplicateOf.number} 期重复` : text
}
// Words a monogram skips: articles and elided articles, so « L'atelier B1 » reads AB, not LA.
const ARTICLES = new Set(['le', 'la', 'les', 'un', 'une', 'du', 'de', 'des', 'l', 'd'])
/**
 * The 1–2 letters a 书库 row-size (40×54) cover shows (LibraryParts.tsx): the first letter or digit
 * of each of the first two words, upper case, leaving out articles (Le, La, Les, Un, Une, Du, De, Des) and elisions (L', D')
 * wherever they stand; a title made only of those keeps them. « L'atelier B1 » → AB,
 * « Les Misérables » → M, « Cahiers du cinéma · Mai 2026 » → CC.
 */
export function monogram(title: string): string {
  const words = title.normalize('NFC').split(/[\s'’\-–—:·,.;!?«»"()[\]/]+/u).filter((word) => /[\p{L}\p{N}]/u.test(word))
  const kept = words.filter((word) => !ARTICLES.has(word.toLocaleLowerCase('fr')))
  return (kept.length ? kept : words).slice(0, 2).map((word) => /[\p{L}\p{N}]/u.exec(word)![0].toLocaleUpperCase('fr')).join('')
}

/** 电影手册's issue picker: the month and year (the title without « Cahiers du cinéma · »), then the
    number only when the issue has one; never a number from its place in the list. */
export function issueLabel(issue: Pick<CahiersIssue, 'title' | 'number' | 'source'>): string {
  const when = issue.title.replace(/^Cahiers du cin[ée]ma\s*·\s*/iu, '').trim() || issue.title
  return `${when}${issue.number ? ` · N° ${issue.number}` : ''}${issue.source === 'imported' ? ' · 导入' : ''}`
}
/**
 * Entering 电影手册 with ?issue=<id>: where to go instead, or undefined to stay. Stay when the article on
 * screen is one of the issue's; otherwise the issue's first article (an imported one in its own reader),
 * keeping ?issue= so its contents stay open. `shownArticleId` undefined: nothing of this issue is shown.
 */
export function issueEntry(issue: CahiersIssue, shownArticleId: string | undefined): string | undefined {
  if (shownArticleId && issue.articles.some((article) => article.id === shownArticleId)) return undefined
  const first = issue.articles[0]
  if (!first) return undefined
  const query = `?issue=${encodeURIComponent(issue.id)}`
  return issue.source === 'imported' ? `/library/magazines/${encodeURIComponent(first.id)}${query}` : `/library/cahiers/${encodeURIComponent(first.id)}${query}`
}
/** Being read on this Mac or organised: the list is read again every few seconds until it is done. */
export const catalogBusy = (item: CatalogItem) => item.status === 'ocr' || item.status === 'processing'
  || item.upload?.ocr?.status === 'pending' || item.upload?.ocr?.status === 'running'
export const sortItems = (items: CatalogItem[]) => [...items].sort((a, b) => a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0)

const id = (value: string) => encodeURIComponent(value)
const changes = <T,>(request: Promise<T>) => request.then((value) => { notifyLibraryChanged(); return value })
export const catalogApi = {
  list: (signal?: AbortSignal) => fetchJson<{ items: CatalogItem[] }>('/api/library/catalog', { signal }).then((result) => result.items),
  get: (itemId: string, signal?: AbortSignal) => fetchJson<CatalogDetail>(`/api/library/catalog/${id(itemId)}`, { signal }),
  coverUrl: (itemId: string) => `/api/library/catalog/${id(itemId)}/cover`,
  patch: (itemId: string, edits: { title?: string; author?: string }) =>
    changes(fetchJson<{ item: CatalogItem }>(`/api/library/catalog/${id(itemId)}`, { method: 'PATCH', body: JSON.stringify(edits) }).then((result) => result.item)),
  authorsPreview: (itemId: string, signal?: AbortSignal) => fetchJson<{ sends: AuthorSends }>(`/api/library/catalog/${id(itemId)}/authors`, { signal }).then((result) => result.sends),
  /** POST …/authors (JSON, so another page cannot start it): resolves with the result; aborting cancels on the service, keeping batches already done. */
  fillAuthors: (itemId: string, onEvent: (event: AuthorEvent) => void, signal?: AbortSignal) => changes(streamAuthors(itemId, onEvent, signal)),
  cahiersIssues: (signal?: AbortSignal) => fetchJson<{ issues: CahiersIssue[] }>('/api/library/cahiers/issues', { signal }).then((result) => result.issues),
}

/**
 * 电影手册's issues for the picker. Until the service answers /api/library/cahiers/issues (or if it fails),
 * the bundled index alone, so the picker keeps working.
 */
export const cahiersIssues = (signal?: AbortSignal): Promise<CahiersIssue[]> => catalogApi.cahiersIssues(signal).catch((reason: unknown) => {
  if (signal?.aborted) throw reason
  return libraryApi.cahiersIndex().then((index) => index.issues.map((issue) => ({ id: issue.id, title: issue.title, number: issue.number, source: 'bundled' as const,
    articles: issue.articles.map((article) => ({ id: article.id, title: article.title, author: article.author, pages: article.pages, readMinutes: article.readMinutes, section: article.section })) })))
})

async function streamAuthors(itemId: string, onEvent: (event: AuthorEvent) => void, signal?: AbortSignal) {
  let response: Response
  try {
    response = await fetch(`/api/library/catalog/${id(itemId)}/authors`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' }, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('本机服务没有响应，请稍后再试。', { cause: error })
  }
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({})) as { error?: string }
    throw new ApiError(payload.error ?? `补全作者没有开始（${response.status}）。`, response.status)
  }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  signal?.addEventListener('abort', () => { void reader.cancel().catch(() => undefined) }, { once: true })
  let buffered = '', result: { filled: number; total: number } | undefined, failure: string | undefined
  const take = (line: string) => {
    if (!line.trim()) return
    let event: AuthorEvent
    try { event = JSON.parse(line) as AuthorEvent } catch { return }
    if (event.type === 'result') result = { filled: event.filled, total: event.total }
    if (event.type === 'error') failure = event.message
    onEvent(event)
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (signal?.aborted) throw new DOMException('补全作者已取消。', 'AbortError')
    buffered += decoder.decode(value, { stream: !done })
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    lines.forEach(take)
    if (done) break
  }
  take(buffered)
  if (failure) throw new Error(failure)
  if (!result) throw new Error('补全作者没有完成，请重试。')
  return result
}

/** Reads again on LIBRARY_CHANGED and on a hash change; every `pollMs` while something is being read or organised. */
function useReloading(load: () => Promise<void>, busy: boolean, pollMs: number) {
  useEffect(() => {
    const reload = () => { void load() }
    window.addEventListener(LIBRARY_CHANGED, reload)
    window.addEventListener('hashchange', reload)
    return () => { window.removeEventListener(LIBRARY_CHANGED, reload); window.removeEventListener('hashchange', reload) }
  }, [load])
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => { void load() }, pollMs)
    return () => clearInterval(timer)
  }, [busy, load, pollMs])
}

/** 书库's list: every item of every segment. */
export function useCatalog(pollMs = 2000) {
  const [items, setItems] = useState<CatalogItem[]>()
  const [error, setError] = useState<string>()
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const load = useCallback(() => catalogApi.list()
    .then((list) => { if (live.current) { setItems(list); setError(undefined) } })
    .catch((reason: unknown) => { if (live.current) setError(reason instanceof Error ? reason.message : '书库暂时读不到。') }), [])
  useEffect(() => { void load() }, [load])
  const busy = items?.some(catalogBusy) ?? false
  // A scanned book finishing its reading on this Mac changes the other lists too.
  const wasBusy = useRef(false)
  useEffect(() => {
    if (wasBusy.current && !busy) notifyLibraryChanged()
    wasBusy.current = busy
  }, [busy])
  useReloading(load, busy, pollMs)
  return { items, error, reload: load }
}

/** One item and its contents (书库 › 详情). */
export function useCatalogItem(itemId: string, pollMs = 2000) {
  const [state, setState] = useState<{ id: string; detail?: CatalogDetail; error?: string; status?: number }>()
  const live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const load = useCallback(() => catalogApi.get(itemId)
    .then((detail) => { if (live.current) setState({ id: itemId, detail }) })
    .catch((reason: unknown) => {
      if (!live.current) return
      setState((current) => current?.id === itemId && current.detail && !(reason instanceof ApiError && reason.status === 404) ? current
        : { id: itemId, error: reason instanceof Error ? reason.message : '这一项没有打开。', status: reason instanceof ApiError ? reason.status : undefined })
    }), [itemId])
  useEffect(() => { void load() }, [load])
  const current = state?.id === itemId ? state : undefined
  useReloading(load, current?.detail ? catalogBusy(current.detail.item) : false, pollMs)
  return { detail: current?.detail, error: current?.error, missing: current?.status === 404, loading: !current, reload: load }
}
