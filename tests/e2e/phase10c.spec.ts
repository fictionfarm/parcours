import { waitForSidebarSettled } from './support/shell'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { taskFixtureDraft, taskFixtureText } from '../../scripts/phase10a/fixture.mjs'
import { installSpeakingMedia } from './support/speakingMedia'
import type { TaskDraft, TaskEvent } from '../../src/v3/tasks/types'

test.skip(!process.env.PARCOURS_PHASE10C_ROOT, '通过 scripts/phase10c/run-e2e.sh 运行隔离自编档案')
const root = process.env.PARCOURS_PHASE10C_ROOT ?? ''
const asr = taskFixtureDraft.replace('jardin', 'matin')
const path = (profile: string, file: string) => join(root, profile, file)
function events(profile: string): TaskEvent[] {
  const file = path(profile, 'learn/tasks.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((s) => JSON.parse(s) as TaskEvent) : []
}
function models(profile: string): { kind: string; payload: { text: string; task: { mode?: string; assessment?: string } } }[] {
  const file = path(profile, 'evidence/model-calls.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((s) => JSON.parse(s) as ReturnType<typeof models>[number]) : []
}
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
async function type(page: Page, target: Locator, value: string) {
  await tabTo(page, target); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.insertText(value)
}
async function capture(page: Page, profile: string, name: string, pinned?: Locator[]) {
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: toggle, exact: true }).isVisible()) await key(page, toggle)
      await waitForSidebarSettled(page, collapsed)
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await page.locator('.main3').evaluate((el) => {
        const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
        return rgb.length === 3 && rgb.every((v) => v > 180)
      })).toBe(true)
      for (const control of pinned ?? []) {
        await expect(control).toBeInViewport({ ratio: 1 })
        expect(await control.evaluate((el) => {
          const r = el.getBoundingClientRect()
          for (let p = el.parentElement; p; p = p.parentElement) {
            if (/(auto|scroll|hidden|clip)/u.test(getComputedStyle(p).overflowY)) {
              const b = p.getBoundingClientRect()
              if (r.top < b.top || r.bottom > b.bottom) return false
            }
          }
          return true
        })).toBe(true)
      }
      const audit = await new AxeBuilder({ page }).analyze()
      const stem = `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}`
      writeFileSync(path(profile, `evidence/${stem}-axe.json`), JSON.stringify(audit.violations, null, 2))
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: path(profile, `evidence/${stem}.png`) })
    }
  }
}
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(installSpeakingMedia)
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '阶段 10c 禁止真实模型与转写' } }))
  await page.route('**/api/speaking/transcribe', (route) => {
    expect(route.request().headers()['content-type']).toBe('audio/wav')
    expect(route.request().postDataBuffer()?.subarray(0, 4).toString()).toBe('RIFF')
    return route.fulfill({ json: { text: asr, modelId: 'whisper-fixture' } })
  })
})
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await page.evaluate(() => window.__speakingMedia?.dispose())
})
async function openSecond(page: Page) {
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=1')
  await key(page, '开始出题')
  await expect(page.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
  for (let i = 0; i < 5; i++) {
    await tabTo(page, page.getByRole('radio').first()); await page.keyboard.press('Space')
    if (i === 1) await page.keyboard.press('ArrowDown')
    await key(page, '确认答案'); await key(page, '下一题')
  }
  await type(page, page.getByRole('textbox', { name: '你的改写' }), 'Paul a beau travailler une heure, il ne termine pas.')
  await key(page, '看参考答案'); await key(page, '自评已掌握'); await key(page, '查看小结')
  await key(page, '第 2 级 · 转述')
  await expect(page.getByText('这一级用说：录音后在本机转写，改正识别错误再交。录音不保存、不发送。')).toBeVisible()
  await expect(page.getByRole('button', { name: /直接输入/u })).toHaveCount(0)
}
async function record(page: Page, seconds = 10, again = false) {
  await key(page, again ? '重录' : '开始录音')
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeFocused()
  await page.clock.fastForward(seconds * 1000)
  if (seconds < 240) await page.keyboard.press('Enter')
  else await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0)
  const field = page.getByRole('textbox', { name: '转述文字' })
  await expect(field).toHaveValue(asr); await expect(field).toBeFocused()
  return field
}

