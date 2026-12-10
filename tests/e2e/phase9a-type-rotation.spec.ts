import { waitForSidebarSettled } from './support/shell'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, type Page } from '@playwright/test'
import { fixtureIds, seedRotationLearning } from '../../scripts/phase9a/fixture.mjs'
import type { LearnRecords } from '../../src/v3/learn/types'
import { itemStates, localDate } from '../../src/v3/learn/schedule'

test.skip(!process.env.PARCOURS_PHASE9A_LEARN, '需要阶段 9a 的隔离内容库和学习目录')
const records = (page: Page) => page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
/** 今天 (UI v7): the four lines are tabs over one panel; choosing 语言聚焦 shows its due reviews and 开始. */
const focusTab = (page: Page) => page.getByRole('region', { name: '核心一局四条线' }).getByRole('tab', { name: /^语言聚焦/u })
const focusLine = (page: Page) => page.getByRole('region', { name: '核心一局四条线' }).getByRole('tabpanel', { name: /^语言聚焦/u })
async function openFocus(page: Page) {
  await focusTab(page).focus(); await page.keyboard.press('Enter')
  await expect(focusTab(page)).toHaveAttribute('aria-selected', 'true')
}
async function evidence(page: Page, name: string) {
  for (const [width, height] of [[1440, 900], [1040, 700]]) {
    await page.setViewportSize({ width, height })
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏', exact: true })
      if (await toggle.isVisible()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      await expect(page.locator('.main3')).toBeVisible()
      const fits = await page.locator('.main3').evaluate((element) => element.scrollHeight <= element.clientHeight + 1)
      expect(fits).toBe(true)
      expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: test.info().outputPath(`${name}-${width}x${height}-${collapsed ? 'collapsed' : 'expanded'}.png`) })
    }
  }
}
test('阶段 9a：到期选择题换填空，重载和跨午夜冻结，答对只延长原题间隔', async ({ page }) => {
  await seedRotationLearning(process.env.PARCOURS_PHASE9A_LEARN!)
  await page.goto('/#/')
  await openFocus(page)
  await expect(focusLine(page)).toContainText('到期复习 1 题（其中 1 题换了题型）')
  await expect(focusLine(page).getByRole('button', { name: '开始复习', exact: true })).toBeEnabled()
  const before = await records(page), session = before.mainline!.find((e) => e.type === 'session-started')!
  if (session.type !== 'session-started') throw new Error('缺少保存的题单')
  expect(session.tasks[1].reviewIds).toEqual([fixtureIds.y])
  expect(session.tasks[1].rotations?.[fixtureIds.y]).toMatchObject({ forItemId: fixtureIds.x, fromType: 'choice', toType: 'cloze' })
  await evidence(page, 'today')
  await focusLine(page).getByRole('button', { name: '开始复习', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('到期复习 · A1 · 换了题型（上次是选择题）', { exact: true })).toBeVisible()
  await expect(page.locator('.prompt3')).toContainText('Chaque matin, Nora')
  await page.reload()
  await expect(page.locator('.prompt3')).toContainText('Chaque matin, Nora')
  // Reload with the browser clock on the next local day; server still returns its frozen selection.
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1)
  await page.clock.setFixedTime(tomorrow)
  await page.reload()
  await expect(page.locator('.prompt3')).toContainText('Chaque matin, Nora')
  await evidence(page, 'rotated-review')
  const field = page.getByRole('textbox', { name: '填空', exact: true })
  await field.focus(); await page.keyboard.type('habite'); await page.keyboard.press('Enter')
  await expect(page.getByText('对了', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '下一题', exact: true })).toBeEnabled()
  const after = await records(page), actual = after.attempts.find((a) => a.itemId === fixtureIds.y)!
  expect(actual.rotation).toEqual({ forItemId: fixtureIds.x })
  expect(itemStates(after.attempts).get(fixtureIds.x)!.dueOn > localDate(actual.at)).toBe(true)
  expect(itemStates(after.attempts).has(fixtureIds.y)).toBe(false)
  await page.reload()
  expect((await records(page)).mainline!.find((e) => e.type === 'session-started')).toEqual(session)
})
test('阶段 9a：主题没有其他题型时原题出现', async ({ page }) => {
  await seedRotationLearning(process.env.PARCOURS_PHASE9A_LEARN!, 'same-type')
  await page.goto('/#/')
  await openFocus(page)
  await expect(focusLine(page)).toContainText('到期复习 1 题')
  await expect(focusLine(page)).not.toContainText('换了题型')
  await expect(focusLine(page).getByRole('button', { name: '开始复习', exact: true })).toBeEnabled()
  await focusLine(page).getByRole('button', { name: '开始复习', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByText('到期复习 · A1', { exact: true })).toBeVisible()
  await expect(page.locator('.prompt3')).toContainText('Hier, Nora')
  await expect(page.getByRole('group', { name: '选项', exact: true })).toBeVisible()
  await evidence(page, 'unchanged-review')
})
