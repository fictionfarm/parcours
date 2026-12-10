import { waitForSidebarSettled } from './support/shell'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { retellText } from '../../scripts/listening-v2/fixture.mjs'
import type { ListeningQuestions } from '../../src/v3/learn/listening'
import type { LearnRecords } from '../../src/v3/learn/types'

test.skip(process.env.PARCOURS_LISTENING_V2_FIXTURE !== '1', '通过 scripts/listening-v2/run-e2e.sh 使用自编夹具')
const evidence = process.env.PARCOURS_LISTENING_EVIDENCE ?? ''
const records = (page: Page) => page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
function calls(stage: string) {
  const file = join(evidence, 'model-calls.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line.includes(`"${stage}"`)).length : 0
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 240; i++) {
    if (await target.evaluate((el) => document.activeElement === el)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Tab 无法到达目标控件')
}
async function key(page: Page, name: string) {
  await tabTo(page, page.getByRole('button', { name, exact: true })); await page.keyboard.press('Enter')
}
const dailyRow = (page: Page) => page.getByRole('navigation', { name: '专项练习' }).getByRole('link', { name: '每日盲听', exact: true })
async function sidebar(page: Page, collapsed: boolean) {
  const name = collapsed ? '收起左栏' : '展开左栏'
  if (await page.getByRole('button', { name, exact: true }).isVisible()) await key(page, name)
  await waitForSidebarSettled(page, collapsed)
}
async function capture(page: Page, name: string) {
  const viewport = page.viewportSize(), collapsed = await page.getByRole('button', { name: '展开左栏', exact: true }).isVisible()
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const closed of [false, true]) {
      await sidebar(page, closed)
      expect(await page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(evidence, `${name}-${width}-${closed ? 'collapsed' : 'expanded'}.png`) })
    }
  }
  if (viewport) await page.setViewportSize(viewport)
  await sidebar(page, collapsed)
}
function silence() {
  const bytes = 8000 * 2, wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF'); wav.writeUInt32LE(36 + bytes, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(bytes, 40)
  return wav
}
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/__listening-v2.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: silence() }))
  await page.route(/\/api\/(?:ai|codex|transcription|speaking|translate|reading\/explain)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '此夹具禁止真实模型与音频转写' } }))
})
async function open(page: Page, source = 'rfi-un-mot', today = false) {
  // Chromium cannot always return a streamed body via waitForResponse; buffer it at the route instead.
  let captured: string | undefined
  await page.route('**/api/listening/questions', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return }
    const response = await route.fetch(), text = await response.text()
    captured = text
    await route.fulfill({ response, body: text })
  })
  if (source) await page.goto(`/#/listening?source=${source}${today ? '&mode=today' : ''}`)
  else {
    await page.goto('/#/practice')
    await tabTo(page, dailyRow(page)); await page.keyboard.press('Enter')
  }
  await key(page, '出一组新题')
  await expect(page.getByRole('heading', { name: '第一遍', exact: true })).toBeVisible()
  await expect.poll(() => captured, { timeout: 15_000 }).toBeTruthy()
  const body = captured!
  const event = body.trim().split('\n').map((line) => JSON.parse(line) as { type?: string; result?: ListeningQuestions }).find((e) => e.type === 'result')
  if (!event?.result) throw new Error('自编出题管线未返回完整题组')
  await expect(page.getByText(`按节目等级 ${event.result.level} 出题`, { exact: true })).toBeVisible()
  return event.result
}
async function first(page: Page) {
  await sidebar(page, false)
  await key(page, '播放第一遍')
  await expect(page.getByRole('button', { name: '听完了，开始复述' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '复述', exact: true })).toBeFocused()
}
async function typedRetell(page: Page, text = retellText) {
  await key(page, '直接输入复述')
  await expect(page.getByRole('textbox', { name: '复述文字' })).toBeFocused()
  await page.keyboard.insertText(text)
  await key(page, '提交复述，开始答题')
  await expect(page.getByRole('region', { name: '复述反馈' })).toHaveCount(0)
}
async function answer(page: Page, result: ListeningQuestions, wrongSentence = false) {
  for (const [index, q] of result.questions.entries()) {
    await expect(page.getByRole('form', { name: '听力题目' }).getByText(`第 ${index + 1} / ${result.questions.length} 题`, { exact: true })).toBeVisible()
    if (q.kind === 'gist' || q.kind === 'discrimination') {
      await expect(page.locator('.listening3-options button').first()).toBeFocused()
      await page.keyboard.press(String(q.answer + 1)); await page.keyboard.press('Enter')
    } else {
      await expect(page.getByRole('textbox', { name: `第 ${index + 1} 题${q.kind === 'sentence' ? '整句听写' : '填空'}` })).toBeFocused()
      await page.keyboard.insertText(wrongSentence && q.kind === 'sentence' && q.answer.startsWith('Demain') ? 'Vraiment demain ouvrirons plus tot' : q.answer)
      await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('region', { name: '复述反馈' })).toHaveCount(0)
    await expect(page.getByRole('article', { name: '官方文稿正文' })).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: '第二遍', exact: true })).toBeFocused()
  await key(page, '跳过，查看结果')
  await expect(page.getByRole('heading', { name: '结果与原文' })).toBeFocused()
  await expect(page.getByRole('button', { name: '完成', exact: true })).toBeEnabled()
}

