import { useEffect, useRef, useState, type ReactNode } from 'react'

/** A region that scrolls inside a fixed page; it joins the tab order only while it actually overflows. */
export function ScrollArea({ className, label, children }: { className?: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scrollable, setScrollable] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setScrollable(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  }, [children])
  return <div ref={ref} className={className} {...(scrollable ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}>{children}</div>
}
