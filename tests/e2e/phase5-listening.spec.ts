import { waitForSidebarSettled } from './support/shell'
import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { fixtureQuestions } from '../../scripts/phase5/fixture.mjs'
import type { LearnRecords } from '../../src/v3/learn/types'
import { mockMainline } from './support/mainline'
import { hasContentFixture } from './support/contentFixture'

test.skip(!hasContentFixture('phase5'), '需要阶段 5 自编夹具：scripts/phase5/run-e2e.sh')

const records = (page: Page) => page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
async function modelStandIn(page: Page, level: string) {
  const result = fixtureQuestions(level)
  await page.route('**/api/listening/options**', (route) => route.fulfill({ json: { estimatedSeconds: 180 } }))
  await page.route('**/api/listening/questions', (route) => route.fulfill({ json: result }))
  // Any unexpected model request fails rather than leaving the fixture boundary.
  for (const path of ['**/api/ai/**', '**/api/transcription/**', '**/api/speaking/**', '**/api/translate/**', '**/api/reading/explain**']) {
    await page.route(path, (route) => route.fulfill({ status: 503, json: { error: '自编夹具禁止调用模型。' } }))
  }
  return result
}
async function captures(page: Page, name: string) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('tmp/phase5/screenshots', { recursive: true })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await toggle.isVisible()) await toggle.click()
      await waitForSidebarSettled(page, collapsed)
      await page.screenshot({ path: `tmp/phase5/screenshots/${name}-${viewport.width}-${collapsed ? 'collapsed' : 'open'}.png` })
      expect(await page.getByRole('main').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
    }
  }
  const expand = page.getByRole('button', { name: '展开左栏' })
  if (await expand.isVisible()) await expand.click()
  await waitForSidebarSettled(page, false)
}
/** 今天 (UI v7): the four lines are tabs over one panel; choosing the 输入 tab shows its tracks. */
const inputTab = (page: Page) => page.getByRole('region', { name: '核心一局四条线' }).getByRole('tab', { name: /^输入/ })
const inputPanel = (page: Page) => page.getByRole('region', { name: '核心一局四条线' }).getByRole('tabpanel', { name: /^输入/ })
async function openInput(page: Page) {
  await inputTab(page).focus(); await page.keyboard.press('Enter')
  await expect(inputTab(page)).toHaveAttribute('aria-selected', 'true')
}
async function answer(page: Page, level: string) {
  await page.getByRole('button', { name: '听完了，开始复述' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '跳过复述' }).focus(); await page.keyboard.press('Enter')
  for (const [i, question] of fixtureQuestions(level).questions.entries()) {
    if (question.kind === 'gist') {
      await expect(page.locator('.listening3-options').getByRole('button').first()).toBeFocused()
      await page.keyboard.press(String(question.answer + 1)); await page.keyboard.press('Enter')
    } else {
      const field = page.getByRole('textbox', { name: `第 ${i + 1} 题填空` })
      await expect(field).toBeFocused(); await field.fill(String(question.answer)); await field.press('Enter')
    }
  }
}
test('阶段 5 盲听：今天输入 → A1 自编教材 → 交卷与原文 → listened 和三项指标落盘', async ({ page }) => {
  test.setTimeout(90_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await modelStandIn(page, 'A1')
  await page.goto('/#/')
  const input = inputPanel(page)
  await openInput(page)
  await expect(input.getByRole('link', { name: '先盲听' })).toBeVisible()
  await input.getByRole('link', { name: '先盲听' }).focus(); await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '出一组新题' }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '第一遍' })).toBeVisible()
  await expect(page.getByRole('article', { name: '听力原文' })).toHaveCount(0)
  await page.locator('#global-play').focus(); await page.keyboard.press('Enter')
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  await answer(page, 'A1')
  await page.getByRole('button', { name: '交卷，查看结果与原文' }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('article', { name: '听力原文' })).toBeVisible()
  await expect.poll(async () => (await records(page)).listening.length).toBe(1)
  const saved = (await records(page)).listening[0]
  expect(saved).toMatchObject({ sourceRef: { id: 'latelier-a1', media: 'phase4-audio' }, unitRef: { id: 'latelier-a1', unit: '0' }, level: 'A1', playCount: 1, total: 6, correct: 6, gaps: 5, gapsCorrect: 5 })
  await captures(page, 'a1-result')
  await page.locator('#global-play').click()
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  expect((await records(page)).listening[0].playCount).toBe(1)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await openInput(page)
  await expect(input).toContainText('音轨 1 · 已听')
  expect((await records(page)).mainline?.filter((e) => e.type === 'listened' && e.sourceRef.media === 'phase4-audio')).toHaveLength(1)
  // Listening does not satisfy the unchanged page-reading requirement.
  await expect(input.getByRole('button', { name: '开始' })).toBeEnabled()
  await page.goto('/#/listening')
  const currentUnit = page.getByRole('region', { name: '单元音轨' })
  await expect(currentUnit).toContainText('上次 6/6')
  await captures(page, 'catalogue')
  await page.reload()
  await expect(page.getByRole('region', { name: '单元音轨' })).toContainText('上次 6/6')
  await page.goto('/#/me')
  await page.getByRole('tab', { name: '听', exact: true }).click()
  await expect(page.getByText(/A1 · 1 次 · 大意 100%/)).toContainText('平均播放 1.0 遍')
})

