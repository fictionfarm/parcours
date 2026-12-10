import { depthOf, groupOf, navigation, navigationFor } from './navigation'

/* How one page gives way to the next (Neon, 2026-12-06): always sideways, never up or down.
   A deeper page slides in over the one it came from, which is pushed a little to the left; going
   back undoes that. Tabs and sidebar entries sit side by side in their listed order and push each
   other out whole. Pages never scale. */

export interface Place { group: number; tab: number; depth: number }
export function placeOf(pathname: string, search = ''): Place {
  const page = navigationFor(pathname, search), item = groupOf(page)
  return {
    group: item ? navigation.indexOf(item) : navigation.length,
    tab: item?.tabs?.findIndex((tab) => tab.to === page) ?? -1,
    depth: depthOf(pathname, search),
  }
}
/** `sign` 1: the new page enters from the right. `kind`: `cover` between levels, `deck` between neighbours. */
export interface Move { kind: 'cover' | 'deck'; sign: 1 | -1 }
/** Undefined: nothing moves. */
export function moveBetween(from: Place, to: Place): Move | undefined {
  if (from.group !== to.group) return { kind: 'deck', sign: to.group > from.group ? 1 : -1 }
  if (from.depth !== to.depth) return { kind: 'cover', sign: to.depth > from.depth ? 1 : -1 }
  if (from.depth === 0 && from.tab !== to.tab) return { kind: 'deck', sign: to.tab > from.tab ? 1 : -1 }
  return undefined
}

/* A two-finger swipe drags the page; the toolbar's tab thumb follows through this channel.
   Progress runs from -1 (the tab before) to 1 (the tab after); 0 when the page is at rest. */
type DragListener = (progress: number) => void
const listeners = new Set<DragListener>()
export function onTabDrag(listener: DragListener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function emitTabDrag(progress: number) { for (const listener of listeners) listener(progress) }

/* Neon's push: 280 ms on a curve that covers most of the distance in the first third. */
export const PAGE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
export const PAGE_PUSH = 280
/** How far the page underneath is pushed while a deeper one covers it, as a share of the width. */
export const PAGE_UNDER = 0.24
/** A drag or swipe changes page past this share of the width, or on a flick faster than PAGE_FLICK px/ms. */
export const PAGE_SWIPE = 0.2
export const PAGE_FLICK = 0.45
/** At the first or last page the drag only gives this much. */
export const PAGE_RESIST = 0.28
/** Sideways travel a two-finger swipe adds up before the page follows it: the stray sideways pixels of a vertical scroll never reach it. */
export const SWIPE_LEAD = 18
/** How long the click that ends a drag is kept from what lies under it. */
export const DRAG_CLICK_GUARD = 60
/** True when the pointer went down on words: a drag from there selects them. */
export function onWords(target: EventTarget | null) {
  return target instanceof Element && [...target.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent?.trim()))
}

/** A still copy of the page being left, so both pages can be on screen while one pushes the other. */
export function capturePage(main: HTMLElement): HTMLElement {
  const ghost = main.ownerDocument.createElement('div')
  ghost.className = 'main3 v8-ghost'
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  for (const child of main.children) ghost.append(child.cloneNode(true))
  const live = main.querySelectorAll<HTMLElement>('*'), copy = ghost.querySelectorAll<HTMLElement>('*')
  const scrolls: [HTMLElement, number, number][] = [[ghost, main.scrollTop, main.scrollLeft]]
  live.forEach((element, index) => {
    const twin = copy[index]
    if (!twin) return
    if (element.scrollTop || element.scrollLeft) scrolls.push([twin, element.scrollTop, element.scrollLeft])
    if (element instanceof HTMLCanvasElement && twin instanceof HTMLCanvasElement) {
      try { twin.getContext('2d')?.drawImage(element, 0, 0) } catch { /* A blank page for the length of the push. */ }
    }
  })
  // A copy must not load, play or take focus.
  ghost.querySelectorAll('iframe, audio, video').forEach((element) => element.removeAttribute('src'))
  ghost.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'))
  ghost.dataset.scrolls = String(scrolls.length)
  restore.set(ghost, scrolls)
  return ghost
}
const restore = new WeakMap<HTMLElement, [HTMLElement, number, number][]>()
/** Scroll offsets only take once the copy is laid out. */
export function restoreScroll(ghost: HTMLElement) {
  for (const [element, top, left] of restore.get(ghost) ?? []) { element.scrollTop = top; element.scrollLeft = left }
}

/** True when something under the pointer can itself scroll sideways that way; the page then stays put. */
export function scrollsSideways(target: EventTarget | null, deltaX: number, stop: Element): boolean {
  for (let element = target instanceof Element ? target : null; element && element !== stop; element = element.parentElement) {
    if (element.scrollWidth <= element.clientWidth + 1) continue
    const overflow = getComputedStyle(element).overflowX
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    if (deltaX < 0 ? element.scrollLeft > 0 : element.scrollLeft + element.clientWidth < element.scrollWidth - 1) return true
  }
  return false
}
