import { X } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ocrRunning, processingOf, uploadedBooksApi,
  type ProcessSends, type ProcessStage, type UploadedBookSummary,
} from '../learn/uploadedBooks'
import type { AiChoice } from './api'
import { refusalOf, type MakeKind } from './files'

/* 做成杂志 / 做成书 (docs/tasks/ai-sidebar-contract.md): the 书库 import and AI 整理, started from
   here with the model chosen in the bar for this one time. Import → (a scanned PDF is read on this
   Mac first) → what would be sent → 开始 → progress → 打开. Cancelling stops the request and moves the
   book to 最近删除; a book that was already in 书库 before is never deleted from here. */

const NAMES: Record<MakeKind, string> = { magazine: '杂志', literature: '书' }
const POLL_MS = 2000

type Flow = { step: 'chosen' }
  | { step: 'importing'; kind: MakeKind }
  | { step: 'reading'; kind: MakeKind; book: UploadedBookSummary; existed: boolean }
  | { step: 'preview'; kind: MakeKind; book: UploadedBookSummary; existed: boolean }
  | { step: 'confirm'; kind: MakeKind; book: UploadedBookSummary; existed: boolean; sends: ProcessSends; use: AiChoice }
  | { step: 'running'; kind: MakeKind; book: UploadedBookSummary; existed: boolean; stage?: ProcessStage; call?: number; calls?: number; done?: number }
  | { step: 'done'; kind: MakeKind; book: UploadedBookSummary; already?: boolean }
  | { step: 'failed'; kind: MakeKind; book?: UploadedBookSummary; error: string }
  | { step: 'cancelled'; kind: MakeKind; kept: boolean; error?: string }

const busyFlow = (step: Flow['step']) => ['importing', 'reading', 'preview', 'confirm', 'running'].includes(step)

