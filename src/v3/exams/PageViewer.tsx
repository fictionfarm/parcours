import { useState } from 'react'
import type { ExamPage } from './types'

export function PageViewer({ exam, pages, label, initialIndex = 0 }: { exam: string; pages: ExamPage[]; label: string; initialIndex?: number }) {
  const [index, setIndex] = useState(initialIndex)
  const [zoom, setZoom] = useState(false)
  const [failed, setFailed] = useState<string>()
  const current = pages[Math.min(index, pages.length - 1)]
  if (!current) return <p className="note3">{label}尚未定位。</p>
  const src = current.image ? `/api/exams/${current.examId ?? exam}/${current.image}` : undefined
  return <section className="exam6-viewer" aria-label={label}>
    <div className="row3 exam6-toolbar">
      <button type="button" className="btn3" disabled={index === 0} onClick={() => setIndex((n) => n - 1)}>上一页</button>
      <span aria-live="polite">{label} · {index + 1}/{pages.length} · 原页 {current.number}</span>
      <button type="button" className="btn3" disabled={index >= pages.length - 1} onClick={() => setIndex((n) => n + 1)}>下一页</button>
      <button type="button" className="btn3" aria-pressed={zoom} onClick={() => setZoom((v) => !v)}>{zoom ? '适合宽度' : '放大原页'}</button>
    </div>
    {src && failed !== src ? <div className={`exam6-image${zoom ? ' is-zoomed' : ''}`} tabIndex={0} aria-label="原页图片，可滚动查看" onKeyDown={(event) => { if (event.key === 'Escape') setZoom(false) }}>
      <img src={src} alt={`${label}，${current.file}，第 ${current.number} 页`} onError={() => setFailed(src)} />
    </div> : <p role="alert">页面图片未生成或读取失败。请重新导入这套样题。</p>}
  </section>
}
