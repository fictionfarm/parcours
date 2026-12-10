import { Component, createRef, type ReactNode } from 'react'
import { prefersReducedMotion } from './appearance'
import { capturePage, emitTabDrag, moveBetween, PAGE_EASE, PAGE_FLICK, PAGE_PUSH, PAGE_RESIST, PAGE_SWIPE, PAGE_UNDER, DRAG_CLICK_GUARD, SWIPE_LEAD, onWords, restoreScroll, scrollsSideways, type Move, type Place } from './pageMotion'

interface Props {
  /** Changes when another page is shown. */
  pageKey: string
  place: Place
  /** Where a two-finger swipe leads: `before` when the page is dragged right, `after` when dragged left. */
  before?: string
  after?: string
  /** True when before/after are neighbouring tabs, so the toolbar's thumb follows the drag. */
  tabs: boolean
  go: (to: string) => void
  children: ReactNode
}
type Snapshot = { ghost: HTMLElement | null; move: Move | undefined } | null
/** How many pages' still copies are kept for the swipe preview. */
const STILLS = 12

/** The frame the page lives in. It plays the push between pages and follows a sideways swipe.
    A class, for getSnapshotBeforeUpdate: the one moment the page being left is still in the DOM. */
export class PageStage extends Component<Props> {
  private body = createRef<HTMLDivElement>()
  private running: { ghost: HTMLElement; animations: Animation[] } | undefined
  private drag = { tracking: false, locked: false, offset: 0, shown: 0, idle: 0, unlock: 0, lead: 0, calm: 0 }
  /** Where the dragged page was when the swipe turned into a navigation. */
  private handover = 0
  /* The page being dragged towards is never mounted while the hand is still on it: a live page would
     load, plan and write (今天 starts its plan, 阶梯任务 opens a rung) for a swipe that may be called off.
     It is shown as the still copy taken when that page was last left, or as a blank page. */
  private stills = new Map<string, HTMLElement>()
  private peeking: { to: string; side: 1 | -1; node: HTMLElement } | undefined

  private main() { return this.body.current?.querySelector<HTMLElement>(':scope > .main3:not(.v8-ghost, .v8-peek)') ?? null }

  componentDidMount() {
    const body = this.body.current
    body?.addEventListener('wheel', this.wheel, { passive: false })
    body?.addEventListener('pointerdown', this.down)
    body?.addEventListener('pointermove', this.move)
    body?.addEventListener('pointerup', this.up)
    body?.addEventListener('pointercancel', this.up)
  }
  componentWillUnmount() {
    const body = this.body.current
    body?.removeEventListener('wheel', this.wheel)
    body?.removeEventListener('pointerdown', this.down)
    body?.removeEventListener('pointermove', this.move)
    body?.removeEventListener('pointerup', this.up)
    body?.removeEventListener('pointercancel', this.up)
    window.clearTimeout(this.drag.idle); window.clearTimeout(this.drag.unlock); window.clearTimeout(this.drag.calm)
    this.finish()
    this.unpeek()
  }

  getSnapshotBeforeUpdate(previous: Props): Snapshot {
    if (previous.pageKey === this.props.pageKey) return null
    const move = moveBetween(previous.place, this.props.place), main = this.main()
    if (!main) return null
    this.keepStill(previous.pageKey, main)
    if (!move || typeof main.animate !== 'function') return { ghost: null, move: undefined }
    return { ghost: capturePage(main), move }
  }
  private keepStill(key: string, main: HTMLElement) {
    const still = capturePage(main)
    still.classList.replace('v8-ghost', 'v8-peek')
    this.stills.delete(key)
    this.stills.set(key, still)
    for (const old of this.stills.keys()) { if (this.stills.size <= STILLS) break; this.stills.delete(old) }
  }

