import AxeBuilder from '@axe-core/playwright'
import { expectWindowFrame, waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { emptyRecords, fixtureBook } from '../../src/learn/mainlineFixture'
import { makeSession } from '../../src/learn/coreSession.mjs'
import { unitProgress } from '../../src/learn/mainline.mjs'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { localDate } from '../../src/v3/learn/schedule'
import type { Example } from '../../src/learn/examples.mjs'

async function authoredToday(page: Page, completed = true) {
  const records = emptyRecords(), book = fixtureBook('latelier-a1', ['0']), at = new Date().toISOString(), day = localDate(at)
  book.units[0].title = 'Une lettre au port'
  book.media = Array.from({ length: 12 }, (_, i) => ({ ...book.media[0], id: `authored-${i}`, piste: i + 1, title: `La lettre ${i + 1}` }))
  const current = unitProgress(book, book.units[0], [book], records)
  const ids = unitExerciseSet(book.id, '0', 'A1').slice(0, 2).map((item) => item.id)
  const session = makeSession({ current, records, today: day, at, candidates: { itemIds: ids,
    writing: { itemId: 'authored-letter', title: 'Un mot pour ma voisine', prompt: 'Écris un petit mot pour ta voisine.', words: 40 }, tenses: ['présent'] } })!
  records.mainline!.push(session)
  if (completed) {
    records.textbook = book.pages.map((p) => ({ type: 'page-view', sourceRef: p.sourceRef, at, sessionId: 'authored-input' }))
    records.mainline!.push(...book.media.map((medium) => ({ type: 'listened' as const, sourceRef: { ...book.sourceRef, media: medium.id }, at, sessionId: 'authored-audio', played: 10, duration: 10 })))
    records.attempts = ids.map((itemId) => ({ itemId, at, answer: 'autrice', correct: true, kind: 'first', ms: 1000, sessionId: 'authored-focus', activityId: session.tasks[1].activityId }))
  }
  const example: Example = { exampleId: 'authored-example', sourceRef: { kind: 'free', id: 'authored-v5', label: '自编例句' }, text: 'Le port se réveille doucement.', translationZh: '港口缓缓醒来。',
    anchor: '', style: 'highlight', collected: true, favorite: false, createdAt: at, updatedAt: at, reviewStep: 0 }
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  await page.route('**/api/learn/mainline/catalogue', (route) => route.fulfill({ json: [book] }))
  await page.route('**/api/learn/mainline/sync', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/acfle/exercises?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/books/exercises?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/learn/examples/daily', (route) => route.fulfill({ json: { examples: [example], daily: { [day]: example.exampleId } } }))
  await page.route('**/api/learn/examples', async (route) => {
    const event = route.request().postDataJSON() as { type: string }
    example.favorite = event.type === 'favorite'
    await route.fulfill({ json: event })
  })
  await page.route('**/api/listening/catalogue', (route) => route.fulfill({ json: [{ id: book.id, title: book.title, units: [{ unit: '0', title: '自编音轨', tracks: book.media.map((medium) => ({
    source: { id: book.id, name: book.title, minutes: 0 }, episode: { id: medium.id, title: medium.title, pageUrl: '', audioUrl: '', publishedAt: '', duration: '' }, media: medium.id, listenOnly: false,
  })) }] }] }))
  // This suite retains reduced-motion accessibility coverage; v4-shell observes the actual transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`无法用键盘到达 ${await target.textContent()}`)
}
/** 今天 (redesign 1206, Today.tsx): the session card and 今天还能做 on the left, 节奏 and 今日复利 on the right. Nothing scrolls. */
async function noPageScroll(page: Page, rows = '.v8-today-card, .v8-continue, .v8-continue a, .v8-rhythm, .v8-compound') {
  await expectWindowFrame(page)
  for (const selector of ['.main3', '.v8-today', '.sidebar']) {
    expect(await page.locator(selector).evaluate((element) => ({ vertical: element.scrollHeight <= element.clientHeight, horizontal: element.scrollWidth <= element.clientWidth }))).toEqual({ vertical: true, horizontal: true })
  }
  // A clipped page would also pass a superficial scroll assertion: check actual row/control bounds.
  const main = (await page.locator('.main3').boundingBox())!
  const elements = await page.locator(rows).all()
  expect(elements.length).toBeGreaterThan(0)
  for (const element of elements) {
    const box = (await element.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(main.y)
    expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height)
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width)
  }
}
const lines = (page: Page) => page.getByRole('region', { name: '核心一局四条线' }).getByRole('tablist', { name: '四条线' })
/** The four lines are one Tab stop; arrow keys move between them (Today.tsx SessionWidget). */
async function selectLine(page: Page, name: string) {
  await tabTo(page, lines(page).getByRole('tab', { selected: true }))
  const target = lines(page).getByRole('tab', { name: new RegExp(`^${name}`) })
  await page.keyboard.press('Home')
  for (let i = 0; i < 4 && !await target.evaluate((element) => element === document.activeElement); i++) await page.keyboard.press('ArrowRight')
  await expect(target).toBeFocused()
  await expect(target).toHaveAttribute('aria-selected', 'true')
  return page.getByRole('tabpanel')
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) {
  for (const collapsed of [false, true]) {
    test(`v5 今天不滚动、axe、截图 ${viewport.width}×${viewport.height} ${collapsed ? '收起' : '展开'}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
      await authoredToday(page)
      await page.goto('/#/')
      await expect(lines(page).getByRole('tab', { name: /，已完成/ })).toHaveCount(2)
      await page.evaluate(() => document.fonts.ready)
      await expect(page.getByRole('region', { name: '游戏窗口' })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(6)
      await expect(page.getByRole('region', { name: '音频播放' })).toHaveCount(0)
      // The workspace is the design's paper colour (v8.css --paper), no longer plain white.
      const paper = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue('--paper')
        document.body.append(probe)
        const colour = getComputedStyle(probe).backgroundColor
        probe.remove()
        return colour
      })
      expect(paper).not.toBe('rgba(0, 0, 0, 0)')
      await expect(page.locator('.main3')).toHaveCSS('background-color', paper)
      await noPageScroll(page)
      // 今天还能做 fills in after the page shows (the day's radio episode, the article): when a row's title
      // arrives the motion layer fades that row in (buttonMotion.ts, 150ms). The scan is of the page at rest.
      await page.waitForLoadState('networkidle')
      await waitForAnimationsSettled(page)
      const scan = await new AxeBuilder({ page }).analyze()
      expect.soft(scan.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
      const capture = testInfo.outputPath(`today-${viewport.width}x${viewport.height}-${collapsed ? 'collapsed' : 'expanded'}.png`)
      await waitForSidebarSettled(page, collapsed)
      await page.screenshot({ path: capture })
      await testInfo.attach('今天页', { path: capture, contentType: 'image/png' })
      // The input line's panel lists every track with a blind-listening entry, still without page scroll.
      const input = await selectLine(page, '输入')
      await expect(input.getByRole('link', { name: '先盲听' })).toHaveCount(12)
      expect(await page.locator('.main3').evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
      // The daily example sits at the foot of 今日复利, on the same screen.
      const sentence = page.getByRole('region', { name: '今日复利' }).getByRole('region', { name: '今日例句' })
      await expect(sentence.locator('.example3-fr')).toHaveText('Le port se réveille doucement.')
      await tabTo(page, sentence.getByRole('button', { name: '收藏', exact: true })); await page.keyboard.press('Enter')
      await expect(sentence.getByRole('button', { name: '取消收藏' })).toHaveAttribute('aria-pressed', 'true')
      await noPageScroll(page, '.v8-compound, .example3-daily, .example3-daily button')
      const more = await new AxeBuilder({ page }).analyze()
      expect.soft(more.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
    })
  }
}
test('v6 键盘经过导航和任务；锁定行仍有继续输入入口', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 700 })
  await authoredToday(page, false)
  await page.goto('/#/')
  // Nothing is studied in this profile: the first day's card stands in front, one way in, and the four lines are behind it.
  const first = page.getByRole('region', { name: '第一天' })
  await expect(first.getByRole('heading', { name: /^从 .+ 第一单元开始$/ })).toBeVisible()
  await expect(first.getByRole('list', { name: '第一局的步骤' }).getByRole('listitem')).toHaveCount(3)
  await expect(first.locator('.btn3.primary')).toHaveCount(1)
  await expect(page.getByRole('tablist', { name: '四条线' })).toHaveCount(0)
  await noPageScroll(page)
  await tabTo(page, first.getByRole('button', { name: '看四条线' })); await page.keyboard.press('Enter')
  await expect(first).toHaveCount(0)
  await expect(lines(page).getByRole('tab', { name: /，已完成/ })).toHaveCount(0)
  await noPageScroll(page)
  await expect(lines(page).getByRole('tab', { name: /^输出.*，锁住/ })).toBeVisible()
  await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天', exact: true }))
  // The locked output line still offers the way back to its input.
  const output = await selectLine(page, '输出')
  await expect(output.getByRole('link', { name: '继续输入' })).toBeVisible()
  await expect(output.getByRole('button', { name: '开始', exact: true })).toHaveCount(0)
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  await expect(lines(page).getByRole('tab', { name: /^输入/ })).toBeFocused()
  await expect(page.getByRole('tabpanel').getByRole('button', { name: '开始', exact: true })).toBeVisible()
  await tabTo(page, page.getByRole('button', { name: '收起左栏' })); await page.keyboard.press('Enter')
  await waitForSidebarSettled(page, true)
  await expect(page.getByRole('button', { name: '展开左栏' })).toBeFocused()
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(6)
  for (const link of await page.getByRole('navigation', { name: '主导航' }).getByRole('link').all()) {
    await expect(link.locator('.nav-label')).toHaveAttribute('aria-hidden', 'true')
    await expect(link.locator('.nav-label')).toHaveText((await link.getAttribute('aria-label'))!)
    await expect(link.locator('.nav-label')).toBeHidden()
    await expect(link.locator('svg')).toHaveAttribute('aria-hidden', 'true')
  }
  await expect(page.getByRole('region', { name: '音频播放' })).toHaveCount(0)
  await page.reload(); await expect(page.locator('.app3')).toHaveClass(/is-collapsed/)
  await expectWindowFrame(page, true)
})