test('盲听加强 B1：562词、全键盘复述和分组答题、定位、差异、四种窗口与axe', async ({ page }) => {
  test.setTimeout(240_000)
  const before = await records(page), beforeRetell = calls('retell')
  const result = await open(page, 'rfi-un-mot', true)
  expect(result.level).toBe('B1')
  expect(result.questions.filter((q) => q.kind === 'gist').length).toBeGreaterThanOrEqual(6)
  expect(result.questions.filter((q) => q.kind === 'discrimination').length).toBeGreaterThanOrEqual(2)
  expect(result.questions.filter((q) => q.kind === 'sentence').length).toBeGreaterThanOrEqual(1)
  expect(calls('retell')).toBe(beforeRetell)
  await expect(page.getByTestId('listening-play-count')).toContainText('最多 3 遍')
  await capture(page, 'first'); await first(page); await capture(page, 'retell')
  await typedRetell(page); await capture(page, 'questions')
  // Capturing moves focus: return by Tab, never by programmatic focus or mouse.
  await tabTo(page, page.locator('.listening3-options button').first())
  await answer(page, result, true)
  const feedback = page.getByRole('region', { name: '复述反馈' })
  for (const label of ['说到了', '说了一部分', '漏了', '听错了']) await expect(feedback).toContainText(label)
  expect(calls('retell')).toBe(beforeRetell + 1)
  await tabTo(page, feedback.getByRole('button', { name: '定位原文依据', exact: true }).first()); await page.keyboard.press('Enter')
  await expect(page.locator('.material5-rfi-evidence')).toBeVisible()
  const original = page.getByRole('article', { name: '官方文稿正文' })
  for (const status of ['wrong', 'missing', 'extra']) await expect(original.locator(`[data-dictation-status="${status}"]`).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '对原文出题' })).toBeVisible()
  await capture(page, 'result')
  const after = await records(page)
  expect(after.listening.length - before.listening.length).toBe(1)
  const saved = after.listening.at(-1)!
  expect(saved).toMatchObject({ level: 'B1', levelSource: 'programme', playCount: 1, retell: { mode: 'typed', text: retellText } })
  expect(saved.retell?.feedbackId).toMatch(/^[a-f0-9]{64}$/u)
  const full = await page.request.get(`/api/listening/retell?id=${saved.retell!.feedbackId!}`)
  expect(full.ok()).toBe(true)
  expect((await full.json() as { items: unknown[] }).items.length).toBe(result.points!.length)
  await key(page, '完成')
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
})

