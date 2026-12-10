import { openPlayerControls } from './support/player'
import { expectWindowFrame, waitForSidebarSettled } from './support/shell'
import { mockMainline } from './support/mainline'
import { hasContentFixture } from './support/contentFixture'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'

const screenshots = resolve('tmp/ui-v6/screenshots')
// Synthetic bridge geometry tests CSS clearance; AppKit geometry has its own native tests.
const nativeTraffic = { y: 27, right: 90, bottom: 34 }
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`键盘未到达 ${await target.textContent()}`)
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function expand(page: Page) {
  const button = page.getByRole('button', { name: '展开左栏' })
  if (await button.isVisible()) await activate(page, button)
  await waitForSidebarSettled(page, false)
}
// Redesign 1206: one flat row of six entries (src/v3/shell/navigation.ts), no groups.
const entries = ['今天', '书架', '盲听', '练习', '我的', 'AI']
async function fixedSidebar(page: Page) {
  await expectWindowFrame(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  for (const name of entries) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible()
  await expect(nav.getByRole('link')).toHaveCount(entries.length)
  await expect(page.getByRole('complementary', { name: '学习侧栏' }).getByRole('region')).toHaveCount(0)
  for (const element of [page.getByRole('complementary', { name: '学习侧栏' }), page.getByRole('navigation', { name: '主导航' }), page.getByRole('main')]) {
    expect(await element.evaluate((el) => ({ height: el.scrollHeight <= el.clientHeight, width: el.scrollWidth <= el.clientWidth }))).toEqual({ height: true, width: true })
  }
}
/** A length token from src/v3/ui/v8.css, in px. */
const cssPx = (page: Page, name: string) => page.evaluate((token) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(token)), name)
/** The workspace's paper colour (v8.css --paper), as the computed rgb() string. */
const paper = (page: Page) => page.evaluate(() => {
  const probe = document.createElement('div')
  probe.style.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue('--paper')
  document.body.append(probe)
  const colour = getComputedStyle(probe).backgroundColor
  probe.remove()
  return colour
})
async function clearTrafficArea(page: Page) {
  await waitForSidebarSettled(page)
  const bridge = await page.evaluate(() => {
    const root = document.documentElement, style = getComputedStyle(root)
    return { visible: root.dataset.nativeTraffic === 'visible', right: parseFloat(style.getPropertyValue('--traffic-right')) || 0, bottom: parseFloat(style.getPropertyValue('--traffic-bottom')) || 0 }
  })
  if (!bridge.visible) return
  const toggle = (await page.getByRole('button', { name: /^(展开|收起)左栏$/ }).boundingBox())!
  expect(toggle.x).toBeGreaterThanOrEqual(bridge.right + 8)
  for (const link of await page.getByRole('navigation', { name: '主导航' }).getByRole('link').all()) {
    expect((await link.boundingBox())!.y).toBeGreaterThanOrEqual(bridge.bottom)
  }
}

