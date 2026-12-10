import { waitForSidebarSettled } from './support/shell'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { listeningQuestions, listeningText, taskFixtureDraft } from '../../scripts/phase10b2/fixture.mjs'
import type { TaskEvent } from '../../src/v3/tasks/types'

test.skip(!process.env.PARCOURS_PHASE10B2_ROOT, '通过 scripts/phase10b2/run-e2e.sh 运行隔离自编档案')
const root = process.env.PARCOURS_PHASE10B2_ROOT ?? ''
type ModelCall = { kind: string; payload?: { reference: { question: string; answer: string }[] } }
const rows = (file: string): ModelCall[] => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((s) => JSON.parse(s) as ModelCall) : []
const events = (profile: string): TaskEvent[] => JSON.parse(`[${readFileSync(join(root, profile, 'learn/tasks.jsonl'), 'utf8').trim().split('\n').join(',')}]`) as TaskEvent[]
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 240; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
async function key(page: Page, name: string, role: 'button' | 'link' = 'button') {
  await tabTo(page, page.getByRole(role, { name, exact: true })); await page.keyboard.press('Enter')
}
async function capture(page: Page, evidence: string, name: string) {
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: toggle, exact: true }).isVisible()) await key(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await page.locator('.rd-split').evaluate((el) => { const box = el.getBoundingClientRect(); return box.bottom <= innerHeight && box.right <= innerWidth })).toBe(true)
      expect(await page.locator('.main3').evaluate((el) => {
        const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
        return rgb.length === 3 && rgb.every((v) => v > 180)
      })).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      const stem = `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}`
      writeFileSync(join(evidence, `${stem}-axe.json`), JSON.stringify(audit.violations, null, 2))
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(evidence, `${stem}.png`) })
    }
  }
}

