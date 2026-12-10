import { expect, type Page } from '@playwright/test'

/** Wait for real sidebar/layout transitions, without finishing or disabling them.
 * Only shell animations are relevant here: a learning timer or loading spinner
 * must not prevent an otherwise settled page from being inspected.
 */
export async function waitForSidebarSettled(page: Page, collapsed?: boolean) {
  const sidebar = page.getByRole('complementary', { name: '学习侧栏' })
  await expect(sidebar).toBeVisible()
  await expect.poll(() => sidebar.evaluate(async (side, expectedCollapsed) => {
    const app = side.closest('.app3')!
    const workspace = app.querySelector('.workspace')!
    const topbar = app.querySelector('.topbar')!
    // Redesign 1206 (src/v3/ui/v8.css): the widths are tokens, and the open width narrows on small windows.
    const token = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
    const expectedWidth = (expectedCollapsed ?? app.classList.contains('is-collapsed')) ? token('--sidebar-collapsed-w') : token('--sidebar-w')
    const idle = () => [...app.getAnimations(), ...side.getAnimations({ subtree: true }), ...topbar.getAnimations()]
      .every((animation) => animation.playState !== 'running' && !animation.pending)
    const measure = () => ({ width: side.getBoundingClientRect().width, workspaceX: workspace.getBoundingClientRect().x })
    const before = measure()
    if (Math.abs(before.width - expectedWidth) > .25 || !idle()) return false
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const first = measure()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const second = measure()
    return idle() && [first, second].every((sample) => Math.abs(sample.width - expectedWidth) <= .25
      && Math.abs(sample.width - before.width) <= .25 && Math.abs(sample.workspaceX - before.workspaceX) <= .25)
  }, collapsed), { message: '侧栏应到达目标宽度，结束动画并保持两帧稳定' }).toBe(true)
}

/** Redesign 1206 window geometry (src/v3/ui/v8.css): the page panel sits --gap-window (6px) inside the window,
 * with the 16px --r-workspace corners; the sidebar is --sidebar-w open, --sidebar-collapsed-w closed. Shared by both sidebar states. */
export async function expectWindowFrame(page: Page, collapsed?: boolean) {
  await waitForSidebarSettled(page, collapsed)
  const frame = await page.locator('.app3').evaluate((app) => {
    const sidebar = app.querySelector('.sidebar')!, workspace = app.querySelector('.workspace')!
    const box = app.getBoundingClientRect(), side = sidebar.getBoundingClientRect(), content = workspace.getBoundingClientRect()
    const style = getComputedStyle(workspace)
    return { width: innerWidth, height: innerHeight, app: { x: box.x, y: box.y, width: box.width, height: box.height },
      side: { x: side.x, y: side.y, width: side.width, height: side.height },
      content: { x: content.x, y: content.y, right: content.right, bottom: content.bottom },
      margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft],
      radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
      collapsed: app.classList.contains('is-collapsed'),
      sidebarWidths: ['--sidebar-w', '--sidebar-collapsed-w'].map((name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))) }
  })
  expect(frame.app).toEqual({ x: 0, y: 0, width: frame.width, height: frame.height })
  expect(frame.side).toEqual({ x: 0, y: 0, width: (collapsed ?? frame.collapsed) ? frame.sidebarWidths[1] : frame.sidebarWidths[0], height: frame.height })
  expect(frame.content).toEqual({ x: frame.side.width, y: 6, right: frame.width - 6, bottom: frame.height - 6 })
  expect(frame.margins).toEqual(['6px', '6px', '6px', '0px'])
  expect(frame.radii).toEqual(['16px', '16px', '16px', '16px'])
}

/** Window geometry is shared by both sidebar states and all page routes. */
export async function expectShellFrame(page: Page, collapsed?: boolean) {
  await waitForSidebarSettled(page, collapsed)
  const frame = await page.locator('.app3').evaluate((app) => {
    const sidebar = app.querySelector('.sidebar')!, workspace = app.querySelector('.workspace')!
    const box = app.getBoundingClientRect(), side = sidebar.getBoundingClientRect(), content = workspace.getBoundingClientRect()
    const style = getComputedStyle(workspace)
    return { width: innerWidth, height: innerHeight, app: { x: box.x, y: box.y, width: box.width, height: box.height },
      side: { x: side.x, y: side.y, width: side.width, height: side.height },
      content: { x: content.x, y: content.y, right: content.right, bottom: content.bottom },
      margins: [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft],
      radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
      collapsed: app.classList.contains('is-collapsed'),
      sidebarWidths: ['--sidebar-w', '--sidebar-collapsed-w'].map((name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))) }
  })
  expect(frame.app).toEqual({ x: 0, y: 0, width: frame.width, height: frame.height })
  expect(frame.side).toEqual({ x: 0, y: 0, width: (collapsed ?? frame.collapsed) ? frame.sidebarWidths[1] : frame.sidebarWidths[0], height: frame.height })
  // The same geometry as `expectWindowFrame` (6px inside the window, 16px corners).
  expect(frame.content).toEqual({ x: frame.side.width, y: 6, right: frame.width - 6, bottom: frame.height - 6 })
  expect(frame.margins).toEqual(['6px', '6px', '6px', '0px'])
  expect(frame.radii).toEqual(['16px', '16px', '16px', '16px'])
}
