import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hasLearningRecords, ONBOARDING_SEEN_KEY, requestOnboarding, shouldShowOnboarding, startOnboardingFlow, type OnboardingController, type OnboardingMountProps } from './flow'
import type { OnboardingServices } from './types'

it('shows the guide only on an eligible first run, unless the query forces it either way', () => {
  expect(ONBOARDING_SEEN_KEY).toBe('parcours.v7.onboarding.seen')
  expect(shouldShowOnboarding({ search: '?platform=macos', eligible: true, seen: false })).toBe(true)
  expect(shouldShowOnboarding({ search: '?platform=macos', eligible: true, seen: true })).toBe(false)
  // Dev pages and automated tests are not the Mac app: no guide by default.
  expect(shouldShowOnboarding({ search: '', eligible: false, seen: false })).toBe(false)
  expect(shouldShowOnboarding({ search: '?onboarding=1', eligible: false, seen: true })).toBe(true)
  expect(shouldShowOnboarding({ search: '?platform=macos&onboarding=0', eligible: true, seen: false })).toBe(false)
})

const controllers: OnboardingController[] = []
beforeEach(() => {
  document.body.innerHTML = '<div id="root"><main id="main-content" tabindex="-1"></main></div>'
  window.history.replaceState(null, '', '/#/settings')
})
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose())
  delete document.documentElement.dataset.onboardingFlow
  document.body.innerHTML = ''; window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})
function harness(showAtStart: boolean | Promise<boolean>) {
  const services = { dispose: vi.fn() } as unknown as OnboardingServices
  const props: OnboardingMountProps[] = [], unmount = vi.fn(), loadApp = vi.fn(async () => {}), markSeen = vi.fn()
  const mount = vi.fn((_host: HTMLElement, next: OnboardingMountProps) => { props.push(next); return unmount })
  const createServices = vi.fn(() => services)
  const controller = startOnboardingFlow({ showAtStart, createServices, loadApp, markSeen, mount })
  controllers.push(controller)
  return { controller, props, mount, unmount, loadApp, markSeen, createServices, services }
}

it('on a first run opens before the app, loads the app only at the end and remembers it was seen', async () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
  const setup = harness(true)
  expect(setup.mount).toHaveBeenCalledOnce(); expect(setup.loadApp).not.toHaveBeenCalled()
  expect(document.documentElement.dataset.onboardingFlow).toBe('onboarding')
  expect(document.getElementById('root')).toHaveAttribute('inert')
  expect(setup.markSeen).not.toHaveBeenCalled()
  await setup.props[0].onFinish()
  expect(setup.loadApp).toHaveBeenCalledOnce(); expect(setup.unmount).toHaveBeenCalledOnce()
  expect(setup.services.dispose).toHaveBeenCalledOnce()
  expect(setup.markSeen).toHaveBeenCalledOnce()
  expect(document.documentElement.dataset.onboardingFlow).toBe('app')
  expect(document.getElementById('root')).not.toHaveAttribute('inert')
  expect(window.location.hash).toBe('#/')
})

it('goes straight to the app otherwise, and the settings request opens the guide again over it', async () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
  const setup = harness(false)
  await Promise.resolve(); await Promise.resolve()
  expect(setup.mount).not.toHaveBeenCalled(); expect(setup.loadApp).toHaveBeenCalledOnce()
  expect(document.documentElement.dataset.onboardingFlow).toBe('app')
  requestOnboarding(); requestOnboarding()
  expect(setup.mount).toHaveBeenCalledOnce()
  expect(setup.createServices).toHaveBeenCalledOnce()
  expect(document.getElementById('root')).toHaveAttribute('aria-hidden', 'true')
  await setup.props[0].onFinish()
  expect(setup.loadApp).toHaveBeenCalledOnce()
  expect(setup.markSeen).toHaveBeenCalledOnce()
  expect(document.getElementById('root')).not.toHaveAttribute('aria-hidden')
})

it('keeps one flow per window and stops listening once disposed', () => {
  const setup = harness(false)
  expect(startOnboardingFlow({ showAtStart: true, createServices: vi.fn(), loadApp: vi.fn(), markSeen: vi.fn() })).toBe(setup.controller)
  setup.controller.dispose()
  requestOnboarding()
  expect(setup.mount).not.toHaveBeenCalled()
})

it('waits for the start-up answer: existing records go straight to the app, none (or no answer) opens the guide', async () => {
  const known = harness(Promise.resolve(false))
  expect(known.mount).not.toHaveBeenCalled(); expect(known.loadApp).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(known.loadApp).toHaveBeenCalledOnce())
  expect(known.mount).not.toHaveBeenCalled()
  known.controller.dispose()
  const fresh = harness(Promise.resolve(true))
  await vi.waitFor(() => expect(fresh.mount).toHaveBeenCalledOnce())
  expect(fresh.loadApp).not.toHaveBeenCalled()
  fresh.controller.dispose()
  const unanswered = harness(Promise.reject(new Error('offline')))
  await vi.waitFor(() => expect(unanswered.mount).toHaveBeenCalledOnce())
})

it('counts learning done, not settings or flags, as existing records', () => {
  expect(hasLearningRecords(undefined)).toBe(false)
  expect(hasLearningRecords({ attempts: [], reading: [], writing: [] })).toBe(false)
  expect(hasLearningRecords({ attempts: [], mainline: [{} as never] })).toBe(true)
  expect(hasLearningRecords({ reading: [{} as never] })).toBe(true)
  expect(hasLearningRecords({ listening: [], textbook: [{} as never] })).toBe(true)
})