test('阶段 10b2：听力弱档案，复用盲听保存，再读取结果与转述批改', async ({ page }, info) => {
  test.skip(info.project.name !== 'weak', '另一份档案只验证不足和切换')
  test.setTimeout(240_000)
  const evidence = join(root, 'weak/evidence'), callsFile = join(evidence, 'model-calls.jsonl')
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '此夹具只用本机替身' } }))
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=1')
  await expect(page.getByTestId('task-line-reason')).toHaveText('这一级用听：近 14 天听力答对 50%（6 题），阅读 100%（6 题）')
  await expect(page.getByRole('heading', { name: '第 1 级 · 听懂', exact: true })).toBeVisible()
  const firstId = events('weak')[0].taskId
  expect(rows(callsFile)).toEqual([])
  await page.reload()
  await expect(page.getByTestId('task-line-reason')).toContainText('用听')
  expect(events('weak').filter((e) => e.type === 'assigned')).toHaveLength(1)
  await capture(page, evidence, 'listening-assigned')
  await expect(page.getByRole('link', { name: '去听这条音轨', exact: true })).toHaveAttribute('href', /#\/listening\?textbook=latelier-a1&media=audio-1$/u)
  await key(page, '去听这条音轨', 'link')
  await key(page, '出一组新题')
  await expect(page).toHaveURL(/listening\?textbook=latelier-a1&media=audio-1/u)
  await expect(page.getByRole('heading', { name: '第一遍', exact: true })).toBeVisible()
  await expect.poll(() => rows(callsFile).filter((r) => r.kind === 'listening-questions').length).toBe(1)
  if (await page.getByRole('button', { name: '展开左栏', exact: true }).isVisible()) await key(page, '展开左栏')
  await waitForSidebarSettled(page, false)
  await key(page, '播放第一遍')
  await expect(page.getByRole('button', { name: '听完了，开始复述', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await key(page, '跳过复述')
  for (const [i, q] of listeningQuestions.entries()) {
    if (q.kind === 'gist' || q.kind === 'discrimination') {
      await expect(page.locator('.listening3-options button').first()).toBeFocused()
      // Exactly four out of five comprehension questions correct.
      await page.keyboard.press(String((i === 0 ? (q.answer + 1) % 3 : q.answer) + 1)); await page.keyboard.press('Enter')
    } else {
      const field = page.getByRole('textbox', { name: `第 ${i + 1} 题填空` })
      await expect(field).toBeFocused(); await page.keyboard.insertText(q.answer); await page.keyboard.press('Enter')
    }
  }
  await key(page, '交卷，查看结果与原文')
  await expect(page.getByRole('button', { name: '完成', exact: true })).toBeEnabled()
  await key(page, '完成')
  // Navigate using the existing app links; no new listening-page controls are needed.
  // UI v7: 阶梯任务 sits in the sidebar's 我的 group (工具 no longer lists it).
  if (await page.getByRole('button', { name: '展开我的', exact: true }).isVisible()) await key(page, '展开我的')
  await key(page, '阶梯任务', 'link')
  await key(page, '读取听力结果')
  await expect(page.getByRole('heading', { name: '第 1 级 · 听懂 · 已完成', exact: true })).toBeVisible()
  expect(events('weak').find((e) => e.type === 'completed' && e.taskId === firstId)).toMatchObject({ score: 4, total: 5, method: 'local' })
  expect(events('weak').find((e) => e.type === 'answered' && e.taskId === firstId)).toMatchObject({ episodeId: 'latelier-a1:audio-1' })
  await expect(page.getByRole('button', { name: '改成读的版本', exact: true })).toHaveCount(0)
  await capture(page, evidence, 'listening-completed')
  await key(page, '第 2 级 · 转述')
  await key(page, '改成写的版本')
  await expect(page.getByText('不看原文，用自己的话写出听到的要点。')).toBeVisible()
  const field = page.getByRole('textbox', { name: '你的稿子', exact: true })
  await tabTo(page, field); await page.keyboard.insertText(listeningText)
  await expect(page.getByText(/连续 8 词与材料重合，可试着换成自己的话/u)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.insertText(taskFixtureDraft)
  await key(page, '请 AI 批改')
  await expect(page.getByRole('region', { name: '任务批改结果' })).toContainText('10 / 15')
  const sent = rows(callsFile).find((r) => r.kind === 'mark')!.payload!
  expect(sent.reference).toEqual(listeningQuestions.flatMap((q) => q.kind === 'gist' ? [{ question: q.question, answer: q.options[q.answer] }] : []))
  expect(JSON.stringify(sent)).not.toContain('evidence'); expect(JSON.stringify(sent)).not.toContain(listeningText); expect(JSON.stringify(sent)).not.toContain('découverte')
  await capture(page, evidence, 'listening-retell-marked')
  await key(page, '第 3 级 · 仿写')
  await expect(page.getByText('照这条音轨的文体，写自己的消息、介绍或对话。写给一位新朋友，分开头、正文、结尾。')).toBeVisible()
  await key(page, '任务记录', 'link')
  await expect(page.getByText('第 1 级 · 听懂 · 听：已完成 · 1 天')).toBeVisible()
})

test('阶段 10b2：数据不足的独立档案默认读，只能切换一次且重新打开仍保留', async ({ page }, info) => {
  test.skip(info.project.name !== 'sparse', '听力弱档案用于完整听答流程')
  test.setTimeout(120_000)
  const evidence = join(root, 'sparse/evidence'), callsFile = join(evidence, 'model-calls.jsonl')
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=1')
  await expect(page.getByTestId('task-line-reason')).toHaveText('这一级用读：近 14 天的听力或阅读题还不够 6 道')
  await capture(page, evidence, 'reading-insufficient')
  await key(page, '改成听的版本')
  await expect(page.getByTestId('task-line-reason')).toContainText('这一级用听：你已改用这个版本。')
  await expect(page.getByText('已改过版本，每个阶梯只能改一次。')).toBeVisible()
  await expect(page.getByRole('button', { name: /改成.*的版本/u })).toHaveCount(0)
  const switched = events('sparse').filter((e) => e.type === 'line-switched')
  expect(switched).toHaveLength(1)
  expect(switched[0]).toMatchObject({ fromLine: 'reading', toLine: 'listening', lineChosenBy: 'learner', material: { kind: 'listening-track', media: 'audio-1' } })
  expect(rows(callsFile)).toEqual([])
  await page.reload()
  await expect(page.getByText('已改过版本，每个阶梯只能改一次。')).toBeVisible()
  await capture(page, evidence, 'listening-switched')
  await key(page, '任务记录', 'link')
  await expect(page.getByText('第 1 级 · 听懂 · 听：进行中 · 1 天')).toBeVisible()
})
