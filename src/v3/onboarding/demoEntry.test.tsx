import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MinimalPluginContextWithoutEnvironment, ViteDevServer } from 'vite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bootstrapDemoOnboarding } from '../../../scripts/demo/onboarding'
import { createDemoOnboardingServices } from '../../../scripts/demo/mockApi'
import { demo } from '../../../scripts/demo/vite-demo.config'
vi.mock('../../../scripts/ui-v5/vite-fixture.config', () => ({ default: { plugins: [] } }))
const SEEN = 'benjour.demo.onboarding.seen'
type Controller = NonNullable<ReturnType<typeof bootstrapDemoOnboarding>>
type Options = NonNullable<Parameters<typeof bootstrapDemoOnboarding>[0]>
type Props = Parameters<NonNullable<Options['mount']>>[1]
const controllers: Controller[] = []
const pluginContext: MinimalPluginContextWithoutEnvironment = {
  meta: { rollupVersion: 'test', rolldownVersion: 'test', viteVersion: 'test', watchMode: false },
  info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => { throw new Error('意外插件错误') },
}
beforeEach(() => {
  vi.useFakeTimers()
  delete document.documentElement.dataset.demo
  delete document.documentElement.dataset.demoFlow
  window.history.replaceState(null, '', '/#/settings')
  document.body.innerHTML = '<div id="root" aria-hidden="false"><main id="main-content" tabindex="-1"></main></div>'
})
afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose())
  delete document.documentElement.dataset.demo; delete document.documentElement.dataset.demoFlow
  document.body.innerHTML = ''; window.history.replaceState(null, '', '/')
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals()
})
function harness(seen = false) {
  const storage = { getItem: vi.fn(() => seen ? '1' : null), setItem: vi.fn() }
  const props: Props[] = [], unmount = vi.fn(), loadApp = vi.fn(async () => {})
  const mount = vi.fn((host: HTMLElement, next: Props) => { props.push(next); host.innerHTML = '<div class="onboarding-dialog"><button>开始学习</button></div>'; return unmount })
  const createServices = vi.fn(createDemoOnboardingServices)
  const start = () => {
    const controller = bootstrapDemoOnboarding({ storage, mount, createServices, loadApp })
    if (controller) controllers.push(controller)
    return controller
  }
  return { storage, props, mount, unmount, createServices, loadApp, start }
}
it('does nothing without the demo gate, even with a force query', () => {
  window.history.replaceState(null, '', '/?onboarding=1')
  const setup = harness()
  expect(setup.start()).toBeUndefined()
  expect(setup.loadApp).not.toHaveBeenCalled(); expect(setup.mount).not.toHaveBeenCalled(); expect(setup.storage.getItem).not.toHaveBeenCalled()
})
it('leaves the main app unmounted until completion, then cleans services and writes only seen', async () => {
  document.documentElement.dataset.demo = 'on'
  const setup = harness(), first = setup.start()
  expect(setup.start()).toBe(first)
  expect(setup.mount).toHaveBeenCalledOnce(); expect(setup.loadApp).not.toHaveBeenCalled()
  expect(document.documentElement.dataset.demoFlow).toBe('onboarding')
  expect(document.getElementById('root')).toHaveAttribute('inert')
  setup.props[0].services.check('generation')
  const state = setup.props[0].services.getSnapshot()
  await setup.props[0].onFinish()
  expect(setup.loadApp).toHaveBeenCalledOnce()
  expect(setup.unmount).toHaveBeenCalledOnce()
  expect(document.querySelector('#onboarding-root')).toBeNull()
  expect(document.documentElement.dataset.demoFlow).toBe('app')
  expect(document.getElementById('root')).not.toHaveAttribute('inert')
  expect(document.getElementById('root')).toHaveAttribute('aria-hidden', 'false')
  expect(document.getElementById('main-content')).toHaveFocus()
  expect(window.location.hash).toBe('#/')
  expect(setup.storage.setItem).toHaveBeenCalledExactlyOnceWith(SEEN, '1')
  vi.advanceTimersByTime(2000); expect(setup.props[0].services.getSnapshot()).toBe(state)
})
it('loads the app on a seen visit, but a forced tour defers loading again', async () => {
  document.documentElement.dataset.demo = 'on'
  const setup = harness(true), controller = setup.start()!
  await Promise.resolve(); await Promise.resolve()
  expect(setup.mount).not.toHaveBeenCalled(); expect(setup.loadApp).toHaveBeenCalledOnce()
  controller.dispose()
  window.history.replaceState(null, '', '/?onboarding=1')
  const forced = harness(true); forced.start()
  expect(forced.mount).toHaveBeenCalledOnce(); expect(forced.loadApp).not.toHaveBeenCalled()
})
it('accepts only same-origin parent reopening and never creates duplicate guides', async () => {
  document.documentElement.dataset.demo = 'on'
  const setup = harness(true); setup.start()
  await Promise.resolve(); await Promise.resolve()
  const message = (origin: string, source: MessageEventSource | null) => window.dispatchEvent(new MessageEvent('message', { origin, source, data: { type: 'benjour:show-onboarding' } }))
  message('https://unrelated.example', window.parent); message(window.location.origin, null)
  expect(setup.mount).not.toHaveBeenCalled()
  message(window.location.origin, window.parent); message(window.location.origin, window.parent)
  expect(setup.mount).toHaveBeenCalledOnce()
  expect(document.documentElement.dataset.demoFlow).toBe('onboarding')
  await setup.props[0].onFinish()
  expect(setup.loadApp).toHaveBeenCalledOnce()
})
it('retains the panel and allows retry if app loading fails, without marking seen', async () => {
  document.documentElement.dataset.demo = 'on'
  const setup = harness(); setup.loadApp.mockRejectedValueOnce(new Error('fixture load failure')); setup.start()
  await expect(setup.props[0].onFinish()).rejects.toThrow('fixture load failure')
  expect(setup.storage.setItem).not.toHaveBeenCalled(); expect(setup.unmount).not.toHaveBeenCalled()
  expect(document.documentElement.dataset.demoFlow).toBe('onboarding')
  await setup.props[0].onFinish()
  expect(setup.loadApp).toHaveBeenCalledTimes(2); expect(setup.storage.setItem).toHaveBeenCalledOnce()
})
it('waits for the 600 ms morph and fade before removing the guide; reduced motion skips them', async () => {
  document.documentElement.dataset.demo = 'on'
  let done: () => void = () => {}
  const finished = new Promise<void>((resolve) => { done = resolve })
  const cancel = vi.fn(), animate = vi.fn<HTMLElement["animate"]>(() => ({ finished, cancel }) as unknown as Animation)
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 40, y: 30, left: 40, top: 30, right: 1000, bottom: 650, width: 960, height: 620, toJSON: () => ({}) })
  try {
    const setup = harness(); setup.start()
    const completing = setup.props[0].onFinish()
    await Promise.resolve(); await Promise.resolve()
    expect(animate).toHaveBeenCalledTimes(2)
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 600, easing: 'cubic-bezier(.42,0,.58,1)' })
    expect(setup.unmount).not.toHaveBeenCalled()
    done(); await completing
    expect(setup.unmount).toHaveBeenCalledOnce()
    setup.start()?.dispose()
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
    const reduced = harness(); reduced.start(); await reduced.props[0].onFinish()
    expect(animate).toHaveBeenCalledTimes(2)
    expect(reduced.unmount).toHaveBeenCalledOnce()
  } finally { Reflect.deleteProperty(HTMLElement.prototype, 'animate') }
})
it('dispose releases the hidden app and timers without loading it or persisting completion', () => {
  document.documentElement.dataset.demo = 'on'
  const setup = harness(), controller = setup.start()!
  setup.props[0].services.check('deepseek'); controller.dispose()
  window.dispatchEvent(new Event('benjour:show-onboarding'))
  expect(setup.loadApp).not.toHaveBeenCalled(); expect(setup.storage.setItem).not.toHaveBeenCalled()
  expect(setup.mount).toHaveBeenCalledOnce(); expect(document.getElementById('root')).not.toHaveAttribute('inert')
})
it('replaces only the demo main entry; the formal source never imports the demo', async () => {
  const hook = demo.transformIndexHtml
  const transform = typeof hook === 'function' ? hook : hook && 'handler' in hook ? hook.handler : undefined
  if (typeof transform !== 'function') throw new Error('缺少演示转换')
  const formal = readFileSync(resolve('index.html'), 'utf8')
  const html = await transform.call(pluginContext, formal, { path: '/', filename: 'index.html' })
  expect(html).toContain('src="/scripts/demo/entry.tsx"'); expect(html).not.toContain('src="/src/main.tsx"')
  const stamped = await transform.call(pluginContext, formal.replace('src="/src/main.tsx"', 'src="/src/main.tsx?t=1794069376563"'), { path: '/', filename: 'index.html' })
  expect(stamped).toContain('src="/scripts/demo/entry.tsx"')
  expect(formal).toContain('src="/src/main.tsx"')
  expect(await transform.call(pluginContext, '', { path: '/scripts/demo/desktop.html?onboarding=1', filename: 'desktop.html' })).toBeUndefined()
  for (const path of ['src/main.tsx', 'src/v3/App.tsx', 'src/v3/appRoot.tsx', 'src/v3/onboarding/flow.tsx', 'src/v3/onboarding/realServices.ts', 'vite.config.ts']) expect(readFileSync(resolve(path), 'utf8')).not.toMatch(/scripts\/demo|mockApi/iu)
})
it('preserves the force query on the desktop redirect', async () => {
  type Middleware = (request: { url?: string }, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: () => void }, next: () => void) => void
  const middleware: Middleware[] = []
  const server = { middlewares: { use: (handler: string | Middleware) => { if (typeof handler === 'function') middleware.push(handler) } } } as unknown as ViteDevServer
  if (typeof demo.configureServer !== 'function') throw new Error('缺少演示重定向')
  await demo.configureServer.call(pluginContext, server)
  const response = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() }, next = vi.fn()
  middleware[0]({ url: '/desktop?onboarding=1' }, response, next)
  expect(response.setHeader).toHaveBeenCalledWith('Location', '/scripts/demo/desktop.html?onboarding=1')
  expect(next).not.toHaveBeenCalled()
})
