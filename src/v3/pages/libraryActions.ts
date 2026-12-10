import { useEffect, useRef, useState, type FormEvent } from 'react'
import { catalogApi, type AuthorSends, type CatalogItem } from '../learn/catalog'
import { ocrRunning, processingOf, uploadedBooksApi, type BookKind, type ProcessSends, type ProcessStage } from '../learn/uploadedBooks'

/* What the ••• menu of one 书库 item can do, shared by the list row and the item page (LibraryParts.tsx
   draws it). Each action that sends text to a model is two steps: first what would be sent, then send. */

/** Same limit as the service: a title of 1–200 characters, an author of at most 200. */
export const MAX_META = 200
/** As the service stores it: spaces collapsed and trimmed. */
export const tidy = (value: string) => value.replace(/\s+/gu, ' ').trim()

export type Organise = { step: 'preview' } | { step: 'confirm'; sends: ProcessSends }
  | { step: 'running'; stage?: ProcessStage; call?: number; calls?: number; done?: number } | { step: 'failed'; error: string }
export type Authors = { step: 'preview' } | { step: 'confirm'; sends: AuthorSends } | { step: 'running'; done: number; calls: number }
  | { step: 'done'; filled: number; total: number } | { step: 'failed'; error: string }
export type Edit = { title: string; author: string; kind: BookKind; saving?: boolean; error?: string }
export type Panel = { mode: 'organise'; state: Organise } | { mode: 'authors'; state: Authors } | { mode: 'edit'; state: Edit }
  | { mode: 'delete'; busy?: boolean; error?: string } | { mode: 'error'; error: string }
export interface MenuEntry { key: string; label: string; run: () => void; disabled?: boolean; danger?: boolean }

