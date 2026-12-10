/**
 * The Mac app asks the page `window.__parcoursPrepareToQuit()` before it quits, and treats a missing
 * function as "could not confirm the save". The learning app registers the real one (QuitHook in App)
 * only once it mounts, so the first-run guide shown before it needs a stand-in. The guide keeps no
 * learning drafts: its service checks only read status, model downloads run in the local service, and
 * the seen mark is written synchronously when the guide finishes. Nothing is left to save, so it
 * reports saved.
 */
export type QuitSaveResult = { status: 'saved' } | { status: 'failed'; stage: 'draft' | 'mirror' }
type PrepareToQuit = () => Promise<QuitSaveResult>

declare global {
  interface Window {
    __parcoursPrepareToQuit?: PrepareToQuit
    __parcoursCancelQuit?: () => void
  }
}

const standIns = new WeakMap<Window, { prepare: PrepareToQuit; cancel: () => void }>()

/** Installs the stand-in unless a handler is already registered. */
export function installQuitFallback(win: Window = window) {
  if (typeof win.__parcoursPrepareToQuit === 'function') return
  const standIn = { prepare: (): Promise<QuitSaveResult> => Promise.resolve({ status: 'saved' }), cancel: () => undefined }
  standIns.set(win, standIn)
  win.__parcoursPrepareToQuit = standIn.prepare
  win.__parcoursCancelQuit = standIn.cancel
}

/** Forgets the stand-in (tests start from a page without one). */
export function forgetQuitFallback(win: Window = window) {
  standIns.delete(win)
}

/**
 * Registers a mounted app's handler over whatever is there. The returned cleanup, while this handler
 * is still the current one, puts the stand-in back (Mac app) or removes the globals (dev pages).
 * StrictMode's mount, cleanup, mount therefore ends on the newest handler.
 */
export function installQuitHandler(prepare: PrepareToQuit, cancel: () => void, win: Window = window) {
  win.__parcoursPrepareToQuit = prepare
  win.__parcoursCancelQuit = cancel
  return () => {
    if (win.__parcoursPrepareToQuit !== prepare) return
    const standIn = standIns.get(win)
    if (standIn) { win.__parcoursPrepareToQuit = standIn.prepare; win.__parcoursCancelQuit = standIn.cancel }
    else { delete win.__parcoursPrepareToQuit; delete win.__parcoursCancelQuit }
  }
}
