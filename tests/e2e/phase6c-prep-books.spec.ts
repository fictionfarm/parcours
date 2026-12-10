import { waitForSidebarSettled } from './support/shell'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { ExamCatalogue, ExamResult } from '../../src/v3/exams/types'

const id = 'abc-delf-b2-co-part-1'
const title = 'ABC DELF B2 · 听力 · 第 I 部分'
test.skip(process.env.PARCOURS_PREP_FIXTURE !== '1', '用 scripts/content/books/prep/run-e2e.sh 创建自编夹具')
async function tabTo(page: Page, target: Locator) {
  for (let n = 0; n < 120; n++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘 Tab 无法抵达目标')
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function capture(page: Page, name: string) {
  const root = process.env.PARCOURS_PREP_SCREENSHOTS!
  mkdirSync(root, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await toggle.isVisible()) await activate(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      expect(await page.getByRole('main').evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(root, `${name}-${width}-${collapsed ? 'collapsed' : 'open'}.png`) })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const expand = page.getByRole('button', { name: '展开左栏' }); if (await expand.isVisible()) await activate(page, expand)
  await waitForSidebarSettled(page, false)
}
test('阶段 6c：备考书听力、多选、键盘交卷与自评、原页原文、重开记录，排除模拟考和成绩', async ({ page }) => {
  test.setTimeout(180_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/#/exams?level=B2')
  // UI v7: the kind of paper is a segmented control (one Tab stop, arrow keys switch).
  const group = page.getByRole('radiogroup', { name: '分类' })
  await tabTo(page, group.getByRole('radio', { name: '样题', exact: true })); await page.keyboard.press('ArrowRight')
  await expect(group.getByRole('radio', { name: '备考书', exact: true })).toHaveAttribute('aria-checked', 'true')
  // The count above the list is gone; the index itself holds the one prep-book exercise.
  await expect(page.getByRole('navigation', { name: '样题列表' }).getByRole('button')).toHaveCount(1)
  await expect(page.getByRole('link', { name: /模拟考/ })).toHaveCount(0)
  await expect(page.getByText('还没做过模拟考', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'B2 成绩', exact: true })).toHaveCount(0)
  await expect(page.getByText('活动 5、8–11', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('听力 · 听力')
  await capture(page, 'catalogue')
  await activate(page, page.getByRole('link', { name: `${id} 听力练习`, exact: true }))
  await expect(page.getByRole('heading', { name: '听力作答' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '听力原文' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '官方答案页' })).toHaveCount(0)
  await activate(page, page.getByRole('button', { name: '开始答题', exact: true }))
  await tabTo(page, page.getByRole('textbox', { name: '活动 5 · 整组', exact: true })); await page.keyboard.type('Trois objets inventes.')
  const multiple = page.getByRole('group', { name: '活动 8 第 1 题 · 可多选', exact: true })
  await tabTo(page, multiple.getByRole('button', { name: 'B', exact: true })); await page.keyboard.press(' ')
  await tabTo(page, multiple.getByRole('button', { name: 'A', exact: true })); await page.keyboard.press('Enter')
  await expect(multiple.getByRole('button', { name: 'A', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(multiple.getByRole('button', { name: 'B', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await activate(page, page.getByRole('group', { name: '活动 8 第 2 题', exact: true }).getByRole('button', { name: 'On ne sait pas', exact: true }))
  await tabTo(page, page.getByRole('textbox', { name: '理由', exact: true })); await page.keyboard.type('Une raison inventee.')
  await expect(page.getByText('判断与理由按官方规则一起自评', { exact: true })).toBeVisible()
  await tabTo(page, page.getByRole('textbox', { name: '活动 8 第 3 题', exact: true })); await page.keyboard.type('Un ballon invente.')
  await activate(page, page.getByRole('button', { name: '活动 9 · 1 分', exact: true }))
  await expect(page.getByRole('img', { name: /考生册.*第 2 页/ })).toBeVisible()
  await activate(page, page.getByRole('group', { name: '活动 9 第 1 题', exact: true }).getByRole('button', { name: 'A', exact: true }))
  for (const activity of ['10', '11']) await activate(page, page.getByRole('group', { name: `活动 ${activity} 第 1 题`, exact: true }).getByRole('button', { name: 'A', exact: true }))
  await capture(page, 'answers')
  await activate(page, page.locator('#global-play'))
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible()
  await activate(page, page.getByRole('button', { name: '交卷', exact: true }))
  await expect(page.getByRole('heading', { name: '听力结果' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '得分 4/9 · 待自评', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '活动 5 · 整组 · 3 分', exact: true })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('第 整组 题')
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible()
  const self = page.getByRole('combobox', { name: '活动 8 第 3 题自评分', exact: true })
  // macOS opens a native select's menu on arrow keys; keyboard reach is checked, the value is set like the 6a tests.
  await tabTo(page, self); await self.selectOption('0')
  await expect(self).toHaveValue('0'); await expect(self).toBeEnabled()
  await self.selectOption('0.5'); await expect(self).toHaveValue('0.5')
  const judgement = page.getByRole('combobox', { name: '活动 8 第 2 题自评分', exact: true })
  await tabTo(page, judgement); await judgement.selectOption('1'); await expect(judgement).toBeEnabled()
  const grouped = page.getByRole('combobox', { name: '活动 5 整组自评分', exact: true })
  await tabTo(page, grouped); await grouped.selectOption('2.5')
  await expect(page.getByRole('heading', { name: '得分 8/9', exact: true })).toBeVisible()
  await capture(page, 'result')
  await tabTo(page, page.getByRole('tab', { name: '考生册', exact: true })); await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('img', { name: /官方答案页/ })).toBeVisible(); await capture(page, 'answer-page')
  await tabTo(page, page.getByRole('tab', { name: '官方答案页', exact: true })); await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('img', { name: /听力原文/ })).toBeVisible()
  await activate(page, page.locator('.prep6-transcripts summary'))
  await expect(page.locator('.prep6-transcripts')).toHaveAttribute('open', '')
  await capture(page, 'transcript')
  const activity = new URLSearchParams(page.url().split('?')[1]).get('activity')!
  const result = await page.request.get(`/api/learn/exams/result?activity=${encodeURIComponent(activity)}`).then((r) => r.json() as Promise<ExamResult>)
  expect(result.submitted).toBe(true)
  if (result.submitted) {
    expect(result.items.find((item) => item.exercise === '8' && item.number === '1')?.response).toBe('A,B')
    expect(result.items.find((item) => item.exercise === '8' && item.number === '2')).toMatchObject({ response: 'On ne sait pas\nUne raison inventee.', auto: false, awarded: 1 })
    expect(result.score).toBe(8); expect(result.transcripts).toHaveLength(1)
  }
  await page.reload(); await expect(page.getByRole('heading', { name: '得分 8/9', exact: true })).toBeVisible()
  await activate(page, page.getByRole('link', { name: '返回考试与参考', exact: true }))
  await expect(page.getByText('最好 8/9', { exact: true })).toBeVisible()
  const catalogue = await page.request.get('/api/exams').then((r) => r.json() as Promise<ExamCatalogue>)
  expect(catalogue.levels).toEqual({}); expect(catalogue.mocks).toEqual({})
  expect(catalogue.exams[0].sections.co.audio[0].exercises).toEqual(['5', '8', '9', '10', '11'])
  await expect(page.getByRole('region', { name: '游戏窗口' })).toHaveCount(0)
  const forbidden = await page.request.post('/api/learn/exams/mock-start', { data: { mockId: 'forbidden-prep', sourceRef: catalogue.exams[0].sourceRef } })
  expect(forbidden.ok()).toBe(false)
  // UI v7 replaced 我的's 学习统计 column (with its 备考书练习 scores) by the progress overview; the
  // score stays on 考试样题 (「最好 8/9」 above). 我的 is still checked for layout and axe.
  await activate(page, page.getByRole('link', { name: '我的', exact: true }))
  await expect(page.getByRole('tablist', { name: '记录分类' })).toBeVisible()
  await capture(page, 'me')
  expect(errors).toEqual([])
})
