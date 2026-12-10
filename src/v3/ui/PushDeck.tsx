import { Children, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { prefersReducedMotion } from '../shell/appearance'
import { DRAG_CLICK_GUARD, SWIPE_LEAD } from '../shell/pageMotion'

/** Panes side by side; the chosen one fills the frame and its neighbours are a push away. Changing
    `index` slides the row (280 ms); a drag with the pointer or a sideways two-finger swipe follows the
    hand and settles on the neighbour past 20 % of the width or on a quick flick. Never scales.
    The panes not shown are inert. `paneProps` puts the tabpanel's attributes on the shown pane.
    The frame is as tall as the shown pane's own content, not as the tallest pane: a short pane leaves
    no blank under it. Where the window leaves less room than that, the frame takes what there is and
    the pane fits inside it (its list scrolls). */
export function PushDeck({ index, onIndex, children, className, paneProps }: {
  index: number; onIndex: (index: number) => void; children: ReactNode; className?: string
  paneProps?: (at: number) => Record<string, string | undefined>
}) {
  const viewport = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null)
  const panes = Children.toArray(children), last = panes.length - 1
  const live = useRef({ index, last, onIndex })
  useEffect(() => { live.current = { index, last, onIndex } })

  useEffect(() => {
    const frame = viewport.current, row = track.current
    if (!frame || !row) return
    const drag = { id: -1, x: 0, y: 0, dx: 0, at: 0, on: false, wheel: 0, idle: 0, locked: false, unlock: 0, since: 0, lead: 0, calm: 0, following: false }
    const place = (dx: number) => {
      const { index: at, last: end } = live.current
      // Past either end the row resists, as a list does.
      const shown = (dx > 0 && at === 0) || (dx < 0 && at === end) ? dx * .28 : dx
      row.style.transform = `translate3d(calc(${-at * 100}% + ${shown}px), 0, 0)`
    }
    const settle = (dx: number, fast: boolean) => {
      const { index: at, last: end, onIndex: go } = live.current
      row.removeAttribute('data-dragging')
      row.style.transform = ''
      const far = Math.abs(dx) > frame.clientWidth * .2 || fast
      const to = far ? Math.max(0, Math.min(end, at + (dx < 0 ? 1 : -1))) : at
      if (to !== at) go(to)
    }
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || prefersReducedMotion()) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
      Object.assign(drag, { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, at: event.timeStamp, on: false })
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== drag.id) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!drag.on) {
        if (Math.hypot(dx, dy) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.25) return
        // Selecting French with the mouse must stay possible: a drag that starts on text selects.
        if (event.pointerType === 'mouse' && window.getSelection()?.toString()) { drag.id = -1; return }
        drag.on = true
        row.setAttribute('data-dragging', '')
        try { frame.setPointerCapture(event.pointerId) } catch { /* The drag still follows while the pointer is over the deck. */ }
      }
      event.preventDefault()
      drag.dx = dx
      place(dx)
    }
    const up = (event: PointerEvent) => {
      if (event.pointerId !== drag.id) return
      drag.id = -1
      if (!drag.on) return
      const speed = Math.abs(drag.dx) / Math.max(1, event.timeStamp - drag.at)
      settle(drag.dx, speed > .45 && Math.abs(drag.dx) > 24)
      // The click that ends a drag is not a click on what lies under it.
      const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault() }
      frame.addEventListener('click', swallow, { capture: true, once: true })
      window.setTimeout(() => frame.removeEventListener('click', swallow, true), DRAG_CLICK_GUARD)
    }
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || prefersReducedMotion() || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.4) return
      // The deck owns a sideways swipe over it; the page behind does not move.
      event.preventDefault(); event.stopPropagation()
      if (drag.locked) {
        // Locked for 420 ms after a change, and for as long as the swipe's momentum keeps coming: one swipe, one pane.
        window.clearTimeout(drag.unlock)
        drag.unlock = window.setTimeout(() => { drag.locked = false }, Math.max(180, 420 - (event.timeStamp - drag.since)))
        return
      }
      if (!drag.following) {
        // Followed once it has gone 18 px sideways, counted over the gesture.
        drag.lead += event.deltaX
        window.clearTimeout(drag.calm)
        drag.calm = window.setTimeout(() => { drag.lead = 0 }, 120)
        if (Math.abs(drag.lead) < SWIPE_LEAD) return
        drag.lead = 0; drag.following = true
        return
      }
      drag.wheel -= event.deltaX
      row.setAttribute('data-dragging', '')
      place(drag.wheel)
      window.clearTimeout(drag.idle)
      const { index: at, last: end } = live.current
      const open = drag.wheel < 0 ? at < end : at > 0
      if (open && Math.abs(drag.wheel) > frame.clientWidth * .2) {
        const dx = drag.wheel
        drag.wheel = 0; drag.locked = true; drag.following = false; drag.since = event.timeStamp
        drag.unlock = window.setTimeout(() => { drag.locked = false }, 420)
        settle(dx, true)
        return
      }
      drag.idle = window.setTimeout(() => { const dx = drag.wheel; drag.wheel = 0; drag.following = false; settle(dx, false) }, 120)
    }
    frame.addEventListener('pointerdown', down)
    frame.addEventListener('pointermove', move)
    frame.addEventListener('pointerup', up)
    frame.addEventListener('pointercancel', up)
    frame.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.clearTimeout(drag.idle); window.clearTimeout(drag.unlock); window.clearTimeout(drag.calm)
      frame.removeEventListener('pointerdown', down)
      frame.removeEventListener('pointermove', move)
      frame.removeEventListener('pointerup', up)
      frame.removeEventListener('pointercancel', up)
      frame.removeEventListener('wheel', wheel)
    }
  }, [])

  useLayoutEffect(() => {
    const frame = viewport.current, row = track.current
    if (!frame || !row) return
    return fitFrame(frame, row.children[index] as HTMLElement | undefined)
  }, [index, panes.length])

  return <div className={`v8-deck${className ? ` ${className}` : ''}`} ref={viewport}>
    <div className="v8-deck-track" ref={track} style={{ transform: `translate3d(${-index * 100}%, 0, 0)` }}>
      {panes.map((pane, at) => <div key={at} className="v8-deck-pane" data-shown={at === index || undefined} inert={at !== index} aria-hidden={at === index ? undefined : true} {...(at === index ? paneProps?.(at) : undefined)}>{pane}</div>)}
    </div>
  </div>
}