test('阶段 5 盲听：B1 主线三遍上限，暂停不计次，交卷后不限重听', async ({ page }) => {
  test.setTimeout(90_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const state = { settings: {}, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  await mockMainline(page, state, { level: 'B1' })
  await page.route('**/api/learn/records', async (route) => {
    const persisted = await route.fetch().then((r) => r.json() as Promise<LearnRecords>)
    await route.fulfill({ json: { ...persisted, ...state, listening: persisted.listening } })
  })
  await modelStandIn(page, 'B1')
  await page.goto('/#/listening?textbook=latelier-b1&media=audio-1')
  await page.getByRole('button', { name: '出一组新题' }).focus(); await page.keyboard.press('Enter')
  await expect(page.getByTestId('listening-play-count')).toContainText('最多 3 遍')
  const play = page.locator('#global-play')
  await play.click()
  await expect(page.getByText('正在播放', { exact: true })).toBeVisible()
  await play.click(); await play.click()
  await expect(page.getByTestId('listening-play-count')).toContainText('已播放 1 遍')
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  for (let i = 2; i <= 3; i++) {
    await play.click()
    await expect(page.getByTestId('listening-play-count')).toContainText(`已播放 ${i} 遍`)
    await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  }
  await expect(play).toBeDisabled()
  await expect(page.getByText('交卷后可以继续听')).toBeVisible()
  await answer(page, 'B1')
  await page.getByRole('button', { name: '交卷，查看结果与原文' }).click()
  await expect(page.locator('.listening3-results li')).toHaveCount(10)
  await expect(play).toBeEnabled()
  await play.click(); await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => (await records(page)).listening.some((r) => r.level === 'B1' && r.playCount === 3 && r.gaps === 8)).toBe(true)
  await captures(page, 'b1-result')
})

test('阶段 5 盲听：短音轨只听，不请求出题，80% 播放照常记 listened', async ({ page }) => {
  test.setTimeout(90_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await modelStandIn(page, 'A1')
  let questionRequests = 0
  await page.route('**/api/listening/questions', (route) => {
    questionRequests++
    return route.fulfill({ status: 500, json: { error: '只听不应请求出题。' } })
  })
  const resultCount = (await records(page)).listening.length
  await page.goto('/#/')
  await openInput(page)
  const shortRow = inputPanel(page).locator('.rd-tracks > li').filter({ hasText: /^音轨 2/ })
  await expect(shortRow).toBeVisible()
  await expect(shortRow.getByRole('link', { name: '先盲听' })).toHaveCount(0)
  await page.goto('/#/listening')
  const track = page.getByRole('region', { name: '单元音轨' }).locator('li').filter({ hasText: '自编短音轨' })
  // UI v7: the whole row is the link; a short track is marked 只听 and has no question types.
  const trackLink = track.getByRole('link', { name: /自编短音轨/ }).first()
  await expect(trackLink).toContainText('只听')
  await expect(trackLink).not.toContainText(/大意|听写/)
  await trackLink.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '只听音频' })).toBeVisible()
  await expect(page.getByRole('button', { name: '听完了，开始复述' })).toHaveCount(0)
  await page.locator('#global-play').focus(); await page.keyboard.press('Enter')
  await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => (await records(page)).mainline?.filter((event) => event.type === 'listened' && event.sourceRef.media === 'phase5-short').length).toBe(1)
  expect(questionRequests).toBe(0)
  expect((await records(page)).listening.length).toBe(resultCount)
  await captures(page, 'listen-only')
  await page.reload()
  await expect(page.getByRole('heading', { name: '只听音频' })).toBeVisible()
  expect(questionRequests).toBe(0)
  await page.goto('/#/')
  await openInput(page)
  await expect(shortRow).toContainText('音轨 2 · 已听')
  await expect(shortRow.getByRole('link', { name: '先盲听' })).toHaveCount(0)
})

test('阶段 5 盲听：等待显示秒数，可以先播放，题目返回后继续答题', async ({ page }) => {
  test.setTimeout(90_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const result = await modelStandIn(page, 'A1')
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/learn/records', async (route) => {
    const persisted = await route.fetch().then((r) => r.json() as Promise<LearnRecords>)
    await route.fulfill({ json: { ...persisted, settings: { ...persisted.settings, reasoningEffort: 'high' } } })
  })
  await page.route('**/api/listening/questions', async (route) => {
    await pending
    await route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'progress', progress: { stage: 'filtering', reasoningEffort: 'high' } }, { type: 'result', result },
    ].map((event) => JSON.stringify(event)).join('\n') + '\n' })
  })
  try {
    await page.goto('/#/listening?textbook=latelier-a1&media=phase4-audio')
    await page.getByRole('button', { name: '出一组新题' }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '第一遍' })).toBeVisible()
    await expect(page.getByText(/预计约 3 分钟/)).toBeVisible()
    await expect(page.getByRole('timer', { name: '出题已等待时间' })).toHaveText(/已等待 [1-9]\d* 秒/)
    await page.locator('#global-play').focus(); await page.keyboard.press('Enter')
    await expect(page.getByText('正在播放', { exact: true })).toBeVisible()
    await expect(page.getByRole('timer')).toBeVisible()
    await expect(page.getByText('播放结束', { exact: true })).toBeVisible({ timeout: 15_000 })
    await captures(page, 'waiting')
    await page.getByRole('button', { name: '听完了，开始复述' }).focus(); await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '跳过复述' }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('timer')).toBeVisible()
    release()
    await expect(page.locator('.listening3-options').getByRole('button').first()).toBeFocused()
    await expect(page.getByRole('timer')).toHaveCount(0)
    await expect(page.getByTestId('listening-play-count')).toContainText('已播放 1 遍')
  } finally { release() }
})
