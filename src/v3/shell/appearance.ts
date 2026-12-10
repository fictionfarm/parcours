import { readPreference, savePreference } from './progress'
import './appearance.css'

/* Two appearance choices kept on this Mac, put on before the first paint like the skin
   (src/main.tsx): the size of French being read, and whether motion is reduced. The defaults
   (中, 跟随系统) set nothing on <html> unless the system itself asks for reduced motion:
   data-reduced-motion="on" means reduced motion from either source, so the CSS has one fallback
   for both (appearance.css). */

export const READING_SIZE_KEY = 'parcours.v7.readingSize'
export const MOTION_KEY = 'parcours.v7.motion'
/** Fired on window when the motion choice changes while the app runs. */
export const MOTION_EVENT = 'parcours:motion-preference'

export type ReadingSize = 'small' | 'medium' | 'large'
export type MotionPreference = 'system' | 'reduce'

export function savedReadingSize(): ReadingSize {
  const value = readPreference(READING_SIZE_KEY)
  return value === 'small' || value === 'large' ? value : 'medium'
}
export function savedMotion(): MotionPreference {
  return readPreference(MOTION_KEY) === 'reduce' ? 'reduce' : 'system'
}

export function setReadingSize(size: ReadingSize, remember = true, doc: Document = document) {
  if (remember) savePreference(READING_SIZE_KEY, size)
  const root = doc.documentElement
  if (size === 'medium') delete root.dataset.readingSize
  else root.dataset.readingSize = size
}

const SYSTEM_REDUCE = '(prefers-reduced-motion: reduce)'
const systemReduces = (win: Window) => Boolean(win.matchMedia?.(SYSTEM_REDUCE)?.matches)
/** Puts the reduced-motion state (设置 or the system) on <html>; true when it changed. */
function paintMotion(preference: MotionPreference, win: Window) {
  const root = win.document.documentElement
  const before = root.dataset.reducedMotion === 'on', on = preference === 'reduce' || systemReduces(win)
  if (on) root.dataset.reducedMotion = 'on'
  else delete root.dataset.reducedMotion
  return before !== on
}

export function setMotion(preference: MotionPreference, remember = true, win: Window = window) {
  if (remember) savePreference(MOTION_KEY, preference)
  if (paintMotion(preference, win)) win.dispatchEvent(new Event(MOTION_EVENT))
}

const watched = new WeakSet<Window>()
/** At start-up, before the first paint; then follows the system's setting while the app runs. */
export function applySavedAppearance(win: Window = window) {
  setReadingSize(savedReadingSize(), false, win.document)
  setMotion(savedMotion(), false, win)
  if (watched.has(win)) return
  watched.add(win)
  // The system's own change event already reaches reducedMotionQuery() listeners: no second event here.
  win.matchMedia?.(SYSTEM_REDUCE)?.addEventListener?.('change', () => { paintMotion(savedMotion(), win) })
}

export interface ReducedMotionQuery {
  readonly matches: boolean
  addEventListener: (type: 'change', listener: () => void) => void
  removeEventListener: (type: 'change', listener: () => void) => void
}

/** Like matchMedia('(prefers-reduced-motion: reduce)'), but also true when 动效 is set to 减少
    in 设置; `change` fires for either. */
export function reducedMotionQuery(win: Window = window): ReducedMotionQuery {
  const system = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  return {
    get matches() { return win.document.documentElement.dataset.reducedMotion === 'on' || Boolean(system?.matches) },
    addEventListener: (_type, listener) => { system?.addEventListener?.('change', listener); win.addEventListener(MOTION_EVENT, listener) },
    removeEventListener: (_type, listener) => { system?.removeEventListener?.('change', listener); win.removeEventListener(MOTION_EVENT, listener) },
  }
}
export const prefersReducedMotion = (win: Window = window) => reducedMotionQuery(win).matches