/** Observe the actual transition frame by frame, before any screenshot is taken. */
async function animateSidebar(page: Page, collapsed: boolean) {
  // The suite runs with reduced motion; this check is about the transition itself.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await waitForSidebarSettled(page, !collapsed)
  const recording = await page.evaluateHandle((closing) => {
    const app = document.querySelector<HTMLElement>('.app3')!, side = app.querySelector<HTMLElement>('.sidebar')!
    const workspace = app.querySelector<HTMLElement>('.workspace')!, topbar = app.querySelector<HTMLElement>('.topbar')!, toggle = app.querySelector<HTMLButtonElement>('.sidebar-toggle')!
    const links = ['今天', '书架', '盲听', '练习', '我的', 'AI'].map((name) => side.querySelector<HTMLAnchorElement>(`a[aria-label="${name}"]`)!)
    const icons = links.map((link) => link.querySelector('svg')!), labels = links.map((link) => link.querySelector('.nav-label')!)
    // Redesign 1206 (src/v3/ui/v8.css): the widths are tokens.
    const token = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
    const open = token('--sidebar-w'), shut = token('--sidebar-collapsed-w')
    const animations = () => [...app.getAnimations(), ...side.getAnimations({ subtree: true }), ...topbar.getAnimations()]
    const read = () => {
      const box = side.getBoundingClientRect(), content = workspace.getBoundingClientRect(), button = toggle.getBoundingClientRect()
      const style = getComputedStyle(toggle), motion = getComputedStyle(side), panelStyle = getComputedStyle(workspace)
      const hit = document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)
      return { sideWidth: box.width, contentX: content.x, contentWidth: content.width, viewportWidth: innerWidth,
        appHeight: app.getBoundingClientRect().height, viewportHeight: innerHeight,
        iconXs: icons.map((icon) => icon.getBoundingClientRect().x),
        buttonX: button.x, buttonY: button.y,
        panelMargins: [panelStyle.marginTop, panelStyle.marginRight, panelStyle.marginBottom, panelStyle.marginLeft],
        panelRadii: [panelStyle.borderTopLeftRadius, panelStyle.borderTopRightRadius, panelStyle.borderBottomRightRadius, panelStyle.borderBottomLeftRadius],
        labelsRetained: labels.every((label, index) => label.isConnected && links[index].querySelector('.nav-label') === label),
        buttonRetained: toggle.isConnected && document.querySelector('.sidebar-toggle') === toggle,
        buttonVisible: button.width === 28 && button.height === 28 && style.visibility === 'visible' && style.display !== 'none'
          && Number(style.opacity) === 1 && Boolean(hit && toggle.contains(hit)),
        open, shut,
        motion: { duration: motion.transitionDuration, easing: motion.transitionTimingFunction } }
    }
    const frames = [read()]
    let finish!: (value: typeof frames) => void
    const finished = new Promise<typeof frames>((resolve) => { finish = resolve })
    let stable = 0, remaining = 120
    const sample = () => {
      const frame = read(); frames.push(frame)
      const idle = animations().every((animation) => animation.playState !== 'running' && !animation.pending)
      stable = Math.abs(frame.sideWidth - (closing ? shut : open)) <= .25 && idle ? stable + 1 : 0
      if (stable >= 2 || --remaining === 0) finish(frames)
      else requestAnimationFrame(sample)
    }
    toggle.addEventListener('click', () => requestAnimationFrame(sample), { once: true })
    return { finished }
  }, collapsed)
  await page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏', exact: true }).click()
  const frames = await recording.evaluate(async ({ finished }) => await finished)
  await recording.dispose()
  await waitForSidebarSettled(page, collapsed)
  const { open, shut } = frames[0]
  expect(frames.some((frame) => frame.sideWidth > shut + .5 && frame.sideWidth < open - .5), '必须经过真实中间帧，不能瞬时切换或跳过动画').toBe(true)
  // The sidebar's width keeps its own transition (shell.css), timed by the motion tokens
  // (--shell-duration and --shell-ease in src/v3/ui/buttonMotion.css): 240ms on the shell curve,
  // the same as the toggle that travels with it (v8.css .sidebar-toggle).
  expect(frames[0].motion).toEqual({ duration: '0.24s', easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  // Redesign 1206: the toggle rides at the open sidebar's top right and, collapsed, on the toolbar's
  // left end (v8.css .sidebar-toggle), so it moves with the sidebar; it must not vanish or remount.
  const last = frames.at(-1)!
  for (const frame of frames) {
    expect(frame.appHeight).toBe(frame.viewportHeight)
    expect(Math.abs(frame.contentX - frame.sideWidth), '主区左边界应随侧栏同帧移动').toBeLessThanOrEqual(.5)
    expect(Math.abs(frame.sideWidth + frame.contentWidth + 6 - frame.viewportWidth)).toBeLessThanOrEqual(.5)
    expect(frame.labelsRetained).toBe(true)
    expect(frame.buttonRetained && frame.buttonVisible, '侧栏开关在过渡期间不能消失或重挂载').toBe(true)
    // It travels between its two places without overshooting either.
    for (const [axis, value] of [['x', frame.buttonX], ['y', frame.buttonY]] as const) {
      const from = axis === 'x' ? frames[0].buttonX : frames[0].buttonY, to = axis === 'x' ? last.buttonX : last.buttonY
      expect(value, `侧栏开关 ${axis} 不应越过起止位置`).toBeGreaterThanOrEqual(Math.min(from, to) - .5)
      expect(value, `侧栏开关 ${axis} 不应越过起止位置`).toBeLessThanOrEqual(Math.max(from, to) + .5)
    }
    expect(frame.panelMargins).toEqual(['6px', '6px', '6px', '0px'])
    expect(frame.panelRadii).toEqual(['16px', '16px', '16px', '16px'])
    for (const [index, x] of frame.iconXs.entries()) expect(Math.abs(x - frames[0].iconXs[index]), '父级图标的横坐标不应跳动').toBeLessThanOrEqual(.5)
  }
}
async function mockRecords(page: Page) {
  const records = { directory: '/tmp/parcours-v4-shell-test', settings: { dailyMinutes: 35 }, attempts: [] as object[], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  await page.route('**/api/learn/attempts', async (route) => {
    const saved = { ...route.request().postDataJSON() as object, at: new Date().toISOString() }
    records.attempts.push(saved); await route.fulfill({ status: 201, json: saved })
  })
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: '测试使用精读' } }))
  await mockMainline(page, records)
}
test.beforeAll(() => { mkdirSync(screenshots, { recursive: true }) })
test.beforeEach(async ({ page }) => { await mockRecords(page) })

