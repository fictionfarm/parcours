import { waitForSidebarSettled } from './support/shell'
import { openPlayerControls } from './support/player'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { ExamCatalogue, ExamResult } from '../../src/v3/exams/types'

const id = 'delf-a1-sujet-fixture-tp'
const errorsByPage = new WeakMap<Page, string[]>()
// Existing suites use distinct textbook fixture shapes. The dedicated runner
// enables this suite only when its authored exam has actually been imported.
test.skip(process.env.PARCOURS_EXAM_FIXTURE !== '1', '用 scripts/content/exams/run-e2e.sh 生成自编样题后运行')

async function captures(page: Page, name: string) {
  const root = process.env.PARCOURS_EXAM_SCREENSHOTS ?? 'tmp/phase6a/screenshots'
  mkdirSync(root, { recursive: true })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport)
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await toggle.isVisible()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      expect(await page.getByRole('main').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
      await expect(page.locator('vite-error-overlay')).toHaveCount(0)
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(root, `${name}-${viewport.width}-${collapsed ? 'collapsed' : 'open'}.png`) })
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
    }
  }
}
/** 考试样题 (UI v7): the index lists the papers; only the selected one's sections are links in the detail. */
async function selectPaper(page: Page, examId: string) {
  const index = page.getByRole('navigation', { name: '样题列表' }).getByRole('button')
  const marker = page.getByRole('region', { name: '样题详情' }).getByRole('link', { name: new RegExp(`^${examId} `, 'u') }).first()
  await expect(index.first()).toBeVisible()
  for (const row of await index.all()) {
    if (await marker.isVisible()) break
    await row.focus(); await page.keyboard.press('Enter')
  }
  await expect(marker).toBeVisible()
}
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  errorsByPage.set(page, errors)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route('**/api/**', async (route) => {
    if (/\/api\/(?:ai|translate|reading\/explain|speaking|transcription|listening\/questions|codex)(?:\/|\?|$)/u.test(route.request().url())) {
      errors.push(`考试夹具禁止模型请求：${new URL(route.request().url()).pathname}`)
      await route.fulfill({ status: 503, json: { error: '自编夹具禁止调用模型' } })
    } else await route.continue()
  })
})
test.afterEach(({ page }) => { expect(errorsByPage.get(page) ?? []).toEqual([]) })

