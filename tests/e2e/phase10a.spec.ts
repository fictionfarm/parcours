import { waitForSidebarSettled } from './support/shell'
import { todayWidget } from './support/today'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { taskFixtureDraft, taskFixtureText } from '../../scripts/phase10a/fixture.mjs'
import type { TaskEvent } from '../../src/v3/tasks/types'

test.skip(!process.env.PARCOURS_PHASE10A_ROOT, '通过 scripts/phase10a/run-e2e.sh 运行自编夹具')
const evidence = process.env.PARCOURS_TASK_EVIDENCE ?? '', learn = process.env.PARCOURS_PHASE10A_LEARN ?? ''
const calls = () => { try { return readFileSync(join(evidence, 'model-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length } catch { return 0 } }
const events = () => readFileSync(join(learn, 'tasks.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as TaskEvent)
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 180; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
async function key(page: Page, name: string, role: 'button' | 'link' = 'button') {
  const target = page.getByRole(role, { name, exact: true })
  await tabTo(page, target); await page.keyboard.press('Enter')
}
async function type(page: Page, target: Locator, text: string) {
  await tabTo(page, target); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.insertText(text)
}
/** 今天 (UI v7) has no task notice and 工具 no task row: the 「还想学」 screen's 任务 widget shows the
 * current stage and rung and opens the ladder. */
const tasksWidget = (page: Page) => todayWidget(page, /^任务/u, async (target) => { await tabTo(page, target); await page.keyboard.press('Enter') })
async function capture(page: Page, name: string) {
  mkdirSync(evidence, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: toggle, exact: true }).isVisible()) await key(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      if (await page.locator('.rd-split').count()) expect(await page.locator('.rd-split').evaluate((el) => {
        const box = el.getBoundingClientRect(); return box.bottom <= innerHeight && box.right <= innerWidth
      })).toBe(true)
      expect(await page.locator('.main3').evaluate((el) => {
        const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
        return rgb.length === 3 && rgb.every((v) => v > 180)
      })).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      writeFileSync(join(evidence, `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}-axe.json`), JSON.stringify(audit.violations, null, 2))
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(evidence, `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}.png`) })
    }
  }
}

test('阶段 10a 全键盘：四级任务、持久化、自评与考试复用', async ({ page }) => {
  test.setTimeout(240_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Unrelated AI and personal-library endpoints fail closed, even if another page requests them.
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain|listening|library\/cahiers)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '仅阶段 10a 自编模型可用' } }))
  const initial = calls()
  const widget = await tasksWidget(page)
  await expect(widget).toContainText('A1 · 阶段 1')
  await expect(widget).toContainText('第 1 级')
  expect(calls()).toBe(initial)
  await tabTo(page, widget); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '第 1 级 · 读懂', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '开始出题', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '第 2 级 · 转述', exact: true })).toHaveCount(0)
  expect(calls()).toBe(initial)
  await capture(page, 'reading-before')
  await key(page, '开始出题')
  await expect(page.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
  expect(calls() - initial).toBe(3)
  for (let i = 0; i < 5; i++) {
    await tabTo(page, page.getByRole('radio').first()); await page.keyboard.press('Space')
    if (i === 1) await page.keyboard.press('ArrowDown')
    await key(page, '确认答案'); await key(page, '下一题')
  }
  await type(page, page.getByRole('textbox', { name: '你的改写' }), 'Paul a beau travailler une heure, il ne termine pas.')
  await key(page, '看参考答案'); await key(page, '自评已掌握'); await key(page, '查看小结')
  await expect(page.getByText('第 1 级已完成。', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: '第 2 级 · 转述', exact: true })).toBeVisible()
  expect(events().find((e) => e.type === 'completed' && e.rung === 1)).toMatchObject({ score: 4, total: 5, method: 'local' })
  await key(page, '第 2 级 · 转述')
  await key(page, '改成写的版本')
  await expect(page.getByRole('textbox', { name: '你的稿子', exact: true })).toBeVisible()
  expect(await page.locator('main').innerText()).not.toContain(taskFixtureText)
  await type(page, page.getByRole('textbox', { name: '你的稿子', exact: true }), taskFixtureText)
  await expect(page.getByText(/连续 8 词与材料重合，可试着换成自己的话/u)).toBeVisible()
  await type(page, page.getByRole('textbox', { name: '你的稿子', exact: true }), taskFixtureDraft)
  await expect(page.getByText('带着微笑：已找到')).toBeVisible()
  await expect(page.getByText('就在附近：已找到')).toBeVisible()
  expect(calls() - initial).toBe(3)
  await key(page, '请 AI 批改')
  await expect(page.getByRole('region', { name: '任务批改结果' })).toContainText('10 / 15')
  for (const [n, name] of [[1, '接受'], [2, '不接受']] as const) {
    const button = page.getByRole('group', { name: `第 ${n} 处修改` }).getByRole('button', { name, exact: true })
    await tabTo(page, button); await page.keyboard.press('Enter'); await expect(button).toHaveAttribute('aria-pressed', 'true')
  }
  await capture(page, 'retell-marked')
  const count = calls(); await page.reload()
  await expect(page.getByRole('textbox', { name: '你的稿子', exact: true })).toHaveValue(taskFixtureDraft)
  await expect(page.getByRole('group', { name: '第 1 处修改' }).getByRole('button', { name: '接受', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(calls()).toBe(count)
  await key(page, '第 3 级 · 仿写')
  await type(page, page.getByRole('textbox', { name: '你的稿子', exact: true }), taskFixtureDraft)
  await key(page, '按评分表自评')
  for (const [i, select] of (await page.locator('.tasks10-self select').all()).entries()) {
    // A closed <select> on macOS Chromium opens its native menu on arrow keys instead of changing value;
    // reach it by keyboard, then pick like the other specs do (phase6c-prep-books).
    await tabTo(page, select); await select.selectOption(i < 3 ? '3' : '0')
  }
  await key(page, '保存自评')
  await expect(page.getByRole('heading', { name: '第 3 级 · 仿写 · 已完成（自评）', exact: true })).toBeVisible()
  expect(calls()).toBe(count)
  await capture(page, 'imitation-self')
  await key(page, '任务记录', 'link')
  await expect(page.getByText('第 3 级 · 仿写：已完成 · 1 天 · 自评')).toBeVisible()
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=4')
  await key(page, '去做这一套')
  await expect(page.getByRole('timer')).toBeVisible()
  const fields = await page.locator('textarea').all()
  for (const field of fields) await type(page, field, taskFixtureDraft)
  await key(page, '交卷')
  await key(page, 'AI 估分')
  await expect(page.getByText('估分已保存。逐项确认后才计入成绩。')).toBeVisible()
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=4')
  await expect(page.getByRole('heading', { name: '第 4 级 · 独立 · 已完成', exact: true })).toBeVisible()
  expect(events().find((e) => e.type === 'completed' && e.rung === 4)).toMatchObject({ method: 'ai', score: 20, total: 25 })
  await capture(page, 'independent-complete')
  await expect(await tasksWidget(page)).toContainText('第 4 级 · 已完成')
})
