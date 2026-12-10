import { startDemoGlass } from './glass'
import { startOnboardingFlow, shouldShowOnboarding, type OnboardingController, type OnboardingFlowOptions } from '../../src/v3/onboarding/flow'
import type { OnboardingServices } from '../../src/v3/onboarding/types'
import { createDemoOnboardingServices, installDemoApi } from './mockApi'
import { applySavedSkin, setCrayonSkin } from '../../src/v3/skins/crayon'
import { applySavedAppearance } from '../../src/v3/shell/appearance'

const SEEN_KEY = 'benjour.demo.onboarding.seen'
const SHOW_EVENT = 'benjour:show-onboarding'
interface DemoOnboardingOptions {
  window?: Window
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  createServices?: () => OnboardingServices
  mount?: OnboardingFlowOptions['mount']
  loadApp?: () => Promise<void>
}
const controllers = new WeakMap<Window, OnboardingController>()

/** The demo runs the app's own guide flow with stand-in services; only this module loads the app in the demo. */
export function bootstrapDemoOnboarding(options: DemoOnboardingOptions = {}): OnboardingController | undefined {
  const win = options.window ?? window, doc = win.document
  if (doc.documentElement.dataset.demo !== 'on') return undefined
  const existing = controllers.get(win)
  if (existing) return existing
  let storage = options.storage
  try { storage ??= win.localStorage } catch { /* The demo also works without storage. */ }
  let seen = false
  try { seen = storage?.getItem(SEEN_KEY) === '1' } catch { /* Treat unavailable storage as a first preview. */ }
  const flow = startOnboardingFlow({
    window: win,
    // `?onboarding=1` always shows the guide; `?onboarding=0` (the comparison page) never does.
    showAtStart: shouldShowOnboarding({ search: win.location.search, eligible: true, seen }),
    createServices: options.createServices ?? createDemoOnboardingServices,
    mount: options.mount,
    loadApp: options.loadApp ?? (async () => { (await import('../../src/v3/appRoot')).mountApp() }),
    markSeen: () => { try { storage?.setItem(SEEN_KEY, '1') } catch { /* No other data is persisted. */ } },
    onPhase: (state) => {
      doc.documentElement.dataset.demoFlow = state
      if (win.parent !== win) win.parent.postMessage({ type: 'benjour:preview-state', state }, win.location.origin)
    },
  })
  const open = () => flow.open()
  const onMessage = (event: MessageEvent<unknown>) => {
    if (event.origin !== win.location.origin || event.source !== win.parent) return
    if (event.data && typeof event.data === 'object' && 'type' in event.data && event.data.type === SHOW_EVENT) open()
  }
  const dispose = () => {
    win.removeEventListener('message', onMessage); win.removeEventListener(SHOW_EVENT, open); win.removeEventListener('pagehide', dispose)
    flow.dispose(); controllers.delete(win)
  }
  const controller = { open, dispose }
  controllers.set(win, controller)
  win.addEventListener('message', onMessage); win.addEventListener(SHOW_EVENT, open); win.addEventListener('pagehide', dispose)
  return controller
}

export function startDemoPreview() {
  installDemoApi()
  document.documentElement.dataset.demo = 'on'
  document.documentElement.dataset.demoFrame = window.parent === window ? 'standalone' : 'desktop'
  startDemoGlass()
  // `?skin=crayon` / `?skin=off` win over the remembered choice, for this preview only.
  const skin = new URLSearchParams(window.location.search).get('skin')
  if (skin) setCrayonSkin(skin === 'crayon', false); else applySavedSkin()
  applySavedAppearance()
  // `?gap=3` tries a narrower panel gap than the default 5px, for side-by-side comparison.
  const gap = Number(new URLSearchParams(window.location.search).get('gap'))
  if (gap > 0 && gap <= 12) document.documentElement.style.setProperty('--workspace-gap', `${gap}px`)
  return bootstrapDemoOnboarding()
}
