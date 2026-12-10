import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Outlet, useParams } from 'react-router-dom'
import { textbookApi } from './api'
import { AudioBar } from './AudioBar'
import { BookContext } from './context'
import { MediaOverlay, type Overlay } from './MediaOverlay'
import { unitFor } from './model'
import type { BookProgress, Medium, PageText, Textbook, TextbookPage } from './types'

function LoadedBook({ book }: { book: Textbook }) {
  const [progress, setProgress] = useState<BookProgress>()
  const [progressError, setProgressError] = useState('')
  const [audio, setAudio] = useState<{ medium: Medium; page?: number; trigger: HTMLElement; serial: number }>()
  const [overlay, setOverlay] = useState<Overlay>()
  const sessionId = useRef(crypto.randomUUID())
  const texts = useRef(new Map<string, Promise<PageText>>())
  const refresh = useCallback(() => {
    void textbookApi.progress().then((value) => { setProgress(value[book.id]); setProgressError('') }).catch(() => setProgressError('阅读进度读取失败。'))
  }, [book.id])
  useEffect(refresh, [refresh])
  const text = useCallback((page: TextbookPage) => {
    let pending = texts.current.get(page.key)
    if (!pending) {
      pending = textbookApi.text(book.id, page.key).catch((reason: unknown) => { texts.current.delete(page.key); throw reason })
      texts.current.set(page.key, pending)
    }
    return pending
  }, [book.id])
  const view = useCallback(async (page: TextbookPage) => {
    if (page.page == null) return
    const unit = unitFor(book, page)?.unit
    await textbookApi.view({ kind: 'textbook', id: book.id, label: book.sourceRef.label, page: page.page, ...(unit === undefined ? {} : { unit }) }, sessionId.current, new Date().toISOString())
    window.dispatchEvent(new Event('parcours:learning-changed'))
    refresh()
  }, [book, refresh])
  const play = (medium: Medium, trigger: HTMLElement, page?: number) => {
    if (medium.kind === 'video') { setAudio(undefined); setOverlay({ kind: 'video', medium, trigger }) }
    else { setOverlay(undefined); setAudio((current) => ({ medium, page, trigger, serial: (current?.serial ?? 0) + 1 })) }
  }
  return <BookContext.Provider value={{ book, progress, progressError, retryProgress: refresh, play, text, view, image: (src, title, trigger) => setOverlay({ kind: 'image', src, title, trigger }) }}>
    <div className="textbook3-book">
      <div className="textbook3-outlet"><Outlet /></div>
      {audio && <AudioBar key={`${audio.medium.id}:${audio.serial}`} bookId={book.id} medium={audio.medium} page={audio.page} onClose={() => { setAudio(undefined); if (audio.trigger.isConnected) audio.trigger.focus({ preventScroll: true }) }} />}
      {overlay && <MediaOverlay bookId={book.id} overlay={overlay} onClose={() => setOverlay(undefined)} />}
    </div>
  </BookContext.Provider>
}
export function BookLayout() {
  const { id = '' } = useParams()
  const [loaded, setLoaded] = useState<{ id: string; book?: Textbook; error?: string }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    void textbookApi.book(id).then((book) => { if (live) setLoaded({ id, book }) }).catch((reason: unknown) => { if (live) setLoaded({ id, error: reason instanceof Error ? reason.message : '教材读取失败。' }) })
    return () => { live = false }
  }, [id, attempt])
  if (loaded?.id !== id) return <p className="page3" role="status">正在打开教材…</p>
  if (!loaded.book) return <div className="page3"><p className="error3" role="alert">{loaded.error}</p><button type="button" className="btn3" onClick={() => setAttempt((n) => n + 1)}>重试打开教材</button> <Link to="/library/textbooks">返回课本</Link></div>
  return <LoadedBook key={id} book={loaded.book} />
}