test('盲听加强 A2：整句听写、跳过复述、旧记录仍可读', async ({ page }) => {
  const before = await records(page), beforeRetell = calls('retell')
  const result = await open(page, 'rfi-nouvelles-12-bis')
  expect(result.level).toBe('A2')
  expect(result.questions.filter((q) => q.kind === 'sentence').length).toBeGreaterThanOrEqual(2)
  expect(result.questions.filter((q) => q.kind === 'gap')).toHaveLength(0)
  await expect(page.getByTestId('listening-play-count')).toContainText('播放不限次数')
  await first(page); await key(page, '跳过复述'); await answer(page, result)
  await expect(page.getByText('已跳过复述，本次没有复述反馈。')).toBeVisible()
  expect(calls('retell')).toBe(beforeRetell)
  const after = await records(page)
  expect(after.listening.slice(0, before.listening.length)).toEqual(before.listening)
  expect(after.listening.at(-1)).toMatchObject({ level: 'A2', levelSource: 'programme', retell: { mode: 'skipped' } })
})

test('盲听加强：反馈失败仍交卷、单独重试并关联原记录', async ({ page }) => {
  const result = await open(page)
  await first(page); await typedRetell(page, `Reprise. ${retellText}`); await answer(page, result)
  await expect(page.getByRole('region', { name: '复述反馈' })).toContainText('其余答题结果不受影响')
  await expect(page.locator('.listening3-results').last().getByRole('listitem')).toHaveCount(result.questions.length)
  const before = await records(page), row = before.listening.at(-1)!
  expect(row.retell?.feedbackId).toBeUndefined()
  await key(page, '重试复述反馈')
  await expect(page.getByRole('region', { name: '复述反馈' })).toContainText('说了一部分')
  await expect.poll(async () => (await records(page)).listening.find((r) => r.sessionId === row.sessionId)?.retell?.feedbackId).toMatch(/^[a-f0-9]{64}$/u)
  const after = await records(page)
  expect(after.listening).toHaveLength(before.listening.length)
  expect(after.listening.at(-1)?.at).toBe(row.at)
})

test('盲听第一轮修正：出题中切到书架再回来，阶段、播放次数、复述草稿和计时不丢', async ({ page }) => {
  test.setTimeout(240_000)
  const beforeDrafts = calls('draft')
  // Keep real NDJSON progress streaming; delay only the authored fixture's fake drafter.
  await page.route('**/api/listening/questions', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return }
    await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), fixtureSlow: true }) })
  })
  await page.goto('/#/practice')
  // UI v7: 工具 lists 每日盲听 as a whole-row link in 专项练习 (no separate 开始 button).
  await tabTo(page, dailyRow(page)); await page.keyboard.press('Enter')
  await key(page, '出一组新题')
  await expect(page.getByRole('heading', { name: '第一遍', exact: true })).toBeVisible()
  await first(page)
  await key(page, '直接输入复述'); await page.keyboard.insertText('Un brouillon personnel inventé.')
  const timer = page.getByRole('timer', { name: '出题已等待时间' })
  const waited = async () => Number((await timer.textContent())!.match(/\d+/u)![0])
  await expect.poll(waited).toBeGreaterThanOrEqual(2)
  const beforeWait = await waited()
  await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '书架', exact: true })); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '书架', exact: true })).toBeVisible()
  await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '工具', exact: true })); await page.keyboard.press('Enter')
  await tabTo(page, dailyRow(page)); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '复述', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '复述文字' })).toHaveValue('Un brouillon personnel inventé.')
  await expect(page.getByTestId('listening-play-count')).toContainText('已播放 1 遍')
  await expect(page.getByTestId('listening-play-count')).toContainText('最多 3 遍')
  expect(await waited()).toBeGreaterThanOrEqual(beforeWait)
  expect(calls('draft') - beforeDrafts).toBe(1)
  await capture(page, 'fix1-resumed-retell')
  await expect(page.getByRole('button', { name: '提交复述，开始答题', exact: true })).toBeEnabled({ timeout: 20_000 })
  expect(calls('draft') - beforeDrafts).toBe(1)
})

