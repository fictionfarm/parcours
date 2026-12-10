import { waitForSidebarSettled } from './support/shell'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { emptyRecords } from '../../src/learn/mainlineFixture'
import { qa16Exam, qa16Mock, qa16Result, qa16Start } from '../fixtures/qa16-exam'
import { mockMainline } from './support/mainline'

async function fixture(page: Page, response = 'none') {
  let submissions = 0
  const records = emptyRecords()
  // No AI calls, trial profile or private documents; all exam payloads are authored.
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: '自编夹具未配置此接口' } }))
  await mockMainline(page, records, { level: 'A1' })
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  await page.route('**/api/learn/examples/daily', (route) => route.fulfill({ json: [] }))
  await page.route(`**/api/exams/${qa16Exam.id}`, (route) => route.fulfill({ json: qa16Exam }))
  await page.route('**/api/exams', (route) => route.fulfill({ json: { exams: [qa16Exam], results: { [qa16Exam.id]: { co: { last: { activityId: qa16Start.activityId, score: 5, total: 25, complete: true, at: qa16Start.at }, best: null, active: null, changed: true, oldCount: 3 } } } } }))
  await page.route('**/api/learn/exams/result?*', (route) => route.fulfill({ json: { started: qa16Start, submitted: false } }))
  await page.route('**/api/learn/exams/submit', (route) => {
    submissions++
    const body = route.request().postDataJSON() as { answers: Record<string, string> }
    return route.fulfill({ json: qa16Result(body.answers['match-one'] ?? '') })
  })
  await page.route('**/api/learn/exams/mock?*', (route) => route.fulfill({ json: qa16Mock(response) }))
  return () => submissions
}
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 100 && !await target.evaluate((e) => e === document.activeElement); i++) await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) for (const collapsed of [false, true]) {
  test(`QA16 键盘交卷、原地确认、结果、旧记录与截图 ${viewport.width} ${collapsed ? '收起' : '展开'}`, async ({ page }, info) => {
    // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
    const submissions = await fixture(page)
    await page.goto(`/#/exams/${qa16Exam.id}/co?activity=${qa16Start.activityId}`)
    const card = page.locator('#exam5-answers'), matching = card.getByRole('combobox', { name: /^练习 1 第 1 题/u })
    await expect(card).toBeVisible(); await expect(card.locator('form')).toHaveCount(0)
    await card.dispatchEvent('submit')
    await tabTo(page, matching); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
    expect(submissions()).toBe(0)
    await expect(page.getByRole('heading', { name: '听力作答' })).toBeVisible()
    const choice = page.getByRole('group', { name: '练习 1 第 2 题', exact: true })
    await expect(choice.getByRole('button')).toHaveText(['A', 'B'])
    await tabTo(page, choice.getByRole('button', { name: 'B', exact: true })); await page.keyboard.press('Space')
    await tabTo(page, card.getByRole('textbox', { name: /^练习 1 第 4 题/u }))
    await page.keyboard.type('Une lune inventee.'); await page.keyboard.press('Enter'); await page.keyboard.type('Un autre astre.')
    await expect(card.getByRole('textbox', { name: /^练习 1 第 4 题/u })).toHaveValue('Une lune inventee.\nUn autre astre.')
    expect(submissions()).toBe(0)
    await tabTo(page, page.getByRole('button', { name: '交卷', exact: true })); await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '继续作答' })).toBeFocused()
    await expect(page.getByRole('group', { name: '交卷确认' })).toBeVisible()
    await expect(page.getByRole('main')).toBeVisible()
    await waitForSidebarSettled(page, collapsed)
    expect(await page.getByRole('main').evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
    await page.screenshot({ path: info.outputPath('confirmation.png') })
    await page.keyboard.press('Enter'); expect(submissions()).toBe(0)
    await expect(page.getByRole('group', { name: '交卷确认' })).toHaveCount(0)
    await tabTo(page, page.getByRole('button', { name: '交卷', exact: true })); await page.keyboard.press('Enter')
    await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: '仍然交卷' })).toBeFocused(); await page.keyboard.press('Space')
    await expect(page.getByRole('heading', { name: '听力结果' })).toBeFocused(); expect(submissions()).toBe(1)
    await expect(page.getByText('这一项不对应任何情境 · 不计分')).toBeVisible()
    await expect(page.locator('.exam6-card')).not.toContainText(/xxx|0\s*\/\s*0/u)
    await waitForSidebarSettled(page)
    await page.screenshot({ path: info.outputPath('result.png') })
    await tabTo(page, page.getByRole('link', { name: '返回考试与参考' })); await page.keyboard.press('Enter')
    // v7 考试样题: the four parts are one table; the old-record note sits in the 听力 row, after its last result.
    const listening = page.getByRole('region', { name: '样题详情' }).getByRole('row', { name: /^听力/ })
    const old = listening.getByText('另 3 次旧记录', { exact: true })
    await expect(old).toBeVisible()
    await expect(old).toHaveAttribute('title', '样题更新前的记录，没有计入成绩')
    expect(await old.evaluate((e) => e.parentElement?.lastElementChild === e)).toBe(true)
    await expect(page.getByText(/次旧记录/)).toHaveCount(1)
    await waitForSidebarSettled(page)
    await page.screenshot({ path: info.outputPath('history.png') })
  })
}
test('QA16 全部答完无需确认，交卷按钮回车直接提交', async ({ page }) => {
  const submissions = await fixture(page)
  await page.addInitScript(({ id, answers }) => sessionStorage.setItem(`exam6:${id}`, JSON.stringify(answers)), { id: qa16Start.activityId, answers: { 'match-one': 'none', 'choice-two': 'A', 'reason-three': 'true\n', 'open-four': 'Une comète inventée.' } })
  await page.goto(`/#/exams/${qa16Exam.id}/co?activity=${qa16Start.activityId}`)
  await expect(page.locator('#exam5-answers')).toBeVisible()
  await tabTo(page, page.getByRole('button', { name: '交卷', exact: true })); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '听力结果' })).toBeVisible()
  expect(submissions()).toBe(1); await expect(page.getByRole('group', { name: '交卷确认' })).toHaveCount(0)
})
for (const response of ['none', '2']) test(`QA16 模拟考干扰项结果 ${response}`, async ({ page }) => {
  await fixture(page, response)
  await page.goto(`/#/exams/${qa16Exam.id}/mock?mock=qa16-authored`)
  await expect(page.getByText(response === 'none' ? '判断正确' : '你选了情境 2，这一项不对应任何情境')).toBeVisible()
  await expect(page.getByText('官方答案：不对应任何情境')).toBeVisible()
  await expect(page.locator('.exam6-card')).not.toContainText(/xxx|0\s*\/\s*0/u)
})