export function useItemActions(item: CatalogItem, { onChanged, onRemoved }: { onChanged: () => void; onRemoved: (item: CatalogItem) => void }) {
  const [panel, setPanel] = useState<Panel>()
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [])
  const upload = item.upload
  const kind: BookKind = item.segment
  const scanning = upload ? ocrRunning(upload) : item.status === 'ocr'
  const organising = panel?.mode === 'organise' && panel.state.step === 'running'
  const busy = scanning || item.status === 'processing' || organising

  const begin = () => { request.current?.abort(); const controller = new AbortController(); request.current = controller; return controller }
  const close = () => { request.current?.abort(); request.current = undefined; setPanel(undefined) }

  const organise = async () => {
    const controller = begin()
    setPanel({ mode: 'organise', state: { step: 'preview' } })
    try { const { sends } = await uploadedBooksApi.preview(item.id, controller.signal); if (!controller.signal.aborted) setPanel({ mode: 'organise', state: { step: 'confirm', sends } }) }
    catch (reason) { if (!controller.signal.aborted) setPanel({ mode: 'organise', state: { step: 'failed', error: reason instanceof Error ? reason.message : '整理没有开始，请重试。' } }) }
  }
  const sendOrganise = async () => {
    const controller = begin()
    setPanel({ mode: 'organise', state: { step: 'running', stage: 'sending' } })
    try {
      await uploadedBooksApi.process(item.id, (event) => {
        if (event.type === 'progress' && !controller.signal.aborted) setPanel({ mode: 'organise', state: { step: 'running', stage: event.progress.stage, call: event.progress.call, calls: event.progress.calls, done: event.progress.done } })
      }, controller.signal)
      if (controller.signal.aborted) return
      setPanel(undefined); onChanged()
    } catch (reason) {
      if (controller.signal.aborted) return
      setPanel({ mode: 'organise', state: { step: 'failed', error: reason instanceof Error ? reason.message : '整理没有完成，请重试。' } })
      // The service has written the failure: the row shows it as stored (整理失败 and its reason).
      onChanged()
    } finally { if (request.current === controller) request.current = undefined }
  }

  const authors = async () => {
    const controller = begin()
    setPanel({ mode: 'authors', state: { step: 'preview' } })
    try { const sends = await catalogApi.authorsPreview(item.id, controller.signal); if (!controller.signal.aborted) setPanel({ mode: 'authors', state: { step: 'confirm', sends } }) }
    catch (reason) { if (!controller.signal.aborted) setPanel({ mode: 'authors', state: { step: 'failed', error: reason instanceof Error ? reason.message : '没有算出要补的文章，请重试。' } }) }
  }
  const sendAuthors = async (calls: number) => {
    const controller = begin()
    setPanel({ mode: 'authors', state: { step: 'running', done: 0, calls } })
    try {
      const result = await catalogApi.fillAuthors(item.id, (event) => {
        if (event.type === 'progress' && !controller.signal.aborted) setPanel({ mode: 'authors', state: { step: 'running', done: event.done, calls: event.calls } })
      }, controller.signal)
      if (controller.signal.aborted) return
      setPanel({ mode: 'authors', state: { step: 'done', ...result } }); onChanged()
    } catch (reason) {
      if (controller.signal.aborted) return
      setPanel({ mode: 'authors', state: { step: 'failed', error: reason instanceof Error ? reason.message : '补全作者没有完成，请重试。' } })
      onChanged()
    } finally { if (request.current === controller) request.current = undefined }
  }
  /** Stopping keeps the batches already done (the service saves each one). */
  const stopAuthors = () => { close(); onChanged() }

  const edit = () => { close(); setPanel({ mode: 'edit', state: { title: item.title, author: item.author, kind } }) }
  const setEdit = (next: Edit) => setPanel({ mode: 'edit', state: next })
  /** Only the fields that changed are sent; nothing changed closes without a request. */
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (panel?.mode !== 'edit') return
    const state = panel.state
    if (state.saving || !tidy(state.title)) return
    const changes: { title?: string; author?: string; kind?: BookKind } = {}
    if (tidy(state.title) !== item.title) changes.title = tidy(state.title)
    if (tidy(state.author) !== item.author) changes.author = tidy(state.author)
    if (upload?.format === 'pdf' && state.kind !== kind) changes.kind = state.kind
    if (!Object.keys(changes).length) { setPanel(undefined); return }
    setPanel({ mode: 'edit', state: { ...state, saving: true, error: undefined } })
    try {
      // A new kind (imported PDF only) goes through 书库's own record; title and author through the catalogue.
      if (changes.kind) await uploadedBooksApi.update(item.id, changes)
      else await catalogApi.patch(item.id, changes)
      setPanel(undefined); onChanged()
    } catch (reason) {
      setPanel((current) => current?.mode === 'edit' ? { mode: 'edit', state: { ...current.state, saving: false, error: reason instanceof Error ? reason.message : '没有保存，请重试。' } } : current)
    }
  }

  const retryOcr = async () => {
    close()
    try { await uploadedBooksApi.retryOcr(item.id); onChanged() } catch (reason) { setPanel({ mode: 'error', error: reason instanceof Error ? reason.message : '没有开始重新识别。' }) }
  }
  const askDelete = () => { close(); setPanel({ mode: 'delete' }) }
  const remove = async () => {
    request.current?.abort()
    setPanel({ mode: 'delete', busy: true })
    try { await uploadedBooksApi.remove(item.id); setPanel(undefined); onRemoved(item) }
    catch (reason) { setPanel({ mode: 'delete', error: reason instanceof Error ? reason.message : '没有删除，请重试。' }) }
  }

  const state = upload ? processingOf(upload) : undefined
  const entries: MenuEntry[] = []
  if (item.canProcess && upload?.ocr?.status !== 'failed') entries.push({ key: 'organise', run: () => void organise(), disabled: busy,
    label: state === 'processed' || state === 'stale' || item.status === 'stale' ? '重新整理…' : state === 'failed' && upload?.processing?.batches?.failed ? '重试没通过的批次…' : 'AI 整理…' })
  if (item.canProcess && upload?.ocr?.status === 'failed') entries.push({ key: 'ocr', label: '重新识别', run: () => void retryOcr() })
  if (item.canFillAuthors) entries.push({ key: 'authors', label: '补全作者…', run: () => void authors(), disabled: busy })
  if (item.editable) entries.push({ key: 'edit', label: '编辑标题和作者…', run: edit, disabled: busy })
  if (item.canDelete) entries.push({ key: 'delete', label: '删除…', run: askDelete, disabled: organising || item.status === 'processing', danger: true })

  return { panel, entries, close, sendOrganise: () => void sendOrganise(), sendAuthors: (calls: number) => void sendAuthors(calls), stopAuthors, setEdit, save: (event: FormEvent) => void save(event), remove: () => void remove() }
}
export type ItemActions = ReturnType<typeof useItemActions>
