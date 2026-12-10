import { waitForSidebarSettled } from './support/shell'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { synthesisArticleId, taskFixtureDraft } from '../../scripts/phase10b/fixture.mjs'
import type { TaskEvent } from '../../src/v3/tasks/types'

test.skip(!process.env.PARCOURS_PHASE10B_ROOT, '通过 scripts/phase10b/run-e2e.sh 运行自编夹具')
const evidence = process.env.PARCOURS_TASK_EVIDENCE ?? '', learn = process.env.PARCOURS_PHASE10B_LEARN ?? ''
const calls = () => { try { return readFileSync(join(evidence, 'model-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length } catch { return 0 } }
const events = () => readFileSync(join(learn, 'tasks.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as TaskEvent)
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 240; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
async function press(page: Page, target: Locator) {
  await tabTo(page, target); await page.keyboard.press('Enter')
}
async function key(page: Page, name: string, role: 'button' | 'link' = 'button') {
  await press(page, page.getByRole(role, { name, exact: true }))
}
async function type(page: Page, target: Locator, text: string) {
  await tabTo(page, target); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.insertText(text)
}
async function capture(page: Page, name: string, focus?: Locator) {
  mkdirSync(evidence, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: toggle, exact: true }).isVisible()) await key(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      if (focus) await tabTo(page, focus)
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await page.locator('.rd-split').evaluate((el) => {
        const box = el.getBoundingClientRect(); return box.bottom <= innerHeight && box.right <= innerWidth
      })).toBe(true)
      for (const name of await page.locator('.tasks10-rung-name').all()) expect(await name.evaluate((el) => el.getBoundingClientRect().height < 40)).toBe(true)
      expect(await page.locator('.main3').evaluate((el) => {
        const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
        return rgb.length === 3 && rgb.every((v) => v > 180)
      })).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      const suffix = `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}`
      writeFileSync(join(evidence, `${suffix}-axe.json`), JSON.stringify(audit.violations, null, 2))
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(evidence, `${suffix}.png`) })
    }
  }
}
async function answerRound(page: Page, scope: Locator) {
  const button = (name: string) => scope.getByRole('button', { name, exact: true })
  await press(page, button('开始出题'))
  await expect(scope.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
  // All wrong is deliberate: synthesis requires every answer, not 80%.
  for (let i = 0; i < 5; i++) {
    await tabTo(page, scope.getByRole('radio').first()); await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown')
    await press(page, button('确认答案')); await press(page, button('下一题'))
  }
  await type(page, scope.getByRole('textbox', { name: '你的改写' }), 'Paul a beau travailler une heure, il ne termine pas.')
  await press(page, button('看参考答案')); await press(page, button('自评需再练')); await press(page, button('查看小结'))
  await expect(scope.getByText('自动判分 0 / 5 题答对。')).toBeVisible()
}

test('阶段 10b 全键盘：两份材料全部作答、综合批改、记录和 C1 长文', async ({ page }) => {
  test.setTimeout(240_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain|listening)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '仅阶段 10b 自编模型可用' } }))
  const initial = calls()
  // 今天 (UI v7) has no 「有新的阶段任务可做」 notice any more. Its 「还想学」 widgets are not opened here:
  // the 电影手册 widget asks for the daily article, which the server records as opened and so takes
  // out of the C1 selection below (see phase10a for the 任务 widget).
  // The task fixture's units have no exercises or input, so each is 不适用 and the mainline is done (qa #19).
  await page.goto('/#/')
  await expect(page.getByText('主线教材已完成。')).toBeVisible()
  await page.goto('/#/tasks?ladder=latelier-a1:3&rung=5')
  await expect(page.getByRole('heading', { name: '第 5 级 · 综合', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '你的稿子', exact: true })).toHaveCount(0)
  expect(calls()).toBe(initial)
  await expect(page.getByRole('region', { name: '材料一', exact: true }).getByRole('link', { name: '打开材料' })).toHaveAttribute('href', /textbooks\/latelier-a1\/14/u)
  await capture(page, 'synthesis-before')
  await key(page, '材料一 · 出题练习')
  expect(calls()).toBe(initial)
  await answerRound(page, page.getByRole('region', { name: '材料一出题练习' }))
  await expect(page.getByRole('textbox', { name: '你的稿子', exact: true })).toHaveCount(0)
  await key(page, '材料二 · 出题练习')
  await answerRound(page, page.getByRole('region', { name: '材料二出题练习' }))
  await expect(page.getByRole('textbox', { name: '你的稿子', exact: true })).toBeVisible()
  expect(calls() - initial).toBe(6)
  const answered = events().filter((e) => e.type === 'answered' && e.rung === 5)
  expect(answered.filter((e) => e.type === 'answered' && e.materialIndex === 0)).toHaveLength(6)
  expect(answered.filter((e) => e.type === 'answered' && e.materialIndex === 1)).toHaveLength(6)
  await key(page, '材料二 · 出题练习')
  const draft = page.getByRole('textbox', { name: '你的稿子', exact: true })
  await type(page, draft, taskFixtureDraft)
  await capture(page, 'synthesis-writing', draft)
  expect(calls() - initial).toBe(6)
  await key(page, '请 AI 批改')
  const feedback = page.getByRole('region', { name: '任务批改结果' })
  await expect(feedback).toContainText('10 / 15')
  for (const [n, name] of [[1, '接受'], [2, '不接受']] as const) {
    const button = page.getByRole('group', { name: `第 ${n} 处修改` }).getByRole('button', { name, exact: true })
    await press(page, button); await expect(button).toHaveAttribute('aria-pressed', 'true')
  }
  await capture(page, 'synthesis-marked', feedback.getByRole('button', { name: '接受', exact: true }).first())
  expect(events().find((e) => e.type === 'completed' && e.rung === 5)).toMatchObject({ method: 'ai', score: 10, total: 15 })
  const count = calls(); await page.reload()
  await expect(draft).toHaveValue(taskFixtureDraft)
  await expect(feedback).toContainText('10 / 15')
  expect(calls()).toBe(count)
  await key(page, '任务记录', 'link')
  await expect(page.getByText('第 5 级 · 综合：已完成 · 1 天', { exact: true })).toBeVisible()
  await page.goto('/#/tasks?ladder=latelier-b2:3&rung=4')
  const levels = page.getByRole('combobox', { name: '等级' })
  await expect(levels.locator('option[value="C1"], option').filter({ hasText: /^C1$/u })).toHaveCount(1)
  await tabTo(page, levels); await levels.selectOption('C1')
  await expect(page.getByRole('heading', { name: 'C1 · 阶段 1', exact: true })).toBeVisible()
  // The page names the kind of material only (no issue or article codes); the record carries the id.
  await expect(page.locator('.tasks10-work')).toContainText('电影手册文章 · 打开材料')
  await expect(page.locator('.tasks10-work')).not.toContainText(synthesisArticleId)
  expect(events().find((e) => e.type === 'assigned' && e.ladderId === 'c1:1')).toMatchObject({ rung: 1, material: { kind: 'cahiers', id: synthesisArticleId } })
  expect(calls()).toBe(count)
  await capture(page, 'c1-stage-one')
  await key(page, '开始出题')
  await expect(page.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
  expect(calls() - count).toBe(3)
  await capture(page, 'c1-questions')
})