for (const [code, name] of [['co', '听力'], ['ce', '阅读']] as const) {
  test(`阶段 6a 样题：练习 → A1 ${name} → 官方判分 → 自评 → 重开与列表成绩`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.goto('/#/practice')
    // UI v7: 考试样题 is in the sidebar's 工具 group (工具 itself no longer links it); level is a segmented control.
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '考试样题', exact: true }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '考试样题' })).toBeVisible()
    const a1 = page.getByRole('radiogroup', { name: '等级' }).getByRole('radio', { name: 'A1', exact: true })
    await a1.click(); await expect(a1).toHaveAttribute('aria-checked', 'true')
    await selectPaper(page, id)
    await page.getByRole('link', { name: `${id} ${name}练习`, exact: true }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: `${name}作答` })).toBeVisible()
    await expect(page.getByRole('tab', { name: '听力原文', exact: true })).toHaveCount(0)
    await expect(page.getByRole('img', { name: /考生册/ })).toBeVisible()
    await expect.poll(() => page.getByRole('img', { name: /考生册/ }).evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await page.getByRole('button', { name: '放大原页' }).click()
    await page.getByLabel('原页图片，可滚动查看').focus(); await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '放大原页' })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('checkbox', { name: '显示计时（到时不强制交卷）' }).check()
    await page.getByRole('button', { name: '开始答题', exact: true }).focus(); await page.keyboard.press('Enter')
    // The preview already has a heading called 答题卡. Wait for the started form
    // and its focus handoff before touching the player, which reloads on start.
    const answers = page.locator('#exam5-answers')
    await expect(answers).toBeVisible()
    await expect(answers.getByRole('button').first()).toBeFocused()
    if (code === 'co') {
      const play = page.locator('#global-play')
      await expect(play).toBeEnabled()
      await openPlayerControls(page)
      await expect(page.getByRole('slider', { name: '播放进度' })).toBeEnabled()
      await play.focus(); await expect(play).toBeFocused(); await page.keyboard.press('Enter')
      await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
    }
    const first = page.getByRole('group', { name: '练习 1 第 1 题', exact: true })
    await first.getByRole('button', { name: 'A', exact: true }).focus(); await page.keyboard.press('Enter')
    await page.getByRole('group', { name: '练习 1 第 2 题', exact: true }).getByRole('button', { name: 'C', exact: true }).click() // Deliberately wrong.
    await page.getByRole('group', { name: '练习 1 第 3 题', exact: true }).getByRole('button', { name: '是 / Vrai', exact: true }).click()
    await page.getByRole('textbox', { name: '练习 1 第 4 题', exact: true }).fill('Je voudrais ce carnet.')
    await page.getByRole('combobox', { name: '练习 2 第 A 题', exact: true }).selectOption('2')
    await page.getByRole('combobox', { name: '练习 2 第 B 题', exact: true }).selectOption('1')
    await page.getByRole('combobox', { name: '练习 2 第 C 题', exact: true }).selectOption('none')
    await expect(first.getByRole('button', { name: 'B', exact: true })).toBeVisible()
    const matching = page.getByRole('region', { name: '练习 2', exact: true })
    await expect(matching.locator('.exam6-answer .note3')).toHaveCount(0)
    await expect(matching.getByText('0 分', { exact: true })).toHaveCount(0)
    await captures(page, `${code}-answering`)
    await page.reload()
    await expect(first.getByRole('button', { name: 'A', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('textbox', { name: '练习 1 第 4 题', exact: true })).toHaveValue('Je voudrais ce carnet.')
    await page.getByRole('button', { name: '交卷', exact: true }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '得分 16/25 · 待自评' })).toBeVisible()
    await expect(page.getByText('错误 · 0/4 分', { exact: true })).toBeVisible()
    if (code === 'co') {
      await page.getByRole('tab', { name: '听力原文', exact: true }).click()
      await expect(page.getByRole('img', { name: /听力原文/ })).toBeVisible()
      const expand = page.getByRole('button', { name: '展开左栏' }); if (await expand.isVisible()) await expand.click()
      await waitForSidebarSettled(page, false)
      await page.locator('#global-play').click()
      await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
    }
    await page.getByRole('combobox', { name: '练习 1 第 4 题自评分', exact: true }).selectOption('4.5')
    await expect(page.getByRole('heading', { name: '得分 20.5/25', exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: '练习 1 第 4 题自评分', exact: true }).selectOption('5')
    await expect(page.getByRole('heading', { name: '得分 21/25', exact: true })).toBeVisible()
    const activity = new URLSearchParams(page.url().split('?')[1]).get('activity')!
    const response = await page.request.get(`/api/learn/exams/result?activity=${encodeURIComponent(activity)}`)
    const result = await response.json() as ExamResult
    expect(result).toMatchObject({ submitted: true, score: 21, manual: 5, complete: true })
    await page.reload()
    await expect(page.getByRole('heading', { name: '得分 21/25', exact: true })).toBeVisible()
    await captures(page, `${code}-result`)
    await page.getByRole('link', { name: '返回考试与参考' }).click()
    await expect(page.getByText('上次 21/25').first()).toBeVisible()
    const catalogue = await page.request.get('/api/exams').then((r) => r.json() as Promise<ExamCatalogue>)
    expect(catalogue.results[id][code]).toMatchObject({ last: { score: 21 }, best: { score: 21 } })
  })
}

test('阶段 6a 样题：写作口语保留原页与评分表并开放分项入口', async ({ page }) => {
  for (const [code, name] of [['pe', '写作'], ['po', '口语']]) {
    await page.goto(`/#/exams/${id}/${code}`)
    await expect(page.getByRole('heading', { name: `${name}练习` })).toBeVisible()
    await expect(page.getByRole('button', { name: `开始${name}练习`, exact: true })).toBeVisible()
    await page.getByRole('tab', { name: '评分表', exact: true }).click()
    await expect(page.getByRole('img', { name: /评分表/ })).toBeVisible()
  }
})

test('阶段 6a 样题：计时到期仅提示，不强制交卷', async ({ page }) => {
  await page.clock.install()
  await page.goto(`/#/exams/${id}/ce`)
  await page.getByRole('checkbox', { name: '显示计时（到时不强制交卷）' }).check()
  await page.getByRole('button', { name: '开始答题', exact: true }).click()
  await expect(page.getByRole('heading', { name: '答题卡', exact: true })).toBeVisible()
  // The fixture states an A1-plausible 30 minutes; the importer drops implausible durations.
  await page.clock.fastForward(30 * 60_000 + 1_000)
  await expect(page.getByRole('status').filter({ hasText: '官方时长已到' })).toBeVisible()
  await expect(page.getByRole('button', { name: '交卷', exact: true })).toBeEnabled()
  const activity = new URLSearchParams(page.url().split('?')[1]).get('activity')!
  const result = await page.request.get(`/api/learn/exams/result?activity=${encodeURIComponent(activity)}`).then((r) => r.json() as Promise<ExamResult>)
  expect(result.submitted).toBe(false)
})