/** Keeps the frame at the height of `pane`'s own content, or at what the column leaves when that is less. */
function fitFrame(frame: HTMLElement, pane: HTMLElement | undefined) {
  if (!pane) return undefined
  let shown = -1
  const fit = () => {
    // Unsized, it has just been drawn: it takes its height at once and moves only from then on.
    const from = frame.style.height ? frame.getBoundingClientRect().height : 0
    // Measure with nothing holding either back: the pane's own height, then what the column gives the frame.
    frame.style.transition = 'none'
    pane.style.maxHeight = ''
    const own = pane.offsetHeight
    frame.style.height = `${own}px`
    const room = Math.round(frame.getBoundingClientRect().height)
    // Held to the room only when it is short of it: a pane left free is one whose growth is still seen below.
    if (room < own) pane.style.maxHeight = `${room}px`
    if (room === shown) { frame.style.height = `${room}px`; frame.style.transition = ''; return }
    // From where it stands to the new height, with the push.
    if (from > 0) { frame.style.height = `${from}px`; void frame.offsetHeight }
    frame.style.transition = ''
    frame.style.height = `${room}px`
    shown = room
  }
  fit()
  if (typeof ResizeObserver === 'undefined') return undefined
  const observer = new ResizeObserver(fit)
  observer.observe(pane)
  if (frame.parentElement?.parentElement) observer.observe(frame.parentElement.parentElement)
  return () => { observer.disconnect() }
}
