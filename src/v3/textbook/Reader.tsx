import { ReadingTools } from '../reading/ReadingTools'
import { PageHead } from '../ui/PageHead'
import { MoreActions } from '../ui/MoreActions'
import { ProgressWarning } from './ProgressWarning'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BookChrome } from '../reading/ReadingChrome'
import { useBook } from './context'
import { fitPages, isTextInput, pageUrl, printedPage, sideMedia, turnPage, unitBoundary, unitFor, visiblePages } from './model'
import { PageSurface } from './PageSurface'
import { DottedWords } from '../reading/DottedWords'
import { MediaList } from './Textbooks'
import type { TextbookPage } from './types'

const PREFERENCE = 'parcours.textbook.spread'
function savedSpread(): boolean | undefined {
  try { const value = localStorage.getItem(PREFERENCE); return value === 'double' ? true : value === 'single' ? false : undefined } catch { return undefined }
}
function PageReader({ current }: { current: TextbookPage }) {
  const { book } = useBook()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [preference, setPreference] = useState(savedSpread)
  const [wide, setWide] = useState(() => window.innerWidth >= 1400)
  const double = preference ?? wide
  const [zoom, setZoom] = useState(false)
  const [jumpError, setJumpError] = useState('')
  const [size, setSize] = useState({ width: 0, height: 0 })
  const area = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const lastKey = useRef(current.key)
  const group = visiblePages(book.pages, current.key, double)
  const scale = fitPages(group, size.width - 24, size.height - 24) * (zoom ? 2 : 1)
  const unit = unitFor(book, current)
  const replay = book.media.find((medium) => medium.id === params.get('relisten') && medium.kind === 'audio')
  const nearby = replay ? [replay] : sideMedia(book, group)
  const back = turnPage(book.pages, current.key, double, -1), forward = turnPage(book.pages, current.key, double, 1)
  const go = (page?: TextbookPage) => { if (page) void navigate(`${pageUrl(book.id, page.key)}${params.size ? `?${params}` : ''}`) }
  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => {
      // Scrollbars appear only while zoomed; keep the fit baseline stable so
      // their width does not shrink the canvas below the requested 2x scale.
      setSize({ width: element.offsetWidth, height: element.offsetHeight })
      setWide(window.innerWidth >= 1400)
    }
    measure()
    const observer = new ResizeObserver(measure); observer.observe(element)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  useEffect(() => {
    if (lastKey.current !== current.key) {
      lastKey.current = current.key
      viewport.current?.scrollTo({ left: 0, top: 0 })
      area.current?.focus({ preventScroll: true })
    }
  }, [current.key])
  // Layout effect: the listener must hold the new page before the next key can
  // arrive, or a quick second arrow press turns from the old page again.
  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTextInput(event.target) || document.querySelector('dialog[open], .selection-translate, .st-trigger, .menu1-surface')) return
      if (event.key === 'Escape' && zoom) { event.preventDefault(); setZoom(false); return }
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || !window.getSelection()?.isCollapsed) return
      if (event.target instanceof Element && event.target.closest('button, a, video')) return
      let target: TextbookPage | undefined
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') target = turnPage(book.pages, current.key, double, event.key === 'ArrowLeft' ? -1 : 1)
      else if (event.key === 'Home' || event.key === 'End') target = unitBoundary(book, current, event.key === 'End')
      else return
      event.preventDefault(); if (target) void navigate(`${pageUrl(book.id, target.key)}${params.size ? `?${params}` : ''}`)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [book, current, double, navigate, zoom, params])
  return <div className="textbook3-reader page3 page5-fixed" ref={area} tabIndex={-1}>
    <PageHead toolbar titleLang="fr" title={book.sourceRef.label} actions={<>
      <button type="button" className="btn3 quiet" disabled={!back} onClick={() => go(back)}>上一{double ? '组' : '页'}</button>
      <button type="button" className="btn3 quiet" disabled={!forward} onClick={() => go(forward)}>下一{double ? '组' : '页'}</button>
      <button type="button" className="btn3 quiet" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? '还原' : '放大'}</button>
      <MoreActions>
      <form className="textbook3-jump" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get('page'); const page = printedPage(book.pages, typeof value === 'string' ? value : ''); if (!page) { setJumpError('书里没有这个印刷页码。'); return } setJumpError(''); go(page); area.current?.focus({ preventScroll: true }) }}>
        <label>页码 <input key={current.key} aria-label="印刷页码" name="page" inputMode="numeric" defaultValue={current.page ?? ''} aria-invalid={!!jumpError} aria-describedby={jumpError ? 'textbook-page-error' : undefined} /></label>
        <button className="btn3 quiet" type="submit">跳转</button>
      </form>
      <button type="button" className="btn3 quiet" aria-pressed={double} onClick={() => { const next = !double; setPreference(next); try { localStorage.setItem(PREFERENCE, next ? 'double' : 'single') } catch { /* preference is optional */ } }}>{double ? '双页' : '单页'}</button>
      </MoreActions>
    </>}><p className="page5-info">{unit ? `Unité ${unit.unit} · ` : ''}{group.map((p) => p.page === null ? '未编号页' : `p.${p.page}`).join(' / ')}</p></PageHead>
    <ReadingTools key={current.key} root={viewport} />
    <ProgressWarning />
    {jumpError && <p id="textbook-page-error" className="error3 textbook3-warning" role="alert">{jumpError}</p>}
    <div className={`textbook3-reading-area${nearby.length ? ' has-media' : ''}`}>
      <div className={`textbook3-viewport${zoom ? ' is-zoomed' : ''}`} ref={viewport} tabIndex={0} aria-label="教材翻页区">
        <div className="textbook3-spread" style={{ width: group.reduce((n, p) => n + p.width * scale, 0) + (group.length - 1) * 16, height: Math.max(...group.map((p) => p.height)) * scale }}>
          {/* The text layer's words already kept on this Mac are dotted; nothing is asked of a model. */}
          <DottedWords>{[...group, ...(forward ? [forward] : [])].map((page) => <PageSurface key={page.key} page={page} scale={scale} active={group.some((visible) => visible.key === page.key)} />)}</DottedWords>
        </div>
      </div>
      {nearby.length > 0 && <aside className="textbook3-side" aria-label="本页和本单元媒体">
        {nearby.length > 0 && <><h2>音频与视频</h2>{replay && <p className="note3">重听本单元音频，听到 80% 完成输入。</p>}<MediaList media={nearby} page={current.page ?? undefined} /></>}
      </aside>}
    </div>
    <p className="note3 textbook5-keyboard">← → 翻页 · Home / End 到单元首尾 · 段落上回车划选</p>
  </div>
}
/** The textbook reader inside the v7 reading chrome (looked-up words beside the pages, focus mode). */
export function TextbookReader() {
  return <BookChrome><TextbookPages /></BookChrome>
}

function TextbookPages() {
  const { page: key = '' } = useParams()
  const { book } = useBook()
  const current = book.pages.find((p) => p.key === key)
  if (!current) return <div className="page3"><p role="alert">书里没有这一页。</p><Link to={`/library/textbooks/${book.id}`}>返回目录</Link></div>
  return <PageReader current={current} />
}
