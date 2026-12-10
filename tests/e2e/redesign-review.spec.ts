import { expect, test, type Page } from '@playwright/test'
import { waitForAnimationsSettled } from './support/motion'

/* Fixes from the second review of the 1206 redesign (design-proposals/neon-spec/neon-review.md). */

/** 阶梯任务 with one rung open, so the page asks the service to open it (a write) as soon as it mounts. */
async function oneLadder(page: Page) {
  const opened: string[] = []
  await page.route('**/api/learn/tasks', (route) => route.fulfill({ json: {
    ladders: [{ id: 'ladder-fixture', level: 'A1', stage: 1, units: ['1'], rungs: [{ rung: 1, name: '自编台阶', days: null }] }],
    mismatches: [], unseen: [], current: null,
  } }))
  await page.route('**/api/learn/tasks/open', (route) => { opened.push(route.request().method()); return route.fulfill({ json: { reason: '自编：这一级暂时不能打开。' } }) })
  return opened
}

/** Press on the page and drag sideways, short of changing page; `release` calls the swipe off. */
async function drag(page: Page, dx: number) {
  await waitForAnimationsSettled(page)
  const box = (await page.locator('main#main-content').boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let step = 1; step <= 6; step++) await page.mouse.move(x + dx * step / 6, y)
  await expect(page.locator('.v8-peek')).toHaveCount(1)
  return async () => {
    // Back towards where it started before letting go.
    await page.mouse.move(x + dx / 8, y, { steps: 4 })
    await page.mouse.up()
    await expect(page.locator('.v8-peek')).toHaveCount(0)
  }
}

test.describe('swipe preview', () => {
  test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'no-preference' }) })

  test('dragging towards a tab and calling it off mounts nothing there and writes nothing', async ({ page }) => {
    const opened = await oneLadder(page)
    await page.goto('/#/practice/output')
    await expect(page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '写与说' })).toHaveAttribute('aria-current', 'page')
    await (await drag(page, -60))()
    expect(opened).toEqual([])
    await expect(page).toHaveURL(/#\/practice\/output$/u)
  })

  test('a tab already visited is previewed as its still copy, not as a live page', async ({ page }) => {
    const opened = await oneLadder(page)
    await page.goto('/#/tasks')
    await expect(page.getByRole('button', { name: /第 1 级 · 自编台阶/u })).toBeVisible()
    await expect.poll(() => opened.length).toBe(1)
    await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '写与说' }).click()
    await expect(page).toHaveURL(/#\/practice\/output$/u)
    const release = await drag(page, -60)
    await expect(page.locator('.v8-peek')).toContainText('第 1 级 · 自编台阶')
    await release()
    expect(opened).toHaveLength(1)
  })
})

test.describe('swipe parameters', () => {
  test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'no-preference' }) })

  test('below the tabs a drag to the right from an empty spot goes back, and one that starts on words or goes left does not', async ({ page }) => {
    await page.goto('/#/fluency?mode=shadow')
    const back = page.locator('a.v8-back')
    await expect(back).toBeVisible()
    const parent = (await back.getAttribute('href'))!
    await waitForAnimationsSettled(page)
    const box = (await page.locator('main#main-content').boundingBox())!
    const pull = async (x: number, y: number, dx: number) => {
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let step = 1; step <= 8; step++) await page.mouse.move(x + dx * step / 8, y)
      const moved = await page.locator('main#main-content').evaluate((main) => main.style.transform)
      await page.mouse.up()
      return moved
    }
    // On words: the drag is the words' (it selects), the page stays.
    const words = (await page.locator('main#main-content p[lang="fr"]').first().boundingBox())!
    expect(await pull(words.x + 4, words.y + words.height / 2, 80)).toBe('')
    // (While words are selected the page is not dragged: drop what that drag selected.)
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    // To the left there is nothing: no rubber band on a page that is read.
    expect(await pull(box.x + 8, box.y + box.height - 40, -80)).toBe('')
    await expect(page).toHaveURL(/#\/fluency\?mode=shadow$/u)
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    // To the right from an empty spot, past a fifth of the width: back, as the pill goes.
    expect(await pull(box.x + 8, box.y + box.height - 8, box.width * .3)).toContain('translate3d')
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe(parent)
  })

  test('a two-finger swipe is followed only once it has gone 18 px sideways', async ({ page }) => {
    await page.goto('/#/practice/output')
    await waitForAnimationsSettled(page)
    const main = page.locator('main#main-content')
    const box = (await main.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const shift = () => main.evaluate((node) => node.style.transform)
    await page.mouse.wheel(6, 0)
    await page.mouse.wheel(6, 0)
    expect(await shift()).toBe('')
    await page.mouse.wheel(8, 0)
    await page.mouse.wheel(30, 0)
    await expect.poll(shift).toContain('translate3d(-30px')
    // Let go short of a fifth of the width: the page returns, the tab stays.
    await expect.poll(shift, { timeout: 2000 }).toBe('')
    await expect(page).toHaveURL(/#\/practice\/output$/u)
  })
})