test('10c spoken: 默认口述、确认版本、本机检查、AI 发送范围和第三阶', async ({ page }) => {
  test.setTimeout(240_000)
  await openSecond(page)
  await capture(page, 'spoken', 'spoken-before')
  await page.clock.install()
  const field = await record(page)
  expect(events('spoken').filter((e) => e.type === 'draft')).toEqual([])
  await type(page, field, taskFixtureDraft)
  expect(events('spoken').filter((e) => e.type === 'draft')).toEqual([])
  await key(page, '保存这一版')
  await expect.poll(() => events('spoken').filter((e) => e.type === 'draft').length).toBe(1)
  const draft = events('spoken').find((e): e is TaskDraft => e.type === 'draft')!
  expect(draft).toMatchObject({ source: 'spoken', seconds: expect.any(Number), asrText: asr, model: 'whisper-fixture', edited: true, text: taskFixtureDraft })
  expect(draft.seconds).toBeGreaterThanOrEqual(10); expect(draft.seconds).toBeLessThan(11)
  await expect(page.getByText('带着微笑：已找到')).toBeVisible()
  await expect(page.getByText('长度符合要求', { exact: false })).toBeVisible()
  await capture(page, 'spoken', 'spoken-confirmed')
  await page.route('**/api/learn/tasks/mark', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ taskId: draft.taskId })
    await route.continue()
  })
  await key(page, '请 AI 批改')
  await expect(page.getByRole('region', { name: '任务批改结果' })).toContainText('10 / 15')
  const sent = models('spoken').find((m) => m.kind === 'mark')!.payload
  expect(sent.task).toMatchObject({ mode: 'spoken', assessment: expect.stringContaining('不按拼写、标点、大小写扣分') })
  expect(sent.text).toBe(taskFixtureDraft)
  for (const forbidden of ['audio', 'asrText', asr, taskFixtureText]) expect(JSON.stringify(sent)).not.toContain(forbidden)
  await expect(page.getByRole('button', { name: '第 3 级 · 仿写' })).toBeVisible()
  await capture(page, 'spoken', 'spoken-marked')
  await key(page, '任务记录', 'link')
  await expect(page.locator('.tasks10-history')).toContainText(`第 2 级 · 转述 · 说 · 最后一版录音 ${Math.round(draft.seconds!)} 秒`)
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=2')
  await expect(page.getByText('最近保存的转述文字；录音已释放，可以重录一版。')).toBeVisible()
  await expect(page.getByRole('button', { name: '改成写的版本' })).toHaveCount(0)
  expect(await page.evaluate(() => window.__speakingMedia.snapshot())).toEqual({ contexts: 0, tracks: 0, urls: 0 })
})

test('10c written: 四分钟自动停止、保留版本、一次改写与任务历史', async ({ page }) => {
  test.setTimeout(240_000)
  await openSecond(page); await page.clock.install()
  await record(page, 240)
  await key(page, '保存这一版')
  await expect.poll(() => events('written').filter((e) => e.type === 'draft').length).toBe(1)
  const old = events('written').find((e) => e.type === 'draft')!
  expect(old).toMatchObject({ seconds: 240, edited: false })
  await key(page, '改成写的版本')
  const field = page.getByRole('textbox', { name: '你的稿子' })
  await expect(field).toHaveValue(asr)
  await expect(page.getByText(/已改过形式/u)).toBeVisible()
  await expect(page.getByRole('button', { name: /改成[说写]的版本/u })).toHaveCount(0)
  await type(page, field, taskFixtureDraft); await key(page, '保存稿子')
  await expect.poll(() => events('written').filter((e) => e.type === 'draft').length).toBe(2)
  expect(events('written').find((e) => e.type === 'draft')).toEqual(old)
  expect(events('written').findLast((e) => e.type === 'draft')).toMatchObject({ source: 'written', text: taskFixtureDraft })
  await capture(page, 'written', 'switched-written')
  await key(page, '任务记录', 'link')
  await expect(page.locator('.tasks10-history')).toContainText('第 2 级 · 转述 · 写 · 改过')
  await page.goto('/#/tasks?ladder=latelier-a1:1&rung=2')
  await expect(page.getByRole('textbox', { name: '你的稿子' })).toHaveValue(taskFixtureDraft)
  await expect(page.getByRole('button', { name: /改成[说写]的版本/u })).toHaveCount(0)
})

test('10c waiting: 复述按钮和等待原因不被裁切，题目准备好后可提交且焦点不跳', async ({ page }) => {
  test.setTimeout(180_000)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/listening/questions', async (route) => { await gate; await route.continue() })
  // Content feedback is outside this layout test and may never call a real model.
  await page.route('**/api/listening/retell', (route) => route.fulfill({ status: 503, json: { error: '此场景只验证提交入口' } }))
  await page.clock.install()
  await page.goto('/#/listening?textbook=latelier-a1&media=audio-1')
  await key(page, '出一组新题')
  await page.evaluate(() => {
    // The shell starts its listening budget on `playing`; the speaking double only emits `ended`.
    // `ended` is dispatched separately below: real playback never ends before React renders the started state.
    HTMLMediaElement.prototype.play = function () {
      (window as unknown as { __phase10cMedia?: HTMLMediaElement }).__phase10cMedia = this
      queueMicrotask(() => { for (const name of ['play', 'playing']) this.dispatchEvent(new Event(name)) })
      return Promise.resolve()
    }
  })
  await key(page, '播放第一遍')
  const finish = page.getByRole('button', { name: '听完了，开始复述' })
  await expect(finish).toBeEnabled()
  await page.evaluate(() => (window as unknown as { __phase10cMedia: HTMLMediaElement }).__phase10cMedia.dispatchEvent(new Event('ended')))
  await expect(finish).toBeFocused()
  await page.keyboard.press('Enter')
  await key(page, '直接输入复述')
  const field = page.getByRole('textbox', { name: '复述文字' })
  await page.keyboard.insertText('Voici mon récit inventé.')
  await page.clock.fastForward(40000)
  const submit = page.getByRole('button', { name: '提交复述，开始答题' }), reason = page.getByRole('timer', { name: '提交复述等待原因' })
  await expect(submit).toBeDisabled()
  await expect(reason).toContainText(/题目还在准备，已等 [4-9]\d 秒/u)
  await capture(page, 'waiting', 'retell-waiting', [submit, reason, page.getByRole('button', { name: '跳过复述' })])
  await tabTo(page, field)
  release()
  await expect(submit).toBeEnabled(); await expect(reason).toHaveCount(0); await expect(field).toBeFocused()
  await key(page, '提交复述，开始答题')
  await expect(page.getByRole('form', { name: '听力题目' })).toBeVisible()
})
