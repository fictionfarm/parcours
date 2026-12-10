import { waitForSidebarSettled } from './support/shell'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { ListeningQuestions } from '../../src/v3/learn/listening'
import type { LearnRecords } from '../../src/v3/learn/types'
import type { TaskEvent } from '../../src/v3/tasks/types'

test.skip(!process.env.PARCOURS_PHASE11C_ROOT, '使用 scripts/phase11c/run-e2e.sh 创建自编隔离档案')
const root = process.env.PARCOURS_PHASE11C_ROOT ?? ''
const file = (profile: string, path: string) => join(root, profile, path)
const rows = <T,>(path: string): T[] => existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((s) => JSON.parse(s) as T) : []
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 240; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘未能到达目标')
}
async function key(page: Page, name: string, role: 'button' | 'link' = 'button') {
  await tabTo(page, page.getByRole(role, { name, exact: true })); await page.keyboard.press('Enter')
}
async function capture(page: Page, profile: string, name: string) {
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: toggle, exact: true }).isVisible()) await key(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze(), nameWithSize = `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}`
      writeFileSync(file(profile, `evidence/${nameWithSize}-axe.json`), JSON.stringify(audit.violations, null, 2))
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: file(profile, `evidence/${nameWithSize}.png`) })
    }
  }
}
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort()
  })
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '11c 夹具禁止真实模型与转写' } }))
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      queueMicrotask(() => { for (const name of ['play', 'playing']) this.dispatchEvent(new Event(name)) })
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
  })
})
test('11c listening: A1 unit zero exercise pages select listening and explain the reason', async ({ page }) => {
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=1')
  await expect(page.getByRole('heading', { name: '第 1 级 · 听懂', exact: true })).toBeVisible()
  await expect(page.getByTestId('task-line-reason')).toHaveText('本阶段已学的课本页还没有可用的成段文字，这一级用听。')
  const assigned = rows<TaskEvent>(file('listening', 'learn/tasks.jsonl'))[0]
  expect(assigned).toMatchObject({ type: 'assigned', line: 'listening', lineChosenBy: 'availability' })
  await capture(page, 'listening', 'tasks')
  await key(page, '去听这条音轨', 'link')
  await expect(page.getByRole('button', { name: '出一组新题' })).toBeVisible()
})
test('11c empty: no reading or listening candidate explains when the first rung can appear', async ({ page }) => {
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=1')
  await expect(page.getByText(/学到第 1 单元后会出第 1 级/u)).toBeVisible()
  expect(rows(file('empty', 'learn/tasks.jsonl'))).toEqual([])
  await expect(page.getByRole('button', { name: '开始出题' })).toHaveCount(0)
  await capture(page, 'empty', 'unavailable')
})
test('11c writing: daily draft survives a bookshelf round trip and window reload', async ({ page }) => {
  await page.goto('/#/writing?mode=today')
  const field = page.getByRole('textbox', { name: '你的习作' }), text = 'Je prépare une petite fête dans mon jardin imaginaire.'
  await tabTo(page, field); await page.keyboard.insertText(text)
  await key(page, '书架', 'link')
  await page.goto('/#/writing?mode=today')
  await expect(field).toHaveValue(text)
  await page.reload(); await expect(field).toHaveValue(text)
  await expect(page.getByText(/已暂存在本窗口/u)).toBeVisible()
  await capture(page, 'writing', 'draft')
})
test('11c redo: legacy checked questions offer both choices and redo sends no generation request', async ({ page }) => {
  const before = readFileSync(file('redo', 'learn/listening.jsonl'), 'utf8')
  let requests = 0
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/listening/questions' && request.method() === 'POST') requests++ })
  await page.goto('/#/listening?textbook=latelier-a1&media=audio-1')
  await expect(page.getByRole('button', { name: '重做上次的题' })).toBeVisible()
  await expect(page.getByRole('button', { name: '出一组新题' })).toBeVisible()
  await capture(page, 'redo', 'choice')
  await key(page, '重做上次的题')
  // capture() leaves the rail collapsed; the full player lives in the expanded rail.
  if (await page.getByRole('button', { name: '展开左栏', exact: true }).isVisible()) await key(page, '展开左栏')
  await waitForSidebarSettled(page, false)
  await expect(page.getByRole('button', { name: '播放第一遍' })).toBeEnabled()
  expect(requests).toBe(0)
  expect(rows(file('redo', 'evidence/model-calls.jsonl'))).toEqual([])
  expect(readFileSync(file('redo', 'learn/listening.jsonl'), 'utf8')).toBe(before)
})
test('11c zero: verified questions survive zero retell points, with listening, typed retell and saved answers', async ({ page }) => {
  test.setTimeout(120_000)
  let group: ListeningQuestions | undefined, comparisons = 0
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/listening/retell' && request.method() === 'POST') comparisons++ })
  await page.route('**/api/listening/questions', async (route) => {
    const response = await route.fetch(), text = await response.text()
    group = text.trim().split('\n').map((s) => JSON.parse(s) as { type: string; result?: ListeningQuestions }).find((r) => r.type === 'result')?.result
    await route.fulfill({ response, body: text })
  })
  await page.goto('/#/listening?textbook=latelier-a1&media=audio-1')
  await key(page, '出一组新题')
  await expect.poll(() => group?.questions.length).toBeGreaterThan(0)
  expect(group).toMatchObject({ retellComparison: false, points: [], filtered: true })
  if (await page.getByRole('button', { name: '展开左栏', exact: true }).isVisible()) await key(page, '展开左栏')
  await waitForSidebarSettled(page, false)
  await key(page, '播放第一遍')
  await expect(page.getByRole('button', { name: '听完了，开始复述' })).toBeEnabled()
  await page.locator('audio').evaluate((audio) => audio.dispatchEvent(new Event('ended')))
  await key(page, '听完了，开始复述'); await key(page, '直接输入复述')
  const retell = 'Mina prépare une rencontre avec ses voisins.'
  await tabTo(page, page.getByRole('textbox', { name: '复述文字' })); await page.keyboard.insertText(retell)
  await expect(page.getByText('这组没有核对过的复述要点，复述只保存，不对照。')).toBeVisible()
  await capture(page, 'zero', 'retell')
  await key(page, '提交复述，开始答题')
  for (const [index, question] of group!.questions.entries()) {
    if (question.kind === 'gist' || question.kind === 'discrimination') {
      await expect(page.locator('.listening3-options button').first()).toBeFocused()
      await page.keyboard.press(String(question.answer + 1)); await page.keyboard.press('Enter')
    } else {
      await expect(page.getByRole('textbox', { name: `第 ${index + 1} 题${question.kind === 'sentence' ? '整句听写' : '填空'}` })).toBeFocused()
      await page.keyboard.insertText(question.answer); await page.keyboard.press('Enter')
    }
  }
  await key(page, '交卷，查看结果与原文')
  await expect(page.getByRole('button', { name: '完成', exact: true })).toBeEnabled()
  const records = await (await page.request.get('/api/learn/records')).json() as LearnRecords
  expect(records.listening.at(-1)).toMatchObject({ questionMode: 'new', retellComparison: false, questionCacheKey: group!.cacheKey, retell: { mode: 'typed', text: retell } })
  expect(comparisons).toBe(0)
  await capture(page, 'zero', 'result')
})