  componentDidUpdate(previous: Props, _state: unknown, snapshot: Snapshot) {
    if (previous.pageKey === this.props.pageKey) return
    const main = this.main(), body = this.body.current
    const start = this.handover
    this.handover = 0
    // The page that was being dragged towards goes the moment the real one arrives.
    this.unpeek()
    if (main) main.style.transform = ''
    if (!snapshot?.ghost || !snapshot.move || !main || !body) return
    this.finish()
    const { ghost, move } = snapshot
    body.append(ghost)
    restoreScroll(ghost)
    if (prefersReducedMotion()) {
      const animations = [ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out', fill: 'forwards' }),
        main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })]
      this.run(ghost, animations)
      return
    }
    const width = body.clientWidth
    const at = (value: number) => `translate3d(${value}px, 0, 0)`
    // A swipe has already carried the page part of the way: the push takes over from there.
    const left = Math.max(.45, 1 - Math.abs(start) / width)
    const options = { duration: PAGE_PUSH * left, easing: PAGE_EASE }
    const cover = move.kind === 'cover' && !start
    if (cover && move.sign === 1) {
      // Deeper: the new page slides in and the one underneath gives a little. Pages have no ground of
      // their own, so the one underneath is gone in 95 ms and the new one comes up in 180: no text over text.
      this.run(ghost, [
        ghost.animate([{ transform: at(0) }, { transform: at(-width * PAGE_UNDER) }], { ...options, fill: 'forwards' }),
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 95, easing: 'ease-out', fill: 'forwards' }),
        main.animate([{ transform: at(width) }, { transform: at(0) }], options),
        main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }),
      ])
    } else if (cover) {
      // Back: the same in reverse. The page on top slides away and is gone in 95 ms; the one underneath comes up in 180.
      ghost.style.zIndex = '2'
      this.run(ghost, [
        ghost.animate([{ transform: at(0) }, { transform: at(width) }], { ...options, fill: 'forwards' }),
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 95, easing: 'ease-out', fill: 'forwards' }),
        main.animate([{ transform: at(-width * PAGE_UNDER) }, { transform: at(0) }], options),
        main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' }),
      ])
    } else {
      // Neighbours: one pushes the other out whole; the one leaving dims in the first 90 ms.
      this.run(ghost, [
        ghost.animate([{ transform: at(start), opacity: 1 }, { opacity: .35, offset: .32 }, { transform: at(-move.sign * width), opacity: .35 }], { ...options, fill: 'forwards' }),
        main.animate([{ transform: at(start + move.sign * width), opacity: start ? 1 : .35 }, { opacity: start ? 1 : .35, offset: .38 }, { transform: at(0), opacity: 1 }], options),
      ])
    }
  }

  private run(ghost: HTMLElement, animations: Animation[]) {
    const running = { ghost, animations }
    this.running = running
    this.body.current?.setAttribute('data-moving', '')
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => { if (this.running === running) this.finish() })
  }
  /** Ends a push at once: the next one starts from a clean frame, so pushes never queue. */
  private finish() {
    const running = this.running
    if (!running) return
    this.running = undefined
    for (const animation of running.animations) animation.cancel()
    running.ghost.remove()
    this.body.current?.removeAttribute('data-moving')
  }

  private wheel = (event: WheelEvent) => {
    const { before, after } = this.props, drag = this.drag, body = this.body.current, main = this.main()
    if (!body || !main || event.ctrlKey || (!before && !after) || prefersReducedMotion()) return
    const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.4
    if (drag.locked) {
      // The trackpad keeps sending the swipe's momentum after the page has changed: swallow it.
      if (sideways) event.preventDefault()
      window.clearTimeout(drag.unlock)
      drag.unlock = window.setTimeout(() => { drag.locked = false }, 180)
      return
    }
    if (!drag.tracking) {
      if (!sideways || this.running || scrollsSideways(event.target, event.deltaX, body)) { drag.lead = 0; return }
      // The swipe is followed once it has gone 18 px sideways (Neon's threshold, counted over the
      // gesture and not per event: a slow swipe sends 3 to 10 px at a time and must still be followed).
      drag.lead += event.deltaX
      window.clearTimeout(drag.calm)
      drag.calm = window.setTimeout(() => { drag.lead = 0 }, 120)
      event.preventDefault()
      if (Math.abs(drag.lead) < SWIPE_LEAD) return
      drag.lead = 0
      drag.tracking = true
      drag.offset = 0
      return
    }
    event.preventDefault()
    const target = this.follow(drag.offset - event.deltaX)
    window.clearTimeout(drag.idle)
    if (target && Math.abs(drag.offset) > body.clientWidth * PAGE_SWIPE) {
      drag.locked = true
      drag.unlock = window.setTimeout(() => { drag.locked = false }, 180)
      this.leave(target)
      return
    }
    drag.idle = window.setTimeout(this.settle, 120)
  }
  /** The page follows the hand by `offset`; returns the page that lies that way, if any. */
  private follow(offset: number) {
    const { before, after, tabs } = this.props, drag = this.drag, body = this.body.current, main = this.main()
    drag.offset = offset
    const target = offset > 0 ? before : after
    if (!body || !main) return target
    const width = body.clientWidth
    // With nowhere to go the page resists, as a list does at its end.
    drag.shown = target ? Math.max(-width, Math.min(width, offset)) : offset * PAGE_RESIST
    main.style.transform = `translate3d(${drag.shown}px, 0, 0)`
    this.peek(target, drag.shown, width)
    if (tabs) emitTabDrag(target ? -drag.shown / width : 0)
    return target
  }
  /** The drag has gone far enough: the push takes over from where the page is. */
  private leave(target: string) {
    this.drag.tracking = false
    this.handover = this.drag.shown
    emitTabDrag(0)
    this.props.go(target)
  }

  /* Pressing and dragging sideways changes tab, as the swipe does (Neon's deck: the drag locks to the
     horizontal after 10 px when it is flatter than 1.25 : 1, and lets go past a fifth of the width or on a
     flick faster than 0.45 px/ms). A drag that selects text or starts in a field is left alone.
     On a page below the tabs the same drag to the right goes back, as the pill does; there a drag that
     starts on words is left to the words (reading pages are for selecting), and a drag to the left is nothing. */
  private pointer = { id: -1, x: 0, y: 0, at: 0, on: false }
  private down = (event: PointerEvent) => {
    const { before, after, tabs } = this.props
    if (event.button !== 0 || (!before && !after) || this.running || this.drag.locked || this.drag.tracking || prefersReducedMotion()) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [draggable="true"], [role="slider"], .v8-deck, audio, video')) return
    if (!tabs && onWords(event.target)) return
    Object.assign(this.pointer, { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, on: false })
  }
  private move = (event: PointerEvent) => {
    const pointer = this.pointer, body = this.body.current
    if (event.pointerId !== pointer.id || !body) return
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y
    if (!pointer.on) {
      if (Math.hypot(dx, dy) < 10) return
      // Not a sideways drag, a text selection, or something under the pointer that scrolls that way: not ours.
      if (Math.abs(dx) <= Math.abs(dy) * 1.25 || !this.props.tabs && dx < 0 || event.pointerType === 'mouse' && window.getSelection()?.toString() || scrollsSideways(event.target, -dx, body)) { pointer.id = -1; return }
      pointer.on = true
      this.drag.tracking = true
      // From here the drag moves the page; it must not also start selecting what it passes over.
      body.style.userSelect = 'none'; body.style.webkitUserSelect = 'none'
      window.getSelection()?.removeAllRanges()
      try { body.setPointerCapture(event.pointerId) } catch { /* The drag still follows while the pointer is over the page. */ }
    }
    event.preventDefault()
    this.follow(dx)
  }
  private up = (event: PointerEvent) => {
    const pointer = this.pointer, body = this.body.current
    if (event.pointerId !== pointer.id) return
    pointer.id = -1
    if (!pointer.on || !body) return
    pointer.on = false
    body.style.userSelect = ''; body.style.webkitUserSelect = ''
    const offset = this.drag.offset, target = offset > 0 ? this.props.before : this.props.after
    const fast = Math.abs(offset) / Math.max(1, event.timeStamp - pointer.at) > PAGE_FLICK && Math.abs(offset) > 24
    if (target && event.type === 'pointerup' && (Math.abs(offset) > body.clientWidth * PAGE_SWIPE || fast)) this.leave(target)
    else this.settle()
    // The click that ends a drag is not a click on what lies under it.
    const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault() }
    body.addEventListener('click', swallow, { capture: true, once: true })
    window.setTimeout(() => body.removeEventListener('click', swallow, true), DRAG_CLICK_GUARD)
  }
  /** The swipe stopped short: the page returns to rest. */
  private settle = () => {
    const main = this.main(), drag = this.drag
    drag.tracking = false
    emitTabDrag(0)
    if (!main) return
    const from = main.style.transform
    main.style.transform = ''
    const peeking = this.peeking
    if (from && typeof main.animate === 'function') {
      const options = { duration: 260, easing: PAGE_EASE }
      main.animate([{ transform: from }, { transform: 'translate3d(0, 0, 0)' }], options)
      if (peeking && typeof peeking.node.animate === 'function') {
        const back = peeking.node.animate([{ transform: peeking.node.style.transform }, { transform: `translate3d(${peeking.side * main.clientWidth}px, 0, 0)` }], { ...options, fill: 'forwards' })
        void back.finished.catch(() => undefined).then(() => { if (this.peeking === peeking) this.unpeek() })
        return
      }
    }
    this.unpeek()
  }
  private unpeek() {
    const peeking = this.peeking
    if (!peeking) return
    this.peeking = undefined
    for (const animation of peeking.node.getAnimations?.() ?? []) animation.cancel()
    peeking.node.remove()
  }
  /** The copy of `to` as last left; a tab is left with its own state in the query (阶梯任务 ?ladder=…). */
  private still(to: string) {
    const exact = this.stills.get(to)
    if (exact || to.includes('?')) return exact
    return [...this.stills].reverse().find(([key]) => key.split('?')[0] === to)?.[1]
  }
  /** The page being dragged towards rides beside this one, so no gap shows between them. */
  private peek(target: string | undefined, shown: number, width: number) {
    const body = this.body.current
    if (!target || !body) { this.unpeek(); return }
    const side = shown > 0 ? -1 : 1
    if (this.peeking?.to !== target || this.peeking.side !== side) {
      this.unpeek()
      const node = this.still(target) ?? Object.assign(document.createElement('div'), { className: 'main3 v8-peek' })
      node.setAttribute('aria-hidden', 'true'); node.inert = true
      node.dataset.peek = target
      body.append(node)
      this.peeking = { to: target, side, node }
    }
    this.peeking.node.style.transform = `translate3d(${shown + side * width}px, 0, 0)`
  }

  render() {
    return <div className="v8-body" ref={this.body}>{this.props.children}</div>
  }
}
