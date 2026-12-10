import { expect, type Page } from '@playwright/test'

/** Wait until every finite animation and transition on the page has finished, without finishing
 * or disabling any. Some UI v7 reveals (a disclosure fading in, a sidebar group opening) keep a
 * short opacity fade under reduced motion; an accessibility audit or screenshot taken mid-fade
 * measures a colour the page never rests at. Endless animations (spinners) are ignored. */
export async function waitForAnimationsSettled(page: Page) {
  // A reveal can start a frame after the change that causes it, so the page must stay idle for two frames.
  await expect.poll(() => page.evaluate(async () => {
    const running = () => document.getAnimations().filter((animation) => (animation.playState === 'running' || animation.pending)
      && animation.effect?.getComputedTiming().endTime !== Infinity).length
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    let busy = running()
    await frame(); busy += running()
    await frame(); busy += running()
    return busy
  }), { message: '页面上的有限动画应全部结束' }).toBe(0)
}
