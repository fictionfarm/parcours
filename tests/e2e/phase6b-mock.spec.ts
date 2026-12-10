import { waitForSidebarSettled } from './support/shell'
import { openPlayerControls } from './support/player'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { MockState, ExamCatalogue } from '../../src/v3/exams/types'
const id = 'delf-a1-sujet-fixture-tp'
test.skip(process.env.PARCOURS_MOCK_FIXTURE !== '1', '通过 scripts/content/exams/run-mock-e2e.sh 生成自编样题与合成音频')
async function capture(page: Page, name: string) {
  const root = process.env.PARCOURS_MOCK_SCREENSHOTS!
  mkdirSync(root, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await toggle.isVisible()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      expect(await page.getByRole('main').evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(root, `${name}-${width}-${collapsed ? 'collapsed' : 'open'}.png`) })
    }
  }
  // Leave the default window and an open sidebar, for the following learning and playback checks.
  await page.setViewportSize({ width: 1440, height: 900 })
  const expand = page.getByRole('button', { name: '展开左栏' })
  if (await expand.isVisible()) { await expand.focus(); await page.keyboard.press('Enter') }
  await waitForSidebarSettled(page, false)
}
async function keyboardClick(page: Page, name: string) {
  await page.getByRole('main').getByRole('button', { name, exact: true }).focus(); await page.keyboard.press('Enter')
}
async function gradeSection(page: Page, name: string, points: string[]) {
  await page.getByRole('tab', { name: new RegExp(`^${name} `) }).click()
  const inputs = page.getByRole('region', { name: '自评答题卡' }).getByRole('combobox')
  await expect(inputs).toHaveCount(points.length)
  for (let i = 0; i < points.length; i++) {
    await expect(inputs.nth(i)).toBeEnabled(); await inputs.nth(i).selectOption(points[i]); await expect(inputs.nth(i)).toHaveValue(points[i])
  }
}
test('阶段 6b-1 四项模拟考：超时、暂停、草稿重开、口语双计时、自评和成绩统计', async ({ page }) => {
  test.setTimeout(180_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/**', async (route) => {
    if (/\/api\/(?:ai|codex|speaking|transcription|translate)(?:\/|\?|$)/u.test(route.request().url())) { errors.push('禁止模型或转写请求'); await route.fulfill({ status: 503, json: { error: '夹具禁止模型' } }) }
    else await route.continue()
  })
  await page.goto('/#/exams?level=A1')
  await expect(page.getByText('还没做过模拟考', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: `${id} 模拟考`, exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '模拟考说明' })).toBeVisible()
  await capture(page, 'instructions')
  await keyboardClick(page, '开始模拟考')
  await expect(page.locator('[data-mock-section="co"]')).toBeVisible()
  await keyboardClick(page, '暂停')
  await expect(page.getByRole('heading', { name: '已暂停' })).toBeVisible()
  await expect(page.getByRole('img', { name: /考生册/ })).toHaveCount(0)
  const timer = await page.getByRole('timer').textContent()
  await expect.poll(async () => (await page.getByRole('timer').textContent()) === timer).toBe(true)
  await capture(page, 'paused')
  await keyboardClick(page, '继续模拟考')
  const expand = page.getByRole('button', { name: '展开左栏' }); if (await expand.isVisible()) await expand.click()
  await waitForSidebarSettled(page, false)
  await openPlayerControls(page)
  await expect(page.getByRole('slider', { name: '播放进度' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '后退 10 秒' })).toBeDisabled()
  await expect(page.getByRole('button', { name: '前进 10 秒' })).toBeDisabled()
  await page.locator('#global-play').focus(); await page.keyboard.press('Enter')
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible()
  await expect(page.locator('#global-play')).toBeDisabled()
  await page.getByRole('group', { name: '练习 1 第 1 题', exact: true }).getByRole('button', { name: 'A', exact: true }).click()
  await expect(page.getByRole('heading', { name: '分项已交卷' })).toBeVisible({ timeout: 20_000 })
  const mockId = new URLSearchParams(page.url().split('?')[1]).get('mock')!
  const read = () => page.request.get(`/api/learn/exams/mock?mock=${mockId}`).then((r) => r.json() as Promise<MockState>)
  expect((await read()).sections.co).toMatchObject({ submitted: true, reason: 'time-up' })
  await keyboardClick(page, '开始阅读')
  await capture(page, 'reading')
  await keyboardClick(page, '交本项')
  await keyboardClick(page, '开始写作')
  const writing = page.getByRole('textbox', { name: '写作 · 练习 1', exact: true })
  await writing.fill('Un récit entièrement inventé pour ce test.')
  await expect(page.getByRole('status').filter({ hasText: '草稿已保存' })).toBeVisible()
  await page.getByRole('link', { name: '返回考试与参考' }).click()
  await page.getByRole('link', { name: `${id} 继续模拟考`, exact: true }).click()
  await expect(writing).toHaveValue('Un récit entièrement inventé pour ce test.')
  await capture(page, 'writing')
  await keyboardClick(page, '交本项')
  await keyboardClick(page, '开始口语')
  await expect(page.getByRole('heading', { name: '口语准备' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '口语考试' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('button', { name: '开始录音', exact: true })).toBeVisible()
  await capture(page, 'oral')
  // Recording is optional; no microphone or transcription request is needed.
  await keyboardClick(page, '交本项')
  await expect(page.getByRole('heading', { name: '模拟考结果 · 待自评' })).toBeVisible()
  await gradeSection(page, '听力', ['5'])
  await gradeSection(page, '阅读', ['5'])
  await gradeSection(page, '写作', ['10', '15'])
  await gradeSection(page, '口语', ['10', '15'])
  await expect(page.getByRole('heading', { name: '模拟考结果 · 通过' })).toBeVisible()
  const result = await read()
  expect(result.passed).toBe(true); expect(result.total).toBe(65); expect(result.pause.count).toBe(1)
  await expect(page.getByText(/暂停 1 次，共/)).toBeVisible()
  await capture(page, 'result')
  await page.reload(); await expect(page.getByRole('heading', { name: '模拟考结果 · 通过' })).toBeVisible()
  await page.getByRole('link', { name: '返回考试与参考' }).click()
  await expect(page.getByText(/模拟考 1 套 · 最好 65\/100/)).toBeVisible()
  await expect(page.getByRole('link', { name: '上次模拟考 65/100 · 通过' })).toBeVisible()
  await capture(page, 'catalogue')
  const catalogue = await page.request.get('/api/exams').then((r) => r.json() as Promise<ExamCatalogue>)
  expect(catalogue.levels?.A1).toMatchObject({ completed: 1, bestTotal: 65 })
  // UI v7 replaced 我的's 学习统计 column (with the level line) by the progress overview; the same
  // level line is checked on 考试样题 above.
  await page.goto('/#/me'); await expect(page.getByRole('tablist', { name: '记录分类' })).toBeVisible()
  expect(errors).toEqual([])
})