test.describe('where a page opened from 今天 or 书架 belongs', () => {
  for (const [url, name] of [
    ['/#/fluency?mode=chunks&due=1&from=today', '到期语块'],
    ['/#/fluency?mode=conjugation&from=today', '热身'],
  ] as const) {
    test(`${name} keeps 今天 in the sidebar and goes back there`, async ({ page }) => {
      await page.goto(url)
      const nav = page.getByRole('navigation', { name: '主导航' })
      await expect(nav.getByRole('link', { name: '今天', exact: true })).toHaveAttribute('aria-current', 'page')
      await page.getByRole('link', { name: '返回今天', exact: true }).click()
      await expect(page).toHaveURL(/#\/$/u)
    })
  }
  test('a unit step opened from 书架 › 课本 keeps 书架 and goes back to the contents', async ({ page }) => {
    await page.goto('/#/fluency?mode=conjugation&book=latelier-a1&unit=1&from=shelf&back=%2Flibrary%2Ftextbooks%2Flatelier-a1')
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.getByRole('link', { name: '书架', exact: true })).toHaveAttribute('aria-current', 'page')
    await page.getByRole('link', { name: '返回目录', exact: true }).click()
    await expect(page).toHaveURL(/#\/library\/textbooks\/latelier-a1$/u)
    await expect(nav.getByRole('link', { name: '书架', exact: true })).toHaveAttribute('aria-current', 'page')
  })
})

test.describe('reduced motion: the system and 设置 › 动效 fall back the same way', () => {
  /** What the settings sheet, the tab thumb and a control do once motion is reduced. */
  async function fallback(page: Page) {
    await page.goto('/#/practice')
    await expect(page.getByRole('heading', { name: '语法与错题', exact: true, level: 1 })).toBeAttached()
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'on')
    await page.evaluate(() => { location.hash = '#/settings' })
    const sheet = page.locator('.v8-sheet')
    await expect(sheet).toBeVisible()
    return page.evaluate(() => {
      const style = (selector: string) => getComputedStyle(document.querySelector(selector)!)
      const sheetStyle = style('.v8-sheet'), thumb = style('.v8-tabs-thumb')
      return { sheet: [sheetStyle.animationName, sheetStyle.animationDuration], backdrop: style('.v8-sheet-backdrop').animationDuration, thumb: thumb.transitionDuration }
    })
  }
  const expected = { sheet: ['v8-fade', '0.15s'], backdrop: '0.15s' }
  test('the system asking for it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const seen = await fallback(page)
    expect(seen).toMatchObject(expected)
    // The thumb does not slide.
    expect(Number.parseFloat(seen.thumb)).toBeLessThan(0.001)
  })
  test('设置 › 动效 › 减少, with the system not asking', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.addInitScript(() => { localStorage.setItem('parcours.v7.motion', 'reduce') })
    const seen = await fallback(page)
    expect(seen).toMatchObject(expected)
    expect(Number.parseFloat(seen.thumb)).toBeLessThan(0.001)
  })
})

test('the tab thumb stays under the chosen tab after the window is resized and the sidebar folds', async ({ page }) => {
  // Checked for the review's claim that it drifts: the thumb is placed inside the tabs themselves, so it moves with them.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.goto('/#/practice/output')
  await expect(page.locator('.v8-tabs a[aria-current="page"]')).toBeVisible()
  const offset = async () => {
    await waitForAnimationsSettled(page)
    return page.evaluate(() => {
      const thumb = document.querySelector('.v8-tabs-thumb')!.getBoundingClientRect(), link = document.querySelector('.v8-tabs a[aria-current="page"]')!.getBoundingClientRect()
      return Math.max(Math.abs(thumb.left - link.left), Math.abs(thumb.width - link.width))
    })
  }
  expect(await offset()).toBeLessThanOrEqual(3)
  await page.setViewportSize({ width: 760, height: 900 })
  expect(await offset()).toBeLessThanOrEqual(3)
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.getByRole('button', { name: '收起左栏', exact: true }).click()
  expect(await offset()).toBeLessThanOrEqual(3)
})

test('the sidebar labels keep their own timing: they leave first when folding and come back last', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/practice')
  const label = page.locator('.sidebar .nav-label').first()
  await expect(label).toBeVisible()
  const timing = () => label.evaluate((node) => { const style = getComputedStyle(node); return [style.transitionDuration, style.transitionDelay] })
  // ui/v8.css: back in 90 ms after 110 ms when opening; out in 70 ms at once when folding.
  expect(await timing()).toEqual(['0.09s, 0s', '0.11s, 0.11s'])
  await page.getByRole('button', { name: '收起左栏', exact: true }).click()
  await expect.poll(timing).toEqual(['0.07s, 0s', '0s, 0.07s'])
})