test('盲听第一轮修正：从我的听重开只读结果，分类汇总、复述反馈、原文定位和四种窗口', async ({ page }) => {
  test.setTimeout(240_000)
  const result = await open(page)
  await first(page); await typedRetell(page); await answer(page, result, true)
  const saved = (await records(page)).listening.at(-1)!
  expect(saved.responses).toHaveLength(saved.total)
  const before = await records(page), drafts = calls('draft'), retells = calls('retell'), blind = calls('blind')
  await key(page, '完成')
  await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true })); await page.keyboard.press('Enter')
  await tabTo(page, page.getByRole('tab', { name: '词汇', exact: true }))
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: '听', exact: true })).toBeFocused()
  const entry = page.getByRole('tabpanel', { name: '听', exact: true }).locator(`a[href="#/listening?result=${encodeURIComponent(saved.sessionId)}"]`)
  await tabTo(page, entry); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '结果与原文', exact: true })).toBeFocused()
  await expect(page.getByRole('status', { name: '各类答题结果' })).toContainText('理解')
  await expect(page.getByRole('status', { name: '各类答题结果' })).toContainText('整句')
  const feedback = page.getByRole('region', { name: '复述反馈' })
  await expect(feedback).toContainText('说到了')
  await tabTo(page, feedback.getByRole('button', { name: '定位原文依据', exact: true }).first()); await page.keyboard.press('Enter')
  await expect(page.locator('.material5-rfi-evidence')).toBeVisible()
  await expect(page.getByRole('article', { name: '官方文稿正文' }).locator('[data-dictation-status="wrong"]').first()).toBeVisible()
  await expect(page.getByRole('button', { name: '对原文出题' })).toHaveCount(0)
  await capture(page, 'fix1-reopened-result')
  expect((await records(page)).listening).toEqual(before.listening)
  expect(calls('draft')).toBe(drafts); expect(calls('retell')).toBe(retells); expect(calls('blind')).toBe(blind)
})

test('盲听第二轮修正：每日交卷未点完成，书架回来与重启先看原结果，明确再听才出题', async ({ page }) => {
  test.setTimeout(240_000)
  const result = await open(page, '')
  await first(page); await key(page, '跳过复述'); await answer(page, result)
  const before = await records(page), saved = before.listening.at(-1)!
  expect(saved.dailyPractice).toBe(true)
  const drafts = calls('draft'), retells = calls('retell'), blind = calls('blind')
  // Do not activate Finish: reproduce the original route away from the result.
  for (const name of ['书架', '工具']) {
    await tabTo(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name, exact: true })); await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  await tabTo(page, dailyRow(page)); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '结果与原文', exact: true })).toBeFocused()
  await expect(page.getByRole('heading', { name: saved.title, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '再听一期', exact: true })).toHaveAccessibleDescription('会为新的一期出题，约需几分钟')
  await capture(page, 'fix2-daily-result')
  await page.reload()
  await expect(page.getByRole('heading', { name: saved.title, exact: true })).toBeVisible()
  // The catalogue daily entry follows the same rule.
  await page.goto('/#/listening?group=rfi')
  // UI v7: the programme is a row in the index; its detail holds the one 开始 link.
  await expect(page.getByRole('button', { name: '每日盲听', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const daily = page.getByRole('region', { name: '每日盲听', exact: true }).getByRole('link', { name: '开始每日盲听', exact: true })
  await tabTo(page, daily); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: saved.title, exact: true })).toBeVisible()
  expect((await records(page)).listening).toEqual(before.listening)
  expect(calls('draft')).toBe(drafts); expect(calls('retell')).toBe(retells); expect(calls('blind')).toBe(blind)
  await key(page, '再听一期')
  await key(page, '出一组新题')
  await expect(page.getByRole('heading', { name: '第一遍', exact: true })).toBeVisible()
  await expect.poll(() => calls('draft'), { timeout: 15_000 }).toBe(drafts + 1)
  expect((await records(page)).listening).toEqual(before.listening)
  // The new episode keeps generating in the background; drop the buffering route before the test ends.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