for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 900 }]) {
  test(`11a 侧栏展开、收起截图 ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/#/')
    await expect(page.getByRole('heading', { level: 1, name: /^今天/ })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('region', { name: '音频播放' })).toHaveCount(0)
    expect(await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天' }).evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
    await fixedSidebar(page); await clearTrafficArea(page)
    const side = page.getByRole('complementary', { name: '学习侧栏' })
    expect(await side.boundingBox()).toMatchObject({ x: 0, y: 0, width: await cssPx(page, '--sidebar-w'), height: viewport.height })
    await expect(side).toHaveCSS('border-radius', '0px')
    await expect(side).toHaveCSS('box-shadow', 'none')
    await expect(page.getByRole('main')).toHaveCSS('background-color', await paper(page))
    await page.screenshot({ path: resolve(screenshots, `${viewport.width}x${viewport.height}-expanded.png`) })
    const expandedAxe = await new AxeBuilder({ page }).analyze()
    expect.soft(expandedAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
    await animateSidebar(page, true)
    await expect(page.getByRole('button', { name: '展开左栏' })).toBeFocused()
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
    await expect(page.locator('.app3')).toHaveClass(/is-collapsed/)
    expect((await page.getByRole('complementary', { name: '学习侧栏' }).boundingBox())!.width).toBe(await cssPx(page, '--sidebar-collapsed-w'))
    await clearTrafficArea(page); await fixedSidebar(page)
    await page.screenshot({ path: resolve(screenshots, `${viewport.width}x${viewport.height}-collapsed.png`) })
    const collapsedAxe = await new AxeBuilder({ page }).analyze()
    expect.soft(collapsedAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
    await page.reload(); await expect(page.locator('.app3')).toHaveClass(/is-collapsed/)
    await waitForSidebarSettled(page, true)
    await animateSidebar(page, false)
    expect(await page.locator('.main3').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const result = await new AxeBuilder({ page }).analyze()
    expect.soft(result.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
  })
}
test('v6 一层六个入口、页签归属与收起后的归属高亮', async ({ page }) => {
  // Redesign 1206: no groups to fold; an entry's parts are the toolbar's 本区页签 (docs/redesign-1206-e2e-map.md).
  await page.goto('/#/')
  const nav = page.getByRole('navigation', { name: '主导航' })
  await expect(nav.getByRole('link')).toHaveCount(entries.length)
  await expect(nav.getByRole('button')).toHaveCount(0)
  await activate(page, nav.getByRole('link', { name: '书架', exact: true }))
  await expect(page).toHaveURL(/#\/library\/textbooks$/)
  await expect(nav.getByRole('link', { name: '书架', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '课本', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.goto('/#/words')
  await expect(nav.getByRole('link', { name: '我的', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '词汇', exact: true })).toHaveAttribute('aria-current', 'page')
  await activate(page, page.getByRole('button', { name: '收起左栏', exact: true }))
  await waitForSidebarSettled(page, true)
  await expect(nav.getByRole('link')).toHaveCount(entries.length)
  await expect(nav.getByRole('link', { name: '我的', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('button')).toHaveCount(0)
  // 设置 opens the settings sheet over the page (a button now, not a link to #/settings).
  await activate(page, page.getByRole('complementary', { name: '学习侧栏' }).getByRole('button', { name: '设置', exact: true }))
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
  await expect(page).toHaveURL(/#\/words$/)
})
test('v6 减少动态效果时侧栏直接到终态，窗口边距保持一致', async ({ page }) => {
  // This case tests the OS accessibility preference; the viewport matrix above uses real motion.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/')
  await expectWindowFrame(page, false)
  await activate(page, page.getByRole('button', { name: '收起左栏', exact: true }))
  await expectWindowFrame(page, true)
  expect(await page.locator('.app3').evaluate((app) => [...app.getAnimations(), ...app.querySelector('.sidebar')!.getAnimations({ subtree: true })]
    .some((animation) => animation.playState === 'running'))).toBe(false)
})
test('v6 原生测量坐标为交通灯留空，全屏清除避让', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/')
  await page.evaluate(({ y, right, bottom }) => {
    const root = document.documentElement
    root.style.setProperty('--traffic-y', `${y}px`)
    root.style.setProperty('--traffic-right', `${right}px`)
    root.style.setProperty('--traffic-bottom', `${bottom}px`)
    root.dataset.nativeTraffic = 'visible'
    root.dataset.nativeVibrancy = 'on'
  }, nativeTraffic)
  await clearTrafficArea(page)
  // With native vibrancy on, the window's own material must show through the page (shell.css). Soft, so the
  // geometry below is still checked: v8.css paints the mist on <body> with !important over this rule.
  expect.soft(await page.locator('body').evaluate((body) => [getComputedStyle(body).backgroundColor, getComputedStyle(body).backgroundImage]),
    '原生毛玻璃开启时 body 应透明').toEqual(['rgba(0, 0, 0, 0)', 'none'])
  await expect(page.getByRole('complementary', { name: '学习侧栏' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.workspace')).toHaveCSS('background-color', await paper(page))
  await animateSidebar(page, true)
  await clearTrafficArea(page)
  const toggle = page.getByRole('button', { name: '展开左栏' })
  expect((await toggle.boundingBox())!.x).toBe(nativeTraffic.right + 8)
  await page.evaluate(() => {
    const root = document.documentElement
    root.dataset.nativeTraffic = 'hidden'
    root.style.setProperty('--traffic-right', '0px')
    root.style.setProperty('--traffic-bottom', '0px')
    root.style.setProperty('--titlebar-height', '0px')
    root.style.removeProperty('--traffic-y')
  })
  // Redesign 1206: collapsed, the toggle sits at the toolbar's left end, 8px past the collapsed sidebar (v8.css).
  expect((await toggle.boundingBox())!.x).toBe(await cssPx(page, '--sidebar-collapsed-w') + 8)
  expect((await page.getByRole('banner', { name: '学习工具栏' }).boundingBox())!.height).toBe(await cssPx(page, '--topbar-h'))
  await fixedSidebar(page)
})
test('v6 只用键盘经过导航和任务', async ({ page }) => {
  await page.goto('/#/')
  await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天', exact: true }))
  // v7: the four lines are tabs (one Tab stop, arrow keys move); the selected line's panel holds 开始.
  const lines = page.getByRole('region', { name: '核心一局四条线' }).getByRole('tablist', { name: '四条线' })
  await tabTo(page, lines.getByRole('tab', { selected: true }))
  const fluency = lines.getByRole('tab', { name: /^流利度/ })
  for (let i = 0; i < 4 && !await fluency.evaluate((el) => el === document.activeElement); i++) await page.keyboard.press('ArrowRight')
  await expect(fluency).toBeFocused()
  await expect(fluency).toHaveAttribute('aria-selected', 'true')
  const panel = page.getByRole('tabpanel')
  await expect(panel).toHaveAttribute('aria-labelledby', (await fluency.getAttribute('id'))!)
  await fixedSidebar(page)
  await activate(page, panel.getByRole('button', { name: '开始', exact: true })); await expect(page).toHaveURL(/fluency/)
  await expect(page.getByRole('banner', { name: '学习工具栏' })).toContainText('变位速答')
})
test('v4 窄课本默认收起；真实夹具音频由顶栏播放且翻页不中断', async ({ page }) => {
  // latelier-b1 and its invented.wav come from the phase 3 authored fixture (scripts/phase4/run-e2e.sh runs it so).
  test.skip(!hasContentFixture('phase3'), '需要阶段 3 自编夹具')
  await page.setViewportSize({ width: 1040, height: 700 })
  await page.goto('/#/library/textbooks/latelier-b1/2')
  await expect(page.locator('.app3')).toHaveClass(/is-collapsed/)
  const surface = page.getByRole('region', { name: '教材页面 p.2', exact: true })
  await activate(page, surface.getByRole('button', { name: '播放 Piste 1', exact: true }))
  await expand(page)
  const player = page.getByRole('region', { name: '音频播放' })
  await expect(player).toContainText('Piste 1')
  await expect(player.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
  await fixedSidebar(page); await clearTrafficArea(page)
  await page.screenshot({ path: resolve(screenshots, '1040x700-audio.png') })
  await expect(page.locator('audio')).toHaveCount(1)
  await expect(page.locator('[data-global-audio] audio')).toHaveAttribute('src', /latelier-b1\/media\/invented.wav/)
  const viewport = page.getByLabel('教材翻页区', { exact: true })
  await tabTo(page, viewport); await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(9)
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/\/3$/)
  await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).paused)).toBe(false)
  const controls = await openPlayerControls(page)
  const speed = controls.getByRole('group', { name: '语速' }).getByRole('button', { name: '0.75×', exact: true })
  await activate(page, speed); await expect(speed).toHaveAttribute('aria-pressed', 'true')
  await player.getByRole('slider', { name: '播放进度' }).focus(); await page.keyboard.press('Home')
  await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeLessThan(2)
  // With the controls open the panel's own transport holds the pause button.
  await activate(page, controls.getByRole('button', { name: '暂停', exact: true }))
  await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).paused)).toBe(true)
  // Read colours once the panel and the speed buttons have finished their colour transitions.
  await expect.poll(() => page.evaluate(() => document.getAnimations().every((animation) => animation.playState !== 'running'))).toBe(true)
  const result = await new AxeBuilder({ page }).analyze()
  expect(result.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
})