function size(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

const SENDING: ProcessStage[] = ['sending', 'retrying', 'resending', 'cached', 'failed']
function Progress({ flow }: { flow: Extract<Flow, { step: 'running' }> }) {
  const stage = flow.stage ?? 'sending'
  const at = SENDING.includes(stage) ? 0 : stage === 'checking' ? 1 : 2
  const count = flow.calls ? ` ${flow.done ?? Math.max(0, (flow.call ?? 1) - 1)}/${flow.calls} 批` : ''
  const note = stage === 'retrying' ? '（重写）' : stage === 'resending' ? '（返回无效，再发一次）' : stage === 'cached' ? '（用缓存）' : stage === 'failed' ? '（一批没通过）' : ''
  const steps = [`发送中${count}${note}`, '核对', '保存']
  return <ol className="ai-file-steps" aria-label="整理进度">
    {steps.map((text, index) => <li key={index} aria-current={index === at ? 'step' : undefined} data-past={index < at || undefined}>{text}</li>)}
  </ol>
}

export function FileCard({ file, choice, usable, checkModel, modelName, onClose, onBusy }: {
  file: File; choice?: AiChoice; usable: boolean; checkModel?: string; modelName: string
  onClose: () => void; onBusy: (busy: boolean) => void
}) {
  const [flow, setFlow] = useState<Flow>({ step: 'chosen' })
  const [cancelling, setCancelling] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const live = useRef(true)
  // Set again on every mount: StrictMode mounts twice in development, and a guard left false drops every update.
  useEffect(() => { live.current = true; return () => { live.current = false; request.current?.abort() } }, [])
  useEffect(() => { onBusy(busyFlow(flow.step) || cancelling) }, [flow.step, cancelling, onBusy])
  const refused = refusalOf(file)
  const sameAsCheck = choice?.service === 'deepseek' && Boolean(checkModel) && choice.model === checkModel
  const blocked = refused ?? (sameAsCheck ? '核对用的也是这个模型，请换一个起草模型' : !usable || !choice ? '先在右上角选一个可用的模型' : undefined)
  const kindRefusal = (kind: MakeKind) => kind === 'magazine' && !/\.pdf$/iu.test(file.name) ? '杂志只接受 PDF 文件' : undefined
  const set = (next: Flow) => { if (live.current) setFlow(next) }

  const make = async (kind: MakeKind) => {
    if (blocked || kindRefusal(kind) || !choice) return
    const use = choice, controller = new AbortController()
    request.current = controller
    set({ step: 'importing', kind })
    let book: UploadedBookSummary, existed: boolean
    try {
      const imported = await uploadedBooksApi.upload(file, kind)
      book = imported.book; existed = imported.duplicate
    } catch (reason) {
      set({ step: 'failed', kind, error: reason instanceof Error ? reason.message : '没有导入成功。' }); return
    }
    if (controller.signal.aborted) return
    if (existed && processingOf(book) === 'processed') { set({ step: 'done', kind, book, already: true }); return }
    try {
      if (ocrRunning(book)) {
        set({ step: 'reading', kind, book, existed })
        let current = book
        while (ocrRunning(current)) {
          await new Promise((resolve) => setTimeout(resolve, POLL_MS))
          if (controller.signal.aborted) return
          current = (await uploadedBooksApi.list()).find((entry) => entry.id === book.id) ?? current
          if (controller.signal.aborted) return
          set({ step: 'reading', kind, book: current, existed })
        }
        book = current
        if (book.ocr?.status === 'failed') { set({ step: 'failed', kind, book, error: book.ocr.error ?? '本机文字识别没有完成。' }); return }
      }
      set({ step: 'preview', kind, book, existed })
      const { sends } = await uploadedBooksApi.preview(book.id, controller.signal, use)
      if (!controller.signal.aborted) set({ step: 'confirm', kind, book, existed, sends, use })
    } catch (reason) {
      if (!controller.signal.aborted) set({ step: 'failed', kind, book, error: reason instanceof Error ? reason.message : '整理没有开始。' })
    }
  }

  const start = async () => {
    if (flow.step !== 'confirm') return
    const { kind, book, existed, use } = flow
    const controller = new AbortController()
    request.current = controller
    set({ step: 'running', kind, book, existed, stage: 'sending', calls: flow.sends.calls })
    try {
      const done = await uploadedBooksApi.process(book.id, (event) => {
        if (event.type === 'progress' && !controller.signal.aborted) set({ step: 'running', kind, book, existed, ...event.progress })
      }, controller.signal, use)
      if (!controller.signal.aborted) set({ step: 'done', kind, book: done })
    } catch (reason) {
      if (!controller.signal.aborted) set({ step: 'failed', kind, book, error: reason instanceof Error ? reason.message : '整理没有完成。' })
    } finally { if (request.current === controller) request.current = undefined }
  }

  /** Stops the request first, then moves the book to 最近删除 (one that was in 书库 before stays). */
  const cancel = async () => {
    if (!('book' in flow) || !flow.book) return
    const { kind, book } = flow, existed = 'existed' in flow && flow.existed
    request.current?.abort(); request.current = undefined
    if (existed) { set({ step: 'cancelled', kind, kept: true }); return }
    setCancelling(true)
    try { await uploadedBooksApi.remove(book.id); set({ step: 'cancelled', kind, kept: false }) }
    catch (reason) { set({ step: 'cancelled', kind, kept: true, error: reason instanceof Error ? reason.message : '没有从书库移走。' }) }
    finally { if (live.current) setCancelling(false) }
  }

  const pages = 'book' in flow && flow.book?.pageCount ? ` · ${flow.book.pageCount} 页` : ''
  const busy = busyFlow(flow.step) || cancelling
  return <section className="ai-file" aria-label={`文件 ${file.name}`}>
    <div className="ai-file-head">
      <span className="ai-file-name" lang="fr">{file.name}</span>
      <span className="ai-file-meta">{size(file.size)}{pages}</span>
      {!busy && <button type="button" className="ai-file-close" aria-label="移除这个文件" title="移除这个文件" onClick={onClose}><X size={12} weight="bold" aria-hidden="true" /></button>}
    </div>
    {flow.step === 'chosen' && <>
      <div className="ai-file-actions">
        {(['magazine', 'literature'] as const).map((kind) => <button key={kind} type="button" className="btn3" disabled={Boolean(blocked ?? kindRefusal(kind))}
          title={kindRefusal(kind)} onClick={() => void make(kind)}>做成{NAMES[kind]}</button>)}
      </div>
      {blocked ? <p className="ai-file-note">{blocked}</p>
        : <p className="ai-file-note">用 {modelName} 整理，只这一次；导入后先告诉你会发送什么。{kindRefusal('magazine') ? ' EPUB 只能做成书。' : ''}</p>}
    </>}
    {flow.step === 'importing' && <p className="ai-file-note" role="status">正在导入…</p>}
    {flow.step === 'reading' && <div className="ai-file-row">
      <p className="ai-file-note" role="status">扫描版，正在本机识别文字 {flow.book.ocr?.done ?? 0}/{flow.book.ocr?.total ?? 0}</p>
      <button type="button" className="btn3 quiet" disabled={cancelling} onClick={() => void cancel()}>取消</button>
    </div>}
    {flow.step === 'preview' && <div className="ai-file-row">
      <p className="ai-file-note" role="status">正在算会发送什么…</p>
      <button type="button" className="btn3 quiet" disabled={cancelling} onClick={() => void cancel()}>取消</button>
    </div>}
    {flow.step === 'confirm' && <div className="ai-file-confirm" role="group" aria-label="确认发送">
      <p className="ai-file-sends">{flow.sends.text}</p>
      {flow.existed && <p className="ai-file-note">书库里已经有这本，取消时会留在书库。</p>}
      <div className="ai-file-actions">
        <button type="button" className="btn3 primary" disabled={cancelling} onClick={() => void start()}>开始</button>
        <button type="button" className="btn3 quiet" disabled={cancelling} onClick={() => void cancel()}>取消</button>
      </div>
    </div>}
    {flow.step === 'running' && <div className="ai-file-row" role="status">
      <Progress flow={flow} />
      <button type="button" className="btn3 quiet" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? '正在取消…' : '取消'}</button>
    </div>}
    {flow.step === 'done' && <p className="ai-file-note is-done" role="status">
      {flow.already ? `书库里已经有整理好的《${flow.book.title}》` : `已做成${NAMES[flow.kind]}《${flow.book.title}》`} · <Link to={flow.book.kind === 'literature' || (!flow.book.kind && flow.kind === 'literature')
        ? `/library/literature/${encodeURIComponent(flow.book.id)}` : `/library/cahiers?issue=${encodeURIComponent(flow.book.id)}`}>打开</Link>
      {' · '}<Link className="ai-file-secondary" to="/library/books">在书库查看</Link>
    </p>}
    {flow.step === 'failed' && <p className="ai-file-note is-error" role="alert">
      {flow.error}{flow.book && <> · <Link to="/library/books">去书库重试</Link></>}
    </p>}
    {flow.step === 'cancelled' && <p className="ai-file-note" role="status">
      {flow.error ? `已停止整理，但这本没有从书库移走：${flow.error}` : flow.kept ? '已取消，书库里原有的这本没有动。' : '已取消，这本没有留在书库（可在最近删除里找回）。'}
    </p>}
  </section>
}
