import { useEffect, useState } from 'react'

/** Attach containerRef to a content-independent list body, excluding its header and pager. */
export function usePageSize(rowHeight: number) {
  const [container, containerRef] = useState<HTMLElement | null>(null)
  const [pageSize, setPageSize] = useState(1)
  useEffect(() => {
    if (!container) return
    let previous: number | undefined
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const height = entry.contentRect.height
      const fits = Number.isFinite(height) && Number.isFinite(rowHeight) && rowHeight > 0
        ? Math.max(1, Math.floor(height / rowHeight)) : 1
      // Shrink as soon as a row no longer fits. Adding a single row needs 2px
      // to spare; larger resizes apply immediately. Fractional measurements
      // around a boundary therefore cannot keep toggling the extra row.
      const next = previous !== undefined && fits === previous + 1 && height < fits * rowHeight + 2
        ? previous : fits
      previous = next
      setPageSize(next)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [container, rowHeight])
  return { containerRef, pageSize }
}