test('阶段 6a 审核：练习分别判分、官方答案完整保留、定位原页与独立滚动、列表分组', async ({ page }) => {
  test.setTimeout(90_000)
  const mixedId = 'delf-a1-sujet-mixed-tp'
  await page.goto('/#/exams?level=A1')
  await expect(page.getByRole('heading', { name: '考试样题', exact: true })).toBeVisible()
  // UI v7: 样题 / 评分表与口试 is a segmented control (one Tab stop, arrow keys switch).
  const kinds = page.getByRole('radiogroup', { name: '分类' })
  await expect(kinds.getByRole('radio', { name: '样题', exact: true })).toHaveAttribute('aria-checked', 'true')
  // The internal id is no longer shown; the detail's links still name the paper for assistive tech.
  await expect(page.getByRole('link', { name: /^delf-a1-grilles-fixture / })).toHaveCount(0)
  await kinds.getByRole('radio', { name: '样题', exact: true }).focus(); await page.keyboard.press('ArrowRight')
  await expect(kinds.getByRole('radio', { name: '评分表与口试', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('link', { name: /^delf-a1-grilles-fixture / })).toHaveCount(1)
  await expect(page.getByText('delf-a1-grilles-fixture', { exact: true })).toHaveCount(0)
  // The grading sheet offers its one section, now a row of the detail's table.
  await expect(page.getByRole('region', { name: '样题详情' }).locator('.rd-cell-actions a')).toHaveCount(1)
  await captures(page, 'review-list')
  await kinds.getByRole('radio', { name: '样题', exact: true }).click()
  // All three authored papers are in the index, which scrolls instead of paging (no pager in v7).
  const papers = page.getByRole('navigation', { name: '样题列表' })
  await expect(papers.getByRole('button')).toHaveCount(3)
  await expect(page.getByRole('navigation', { name: '分页', exact: true })).toHaveCount(0)
  await selectPaper(page, mixedId)
  const mixed = page.getByRole('region', { name: '样题详情' }).getByRole('link', { name: `${mixedId} 听力练习`, exact: true })
  await expect(mixed).toHaveAttribute('href', `#/exams/${mixedId}/co`)
  await mixed.focus(); await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '开始答题', exact: true }).click()
  const first = page.getByRole('group', { name: '练习 1 第 1 题', exact: true })
  await first.getByRole('button', { name: 'A', exact: true }).click()
  await page.getByRole('group', { name: '练习 1 第 2 题', exact: true }).getByRole('button', { name: 'B', exact: true }).click()
  await page.getByRole('group', { name: '练习 1 第 3 题', exact: true }).getByRole('button', { name: '是 / Vrai', exact: true }).click()
  await page.getByRole('button', { name: '练习 2 · 10 分', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('img', { name: /考生册.*第 2 页/ })).toBeVisible()
  const card = page.getByRole('region', { name: '答题卡', exact: true })
  const reader = page.locator('.exam6-reader')
  const before = await reader.boundingBox()
  await card.evaluate((e) => { e.scrollTop = e.scrollHeight })
  await expect.poll(() => card.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  const after = await reader.boundingBox()
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2)
  await expect(page.getByRole('img', { name: /考生册/ })).toBeInViewport()
  await page.setViewportSize({ width: 1040, height: 700 })
  const expand = page.getByRole('button', { name: '展开左栏' }); if (await expand.isVisible()) await expand.click()
  await waitForSidebarSettled(page, false)
  await expect(page.getByRole('img', { name: /考生册/ })).toBeVisible()
  const readerBox = (await reader.boundingBox())!, cardBox = (await card.boundingBox())!
  expect(cardBox.x).toBeGreaterThan(readerBox.x)
  expect(Math.abs(readerBox.y - cardBox.y)).toBeLessThan(2)
  expect(await page.getByRole('main').evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true)
  await captures(page, 'review-mixed-answering')
  await page.getByRole('button', { name: '交卷', exact: true }).click()
  await expect(page.getByRole('button', { name: '继续作答' })).toBeFocused()
  await page.getByRole('button', { name: '仍然交卷' }).click()
  await expect(page.getByRole('heading', { name: '得分 10/25 · 待自评' })).toBeVisible()
  await expect(card.locator('.exam6-answer')).toHaveCount(8)
  for (const reference of [/situation\s+2/u, /situation\s+1/u, '官方答案：不对应任何情境']) await expect(card.getByText(reference, { exact: false }).first()).toBeVisible()
  await expect(card).not.toContainText(/xxx|0\s*\/\s*0/u)
  await expect(card.getByRole('combobox')).toHaveCount(2)
  await page.getByRole('combobox', { name: '练习 1 第 4 题自评分', exact: true }).selectOption('5')
  await page.getByRole('combobox', { name: '练习 2 第 整组 题自评分', exact: true }).selectOption('10')
  await expect(page.getByRole('heading', { name: '得分 25/25', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: '得分 25/25', exact: true })).toBeVisible()
  await captures(page, 'review-mixed-result')
})
