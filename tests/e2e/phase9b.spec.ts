import { waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { authoredChunks, resetChunkLearning } from '../../scripts/phase9b/fixture.mjs'
import { conjugate, withSubject, type Person } from '../../src/learn/conjugation.mjs'
import type { LearnRecords } from '../../src/v3/learn/types'

const learn = process.env.PARCOURS_PHASE9B_LEARN
test.skip(!learn, '需要阶段 9b 的隔离内容库和学习目录；请用 scripts/phase9b/run-e2e.sh')
test.beforeEach(async ({ page }) => {
  if (!learn) throw new Error('请用 bash scripts/phase9b/run-e2e.sh 运行，避免接触真实档案。')
  await resetChunkLearning(learn)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1') await route.abort()
    else await route.continue()
  })
  await page.route('**/api/learn/examples/daily', (route) => route.fulfill({ json: { examples: [], daily: {} } }))
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const validation = { count: 0 }
    Object.defineProperty(window, '__chunkValidation', { value: validation })
    document.addEventListener('invalid', () => { validation.count++ }, true)
  })
})
const records = async (page: Page) => (await page.request.get('/api/learn/records')).json() as Promise<LearnRecords>
// Test-only monotonic clock: audits/screenshots cannot turn an intended fast answer
// into a slow one. Real timers keep axe and the existing 300 ms transition running.
async function installRecallClock(page: Page) {
  await page.addInitScript(() => {
    const clock = { ms: 0 }
    Object.defineProperty(window, '__phase9bClock', { value: clock })
    Object.defineProperty(performance, 'now', { value: () => clock.ms })
  })
}
async function advanceRecall(page: Page, ms: number) {
  await page.evaluate((amount) => { (window as unknown as { __phase9bClock: { ms: number } }).__phase9bClock.ms += amount }, ms)
}
async function enter(page: Page, answer: string) {
  const input = page.getByRole('textbox')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await expect(input).not.toHaveAttribute('required')
  expect(await input.evaluate((element) => element.matches(':invalid'))).toBe(false)
  await page.keyboard.insertText(answer)
  await page.keyboard.press('Enter')
}
async function next(page: Page, last = false) {
  await expect(page.getByRole('button', { name: last ? '看小结' : '下一张', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  if (!last) {
    await expect(page.getByRole('textbox')).toBeFocused()
    await expect(page.getByRole('textbox')).not.toHaveAttribute('required')
    await expect(page.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
    expect(await page.getByRole('textbox').evaluate((element) => element.matches(':invalid'))).toBe(false)
    await expect(page.getByText('先写出答案', { exact: true })).toHaveCount(0)
  }
  expect(await page.evaluate(() => (window as unknown as { __chunkValidation: { count: number } }).__chunkValidation.count)).toBe(0)
}
async function audit(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready)
  // A sidebar group opening on 我的 fades its rows in; sample colours once it has settled.
  await waitForAnimationsSettled(page)
  const result = await new AxeBuilder({ page }).analyze()
  await info.attach(`${name}-axe`, { body: JSON.stringify(result), contentType: 'application/json' })
  expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
  expect(await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('.main3')!
    const bg = getComputedStyle(main).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
    return { noScroll: main.scrollHeight <= main.clientHeight + 1 && main.scrollWidth <= main.clientWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1,
      light: bg.length === 3 && bg.every((c) => c > 180) }
  })).toEqual({ noScroll: true, light: true })
  await waitForSidebarSettled(page)
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
}
// The first load of a run once lost its execution context during the first evaluate; wait for the rendered page and quiet network.
/** UI v7 工具: 语块回想 is a whole-row link in 专项练习; its name is the row text (with the chunk counts). */
const chunkRow = (page: Page) => page.getByRole('navigation', { name: '专项练习' }).getByRole('link', { name: /^语块回想/u })
async function openPractice(page: Page) {
  await page.goto('/#/practice')
  await expect(chunkRow(page)).toBeVisible()
  await page.waitForLoadState('networkidle')
}
async function keyboardLink(page: Page, name: string | Locator) {
  const link = typeof name === 'string' ? page.getByRole('link', { name, exact: true }) : name
  for (let i = 0; i < 100; i++) {
    if (await link.evaluate((el) => el === document.activeElement)) { await page.keyboard.press('Enter'); return }
    await page.keyboard.press('Tab')
  }
  throw new Error(`键盘无法到达 ${typeof name === 'string' ? name : await link.textContent()}`)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) {
  for (const collapsed of [false, true]) {
    test(`语块第二轮修正：首字母、空答、回车连续五张 ${viewport.width} ${collapsed ? 'collapsed' : 'expanded'}`, async ({ page }, info) => {
      await page.setViewportSize(viewport); await installRecallClock(page)
      await openPractice(page)
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏', exact: true })
      if (await toggle.count()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      await keyboardLink(page, chunkRow(page))
      await expect(page.getByRole('textbox')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByText('先写出答案', { exact: true })).toBeVisible()
      expect((await records(page)).fluency).toEqual([])
      const hints = ['A… l… s…', 'P… d’i…', 'À… p… p…', 'T… d…', 'S… h…']
      for (let i = 0; i < 5; i++) {
        await expect(page.getByLabel('首字母提示', { exact: true })).toHaveText(hints[i])
        if (!i) await audit(page, info, 'fix2-card-empty')
        await enter(page, authoredChunks[i].fr)
        await next(page, i === 4)
        expect((await records(page)).fluency).toHaveLength(i + 1)
      }
      await expect(page.getByRole('heading', { name: '语块回想小结' })).toBeVisible()
      await expect(page.getByLabel('首字母提示', { exact: true })).toHaveCount(0)
      await audit(page, info, 'fix2-five-cards')
    })
    test(`语块回想 keyboard, timing, retries, summary, Me ${viewport.width} ${collapsed ? 'collapsed' : 'expanded'}`, async ({ page }, info) => {
      await page.setViewportSize(viewport)
      await installRecallClock(page)
      await openPractice(page)
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏', exact: true })
      if (await toggle.count()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      await audit(page, info, 'practice')
      await keyboardLink(page, chunkRow(page))
      await expect(page.getByRole('textbox', { name: '写出法语语块' })).toBeFocused()
      await audit(page, info, 'card')
      await advanceRecall(page, 1000)
      await enter(page, authoredChunks[0].fr)
      await next(page)
      await advanceRecall(page, 10000)
      await enter(page, authoredChunks[1].fr)
      await expect(page.getByText('慢了', { exact: true })).toBeVisible()
      await audit(page, info, 'slow')
      await enter(page, authoredChunks[1].fr)
      await expect(page.getByRole('textbox', { name: '写出法语语块' })).toBeFocused()
      await enter(page, 'A petits pas')
      await expect(page.getByText('变音符号不对。', { exact: true })).toBeVisible()
      await audit(page, info, 'wrong')
      await enter(page, authoredChunks[2].fr)
      for (let i = 3; i < 5; i++) { await enter(page, authoredChunks[i].fr); await next(page, i === 4) }
      await expect(page.getByRole('heading', { name: '语块回想小结' })).toBeVisible()
      await expect(page.getByText('想起来了 3 个 · 慢了 1 个 · 没想起 1 个')).toBeVisible()
      await audit(page, info, 'summary')
      const saved = await records(page), chunks = saved.fluency.filter((r) => r.kind === 'chunk')
      expect(chunks.filter((r) => !r.retry)).toHaveLength(5)
      expect(chunks.filter((r) => r.retry)).toHaveLength(2)
      expect(saved.attempts).toEqual([])
      await page.reload()
      await keyboardLink(page, '我的')
      await page.getByRole('tab', { name: '词汇', exact: true }).focus()
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
      await expect(page.getByText(/语块：已练 5 个 · 今天到期 2 个 · 近 14 天中位用时/)).toBeVisible()
      await audit(page, info, 'me')
    })
  }
}

test('今天主线: conjugation then frozen chunks, reload and completion persisted', async ({ page }, info) => {
  await installRecallClock(page)
  await page.goto('/#/')
  // 今天 (UI v7): the four lines are tabs over one panel; the tab's name carries the line's state.
  const lines = page.getByRole('region', { name: '核心一局四条线' })
  const tab = lines.getByRole('tab', { name: /^流利度/u }), strand = lines.getByRole('tabpanel', { name: /^流利度/u })
  await tab.focus(); await page.keyboard.press('Enter')
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(strand).toContainText('变位速答 10 题 · 语块 5 个')
  await expect(strand.getByRole('button', { name: '开始', exact: true })).toBeEnabled()
  await strand.getByRole('button', { name: '开始', exact: true }).focus()
  await page.keyboard.press('Enter')
  for (let i = 0; i < 10; i++) {
    await expect(page.getByRole('textbox')).toBeEnabled()
    await expect(page.getByRole('textbox')).toHaveValue('')
    const [subject, verb] = (await page.locator('.fluency3-question').innerText()).split(' · ')
    const person = (subject === 'elle' ? 'il' : subject === 'elles' ? 'ils' : subject) as Person
    const gender = subject.startsWith('elle') ? 'f' : 'm'
    await enter(page, withSubject(person, conjugate(verb, 'présent', person, { gender })[0], { gender }))
  }
  await expect(page.getByRole('button', { name: /^继续语块回想（.+）$/u })).toBeEnabled()
  await expect(page.getByRole('button', { name: /^继续语块回想（.+）$/u })).toBeFocused()
  expect((await records(page)).mainline?.filter((e) => e.type === 'core-complete')).toHaveLength(0)
  await page.keyboard.press('Enter')
  await enter(page, authoredChunks[0].fr); await next(page)
  await enter(page, 'erreur')
  await expect(page.getByRole('textbox', { name: '再打一遍法语语块' })).toBeFocused()
  await page.reload()
  await expect(page.getByRole('textbox', { name: '再打一遍法语语块' })).toBeFocused()
  await enter(page, authoredChunks[1].fr)
  for (let i = 2; i < 5; i++) { await enter(page, authoredChunks[i].fr); await next(page, i === 4) }
  await expect(page.getByRole('link', { name: '回到今天' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(tab).toHaveAccessibleName(/^流利度.*，已完成/u)
  await page.reload()
  await expect(tab).toHaveAccessibleName(/^流利度.*，已完成/u)
  const saved = await records(page)
  expect(saved.fluency.filter((r) => r.kind === 'conjugation')).toHaveLength(10)
  expect(saved.fluency.filter((r) => r.kind === 'chunk' && !r.retry)).toHaveLength(5)
  await audit(page, info, 'today-complete')
})
