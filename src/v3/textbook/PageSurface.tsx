import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useBook } from './context'
import { DottedText } from '../reading/DottedWords'
import { assetUrl, lineStyle, mediaLabel, unitFor } from './model'
import type { Box, PageText, TextbookPage, TextLine } from './types'

function Line({ line, origin, source }: { line: TextLine; origin: Box; source: { id: string; label: string; unit?: string; page?: number } }) {
  const span = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const element = span.current
    if (!element) return
    const fit = () => { element.style.transform = lineStyle(line.bbox, element.offsetWidth).transform }
    fit()
    let live = true
    void document.fonts?.ready.then(() => { if (live) fit() })
    return () => { live = false }
  }, [line])
  return <span ref={span} className="textbook3-line" lang="fr" data-line={line.id} data-source-kind="textbook" data-source-id={source.id}
    data-source-label={source.label} data-source-unit={source.unit} data-page={source.page} data-accuracy={line.accuracy}
    style={{ ...lineStyle(line.bbox, 0), left: line.bbox.x - origin.x, top: line.bbox.y - origin.y }}><DottedText text={line.text} /></span>
}
function Paragraph({ lines, text, index, page }: { lines: TextLine[]; text: string; index: number; page: TextbookPage }) {
  const { book } = useBook()
  const x = Math.min(...lines.map((l) => l.bbox.x)), y = Math.min(...lines.map((l) => l.bbox.y))
  const box = { x, y, width: Math.max(...lines.map((l) => l.bbox.x + l.bbox.width)) - x, height: Math.max(...lines.map((l) => l.bbox.y + l.bbox.height)) - y }
  return <p className="textbook3-paragraph" lang="fr" tabIndex={0} data-paragraph={index} data-selection-context={text}
    data-source-kind="textbook" data-source-id={book.id} data-source-label={book.sourceRef.label} data-source-unit={unitFor(book, page)?.unit} data-page={page.page ?? undefined}
    data-accuracy={lines.some((line) => line.accuracy === 'ocr') ? 'ocr' : lines[0].accuracy}
    aria-label={`${text}（回车划选这一段）`} style={{ left: x, top: y, width: box.width, height: box.height }}
    onKeyDown={(event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      const range = document.createRange(); range.selectNodeContents(event.currentTarget)
      const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range)
    }}>
    {lines.map((line) => <Fragment key={line.id}><Line line={line} origin={box} source={{ id: book.id, label: book.sourceRef.label, unit: unitFor(book, page)?.unit, page: page.page ?? undefined }} />{' '}</Fragment>)}
  </p>
}
export function PageSurface({ page, scale, active = true }: { page: TextbookPage; scale: number; active?: boolean }) {
  const { book, text, view, image, play } = useBook()
  const [data, setData] = useState<PageText>()
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const save = () => { void view(page).then(() => setSaveError('')).catch(() => setSaveError('这一页的阅读进度没有保存上。')) }
  useEffect(() => {
    let live = true
    void text(page).then((value) => { if (live) { setData(value); setError('') } }).catch(() => { if (live) setError('这一页的文字读取失败。') })
    return () => { live = false }
  }, [page, text, attempt])
  useEffect(() => {
    if (!active || !data || !loaded) return
    let live = true
    void view(page).then(() => { if (live) setSaveError('') }).catch(() => { if (live) setSaveError('这一页的阅读进度没有保存上。') })
    return () => { live = false }
  }, [active, data, loaded, page, view])
  const byId = new Map(data?.lines.map((line) => [line.id, line]))
  const assigned = new Set(data?.paragraphs.flatMap((p) => p.lineIds))
  const paragraphs = [...(data?.paragraphs ?? []), ...(data?.lines.filter((l) => !assigned.has(l.id)).map((l) => ({ text: l.text, lineIds: [l.id] })) ?? [])]
  const pageLabel = page.page === null ? '未编号页' : `p.${page.page}`
  return <section hidden={!active} className={active ? 'textbook3-page' : 'textbook3-preload'} aria-label={`教材页面 ${pageLabel}`} style={{ width: page.width * scale, height: page.height * scale }}>
    <div className="textbook3-canvas" style={{ width: page.width, height: page.height, transform: `scale(${scale})`, '--textbook-scale': Math.max(scale, 0.01) } as CSSProperties}>
      {book.format === 'epub' ? <iframe key={attempt} title={`${book.sourceRef.label} ${pageLabel} 原版页面`} src={assetUrl(book.id, 'pages', page.key)} sandbox="allow-same-origin" tabIndex={-1} aria-hidden="true" width={page.width} height={page.height} onLoad={(event) => { if (event.currentTarget.contentDocument?.contentType === 'text/html') setLoaded(true); else setError('这一页的原版页面读取失败。') }} />
        : <img key={attempt} className="textbook3-scan" src={assetUrl(book.id, 'pages', page.key)} alt="" draggable={false} onLoad={() => setLoaded(true)} onError={() => setError('这一页的图片读取失败。')} />}
      {data?.images?.map((picture, index) => <button key={`${picture.src}:${index}`} type="button" className="textbook3-hotspot textbook3-picture" aria-label={`放大图片 ${index + 1} · ${pageLabel}`}
        style={{ left: picture.bbox.x, top: picture.bbox.y, width: picture.bbox.width, height: picture.bbox.height }}
        onClick={(event) => image(picture.src, `图片 ${index + 1} · ${pageLabel}`, event.currentTarget)} />)}
      <div className="textbook3-text" aria-label="可划选文字">{paragraphs.map((paragraph, index) => {
        const lines = paragraph.lineIds.flatMap((id) => { const line = byId.get(id); return line ? [line] : [] })
        return lines.length > 0 && <Paragraph key={index} lines={lines} text={paragraph.text} index={index} page={page} />
      })}</div>
      {book.format === 'epub' && page.page != null && book.media.flatMap((medium) => medium.locations.filter((location) => location.page === page.page && location.bbox).map((location, index) => <button key={`${medium.id}:${index}`} type="button" className="textbook3-hotspot textbook3-media" aria-label={`播放 ${mediaLabel(medium)}`}
        style={{ left: location.bbox!.x, top: location.bbox!.y, width: location.bbox!.width, height: location.bbox!.height }} onClick={(event) => play(medium, event.currentTarget, page.page ?? undefined)} />))}
    </div>
    {error && <div className="textbook3-page-error" role="alert">{error} <button className="btn3" type="button" onClick={() => setAttempt((n) => n + 1)}>重试读取页面</button></div>}
    {saveError && <div className="textbook3-page-error" role="alert">{saveError} <button className="btn3" type="button" onClick={save}>重试保存</button></div>}
  </section>
}
