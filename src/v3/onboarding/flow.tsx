import { createRoot } from 'react-dom/client'
import { motionTokens, startButtonMotion } from '../ui/buttonMotion'
import { reducedMotionQuery } from '../shell/appearance'
import { Onboarding } from './Onboarding'
import type { OnboardingServices } from './types'
import type { LearnRecords } from '../learn/types'

export const ONBOARDING_SEEN_KEY = 'parcours.v7.onboarding.seen'
/** Dispatched on window (by 设置 → 再看一遍引导) to open the guide again. */
export const SHOW_ONBOARDING_EVENT = 'parcours:show-onboarding'
export type OnboardingPhase = 'onboarding' | 'transition' | 'app'
export interface OnboardingMountProps { services: OnboardingServices; onFinish: () => Promise<void> }
export interface OnboardingFlowOptions {
  window?: Window
  /** Decided once at start-up: whether the guide comes before the app. A promise (the Mac app asking the
      service whether there are learning records) holds both until it settles; a rejection shows the guide. */
  showAtStart: boolean | Promise<boolean>
  createServices: () => OnboardingServices
  loadApp: () => Promise<void>
  /** Called once the guide has finished and the app is showing. */
  markSeen: () => void
  mount?: (host: HTMLElement, props: OnboardingMountProps) => () => void
  onPhase?: (phase: OnboardingPhase) => void
}
export interface OnboardingController { open: () => void; dispose: () => void }

/** `?onboarding=1` always shows the guide and `?onboarding=0` never does; otherwise only an eligible first run. */
export function shouldShowOnboarding({ search, eligible, seen }: { search: string; eligible: boolean; seen: boolean }) {
  const flag = new URLSearchParams(search).get('onboarding')
  if (flag === '1') return true
  if (flag === '0') return false
  return eligible && !seen
}

/** Learning already done in this archive: a guide for a first run is not for it. The browser's own
    「seen」 flag is lost when the app's port or WebView storage changes; the records are not. */
export function hasLearningRecords(records: Partial<Pick<LearnRecords, 'attempts' | 'fluency' | 'reading' | 'listening' | 'writing' | 'speaking' | 'materialAttempts' | 'textbook' | 'mainline' | 'tasks'>> | undefined) {
  return Boolean(records && (['attempts', 'fluency', 'reading', 'listening', 'writing', 'speaking', 'materialAttempts', 'textbook', 'mainline', 'tasks'] as const)
    .some((key) => (records[key]?.length ?? 0) > 0))
}

export function requestOnboarding(win: Window = window) {
  win.dispatchEvent(new Event(SHOW_ONBOARDING_EVENT))
}

function mountOnboarding(host: HTMLElement, props: OnboardingMountProps) {
  // The guide can open before the app (which also starts motion) has loaded. Starting is idempotent.
  startButtonMotion()
  const root = createRoot(host)
  root.render(<Onboarding {...props} />)
  return () => root.unmount()
}

const controllers = new WeakMap<Window, OnboardingController>()

/** One guide per window. The app loads only after the last button, so a first run never shows it underneath. */
export function startOnboardingFlow(options: OnboardingFlowOptions): OnboardingController {
  const win = options.window ?? window, doc = win.document
  const existing = controllers.get(win)
  if (existing) return existing
  const mount = options.mount ?? mountOnboarding
  let appPromise: Promise<void> | undefined
  const ensureApp = () => appPromise ??= options.loadApp().catch((error: unknown) => { appPromise = undefined; throw error })
  let disposed = false
  let active: { host: HTMLElement; services: OnboardingServices; unmount: () => void; restore: () => void; animations: Animation[]; finishing: boolean } | undefined
  const phase = (state: OnboardingPhase) => {
    doc.documentElement.dataset.onboardingFlow = state
    options.onPhase?.(state)
  }
  const release = () => {
    const current = active
    if (!current) return
    active = undefined
    current.animations.forEach((animation) => animation.cancel())
    current.services.dispose(); current.unmount(); current.host.remove(); current.restore()
  }
  const finish = async () => {
    const current = active
    if (!current || current.finishing || disposed) return
    current.finishing = true
    try {
      // Loading starts only after the last button; failure keeps the guide and permits retry.
      win.location.hash = '/'
      await ensureApp()
      if (disposed || active !== current) return
      const app = doc.getElementById('root'), panel = current.host.querySelector<HTMLElement>('.onboarding-dialog')
      const reduce = reducedMotionQuery(win).matches
      const bounds = panel?.getBoundingClientRect()
      if (!reduce && panel?.animate && app?.animate && bounds && bounds.width > 0 && bounds.height > 0) {
        phase('transition')
        const motion = panel.animate([
          { transform: 'translate(0,0) scale(1,1)', transformOrigin: '0 0', opacity: 1 },
          { transform: `translate(${-bounds.left}px,${-bounds.top}px) scale(${win.innerWidth / bounds.width},${win.innerHeight / bounds.height})`, transformOrigin: '0 0', opacity: 0 },
        ], { duration: motionTokens.lg * 1.5, easing: motionTokens.inOut, fill: 'forwards' })
        const reveal = app.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motionTokens.md, delay: motionTokens.md, easing: motionTokens.out, fill: 'forwards' })
        current.animations.push(motion, reveal)
        await Promise.all(current.animations.map((animation) => animation.finished.catch(() => undefined)))
      }
      if (disposed || active !== current) return
      release(); phase('app')
      options.markSeen()
      doc.getElementById('main-content')?.focus({ preventScroll: true })
    } catch (error) {
      if (active === current) { current.finishing = false; phase('onboarding') }
      throw error
    }
  }
  const open = () => {
    if (disposed || active) return
    phase('onboarding')
    const app = doc.getElementById('root')
    const hidden = app?.getAttribute('aria-hidden') ?? null, inertAttribute = app?.getAttribute('inert') ?? null, inert = Boolean(app?.inert)
    const host = doc.createElement('div'); host.id = 'onboarding-root'
    if (app) { app.inert = true; app.setAttribute('inert', ''); app.setAttribute('aria-hidden', 'true') }
    doc.body.append(host)
    const current = { host, services: options.createServices(), unmount: () => {}, animations: [] as Animation[], finishing: false,
      restore: () => {
        if (!app) return
        app.inert = inert
        if (inertAttribute === null) app.removeAttribute('inert'); else app.setAttribute('inert', inertAttribute)
        if (hidden === null) app.removeAttribute('aria-hidden'); else app.setAttribute('aria-hidden', hidden)
      },
    }
    active = current
    try { current.unmount = mount(host, { services: current.services, onFinish: finish }) }
    catch (error) { release(); throw error }
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    win.removeEventListener(SHOW_ONBOARDING_EVENT, open); win.removeEventListener('pagehide', dispose)
    release(); controllers.delete(win)
  }
  const controller = { open, dispose }
  controllers.set(win, controller)
  win.addEventListener(SHOW_ONBOARDING_EVENT, open); win.addEventListener('pagehide', dispose)
  const begin = (show: boolean) => {
    if (disposed) return
    if (show) open()
    else void ensureApp().then(() => { if (!disposed && !active) phase('app') }).catch(() => { if (!disposed) open() })
  }
  if (typeof options.showAtStart === 'boolean') begin(options.showAtStart)
  else void options.showAtStart.then(begin, () => begin(true))
  return controller
}
