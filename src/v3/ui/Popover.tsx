import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { prefersReducedMotion } from '../shell/appearance'

/** A glass card that grows from what was clicked: under it when there is room, above otherwise.
    Esc, a click elsewhere or scrolling the page behind puts it away. `align="end"` hangs it from
    the anchor's right edge (a toolbar button at the window's right). */
export function Popover({ anchor, close, label, className, align = 'start', children }: {
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width'>; close: () => void; label: string; className?: string; align?: 'start' | 'end'; children: ReactNode
}) {
  const card = useRef<HTMLDivElement>(null)
  const { left: anchorLeft, right: anchorRight, top: anchorTop, bottom: anchorBottom, width: anchorWidth } = anchor
  useLayoutEffect(() => {
    const node = card.current
    if (!node) return
    // Under the anchor when there is room, above otherwise; decided once, so a card that grows stays on its side.
    let below: boolean | undefined
    const place = () => {
      const width = node.offsetWidth, height = node.offsetHeight
      const wanted = align === 'end' ? anchorRight - width : anchorLeft - 2
      const left = Math.max(12, Math.min(wanted, window.innerWidth - width - 12))
      below ??= anchorBottom + height + 16 <= window.innerHeight || anchorTop - height - 8 < 12
      const top = below ? Math.max(12, Math.min(anchorBottom + 8, window.innerHeight - height - 12)) : Math.max(12, anchorTop - height - 8)
      node.style.left = `${left}px`
      node.style.top = `${top}px`
      const originX = Math.max(0, Math.min(width, anchorLeft + anchorWidth / 2 - left))
      node.style.transformOrigin = `${originX}px ${below ? '0' : '100%'}`
    }
    place()
    // What it holds may change while it is open (a word's forms in place of its note): it keeps its place by the anchor.
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place)
    resize?.observe(node)
    if (typeof node.animate === 'function') {
      if (prefersReducedMotion()) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })
      else {
        // It rises from its anchor: 6 px and a touch of scale over 190 ms, the fade done by 150 ms.
        node.animate([{ transform: `translate3d(0, ${below ? 6 : -6}px, 0) scale(.97)` }, { transform: 'none' }], { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
        node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })
      }
    }
    return () => resize?.disconnect()
  }, [anchorLeft, anchorRight, anchorTop, anchorBottom, anchorWidth, align])
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!card.current?.contains(event.target as Node)) close() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }
    const scroll = (event: Event) => { if (event.target instanceof Node && !card.current?.contains(event.target)) close() }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [close])
  return createPortal(<div className={`v8-popover${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} ref={card}>{children}</div>, document.body)
}
