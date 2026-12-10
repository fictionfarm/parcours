import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pager } from './Pager'
import { usePageSize } from './usePageSize'
/** The measured body never takes its height from the rows. Long individual rows remain readable. */
export function PagedList({ items, rowHeight = 72, label, className = '', initialIndex = 0 }: { items: ReactNode[]; rowHeight?: number; label: string; className?: string; initialIndex?: number }) {
  const list = useRef<HTMLUListElement>(null)
  const [measuredRow, setMeasuredRow] = useState(rowHeight)
  const { containerRef, pageSize } = usePageSize(Math.max(rowHeight, measuredRow))
  useEffect(() => {
    const element = list.current
    if (!element) return
    const measure = () => {
      const height = Math.max(rowHeight, ...Array.from(element.children, (row) => Math.ceil(row.getBoundingClientRect().height)))
      setMeasuredRow((previous) => Math.max(previous, height))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    measure()
    return () => observer.disconnect()
  }, [items, rowHeight])
  const [anchor, setAnchor] = useState(Math.max(0, initialIndex))
  const pages = Math.max(1, Math.ceil(items.length / pageSize)), page = Math.min(Math.floor(anchor / pageSize) + 1, pages)
  return <div className={`paged5 ${className}`}><div className="paged5-body" ref={containerRef}>
    <ul ref={list} className="list5" aria-label={label}>{items.slice((page - 1) * pageSize, page * pageSize)}</ul>
  </div><Pager page={page} pages={pages} onChange={(next) => setAnchor((next - 1) * pageSize)} label={`${label}分页`} /></div>
}
