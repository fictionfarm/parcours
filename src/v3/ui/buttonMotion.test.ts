import { expect, it, vi } from 'vitest'
import { rubberBand, springStep, startButtonMotion } from './buttonMotion'

it('保留打断时的弹簧速度并收敛，越界拖动只保留五分之一位移', () => {
  let state = { position: 0, velocity: 0 }
  for (let frame = 0; frame < 8; frame++) state = springStep(state, 1, 1 / 60)
  const interrupted = springStep(state, -1, 0.001)
  expect(interrupted.position).toBeGreaterThan(state.position)
  expect(interrupted.velocity).toBeGreaterThan(0)
  for (let frame = 0; frame < 120; frame++) state = springStep(state, -1, 1 / 60)
  expect(state.position).toBeCloseTo(-1, 5)
  expect(state.velocity).toBeCloseTo(0, 5)
  expect(rubberBand(40, 0, 100)).toBe(40)
  expect(rubberBand(-30, 0, 100)).toBe(-6)
  expect(rubberBand(130, 0, 100)).toBe(106)
})

it('不依赖演示标记启动；重复启动沿用同一个控制器，停止后撤掉 data-motion', () => {
  const root = document.documentElement
  expect(root.dataset.demo).toBeUndefined()
  const stop = startButtonMotion()
  expect(root.dataset.motion).toBe('on')
  expect(startButtonMotion()).toBe(stop)
  stop()
  expect(root.dataset.motion).toBeUndefined()
  const again = startButtonMotion()
  expect(again).not.toBe(stop)
  again()
})

// 12-05: scrolling a reader used to animate every paragraph back by the scrolled distance.
it('滚动阅读区不算段落移位；段落真的移位时才补间', async () => {
  document.body.innerHTML = '<div class="scroller"><div class="reading3-paragraph"><p lang="fr">Une phrase inventée.</p></div></div>'
  const scroller = document.querySelector<HTMLElement>('.scroller')!
  const paragraph = document.querySelector<HTMLElement>('.reading3-paragraph')!
  let scrolled = 0, top = 100
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => scrolled })
  paragraph.getBoundingClientRect = () => ({ left: 0, top: top - scrolled, width: 300, height: 40, right: 300, bottom: top - scrolled + 40, x: 0, y: top - scrolled, toJSON: () => ({}) })
  const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: () => undefined }) as unknown as Animation)
  paragraph.animate = animate
  const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)))
  const stop = startButtonMotion()
  try {
    scroller.dispatchEvent(new Event('scroll'))
    await frame(); await frame()
    scrolled = 120
    scroller.dispatchEvent(new Event('scroll'))
    await frame(); await frame()
    expect(animate).not.toHaveBeenCalled()
    top = 160
    scroller.dispatchEvent(new Event('scroll'))
    await frame(); await frame()
    expect(animate).toHaveBeenCalledTimes(1)
    expect((animate.mock.calls[0] as unknown as [Keyframe[]])[0][0].transform).toBe('translate(0px,-60px) scale(1,1)')
  } finally {
    stop()
    document.body.innerHTML = ''
  }
})
