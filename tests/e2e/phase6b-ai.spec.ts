import { waitForSidebarSettled } from './support/shell'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { installSpeakingMedia } from './support/speakingMedia'
import type { Exam, ExamResult, MockState, ExamCatalogue } from '../../src/v3/exams/types'
const id = 'delf-a1-sujet-fixture-tp'
test.skip(process.env.PARCOURS_AI_FIXTURE !== '1', '通过 run-ai-e2e.sh 和专用替身服务运行；禁止真实模型')
async function key(page: Page, name: string) { await page.getByRole('button', { name, exact: true }).focus(); await page.keyboard.press('Enter') }
async function captures(page: Page, name: string) {
  const root = process.env.PARCOURS_AI_SCREENSHOTS!
  mkdirSync(root, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await toggle.isVisible()) { await toggle.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      expect(await page.getByRole('main').evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(root, `${name}-${width}-${collapsed ? 'collapsed' : 'open'}.png`) })
    }
  }
}
async function write(page: Page, text = 'Bonjour, une histoire entièrement inventée.') {
  await page.goto(`/#/exams/${id}/pe`)
  await key(page, '开始写作练习')
  await page.getByRole('textbox', { name: '写作 · 练习 1', exact: true }).fill(text)
  await page.getByRole('textbox', { name: '写作 · 练习 2', exact: true }).fill('Voici une réponse originale.')
  await key(page, '交卷')
  await expect(page.getByRole('heading', { name: '写作结果', exact: true })).toBeVisible()
  return new URLSearchParams(page.url().split('?')[1]).get('activity')!
}
async function result(page: Page, activity: string) { return page.request.get(`/api/learn/exams/result?activity=${activity}`).then((r) => r.json() as Promise<ExamResult>) }
test.beforeEach(async ({ page }) => {
  // The redo source is the service saved in 设置; a new profile defaults to DeepSeek, these runs check Codex.
  expect((await page.request.put('/api/learn/settings', { data: { generationService: 'codex' } })).ok()).toBe(true)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // A new AI integration outside the dedicated exam routes must never reach a provider.
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain)(?:\/|\?|$)/u, (route) => route.fulfill({ status: 503, json: { error: '仅自编考试替身可用' } }))
})
test('阶段 6b-2 写作：提交、估分、改项确认、换来源、重开和成绩', async ({ page }) => {
  test.setTimeout(120_000)
  const activity = await write(page)
  await expect(page.getByText('会发送：题目、评分表、你的作文')).toBeVisible()
  expect(await result(page, activity)).toMatchObject({ score: 0, estimate: null })
  await key(page, 'AI 估分')
  await expect(page.getByRole('heading', { name: 'AI 估分 · 仅供参考' })).toHaveCount(2)
  expect(await result(page, activity)).toMatchObject({ score: 0, complete: false })
  const first = page.getByRole('region', { name: '练习 1 自评', exact: true })
  const score = first.getByRole('combobox', { name: '练习 1 自编清晰度 确认分数' })
  // On macOS, arrow keys open a native select instead of changing it; check focus, then choose.
  await score.focus(); await expect(score).toBeFocused(); await score.selectOption('1')
  await expect(score).toHaveValue('1')
  await first.getByRole('button', { name: '确认这一练习', exact: true }).focus(); await page.keyboard.press('Enter')
  await expect.poll(async () => (await result(page, activity) as { score: number }).score).toBe(3)
  await key(page, '请 Codex 再估一次')
  await expect(page.getByText(/^Codex · /).first()).toBeVisible()
  expect(await result(page, activity)).toMatchObject({ score: 3, estimate: { provider: 'codex' } })
  const second = page.getByRole('region', { name: '练习 2 自评', exact: true })
  await second.getByRole('button', { name: '确认这一练习' }).focus(); await page.keyboard.press('Enter')
  await expect.poll(async () => (await result(page, activity) as { score: number }).score).toBe(7.5)
  await captures(page, 'writing-estimate')
  await page.reload(); await expect(page.getByText('得分 7.5/25', { exact: true })).toBeVisible()
  const catalogue = await page.request.get('/api/exams').then((r) => r.json() as Promise<ExamCatalogue>)
  expect(catalogue.levels?.A1.bestSections.pe).toMatchObject({ source: 'practice' })
})
test('阶段 6b-2 口语：合成录音、本机转写、改稿、双来源建议和自评', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(installSpeakingMedia)
  await page.goto(`/#/exams/${id}/po`)
  await page.getByRole('checkbox', { name: '显示计时' }).check()
  await key(page, '开始口语练习'); await expect(page.getByRole('heading', { name: '口语准备', exact: true })).toBeVisible()
  await key(page, '开始口语考试'); await key(page, '开始录音')
  await expect(page.getByRole('button', { name: '停止录音并保存' })).toBeVisible()
  await key(page, '停止录音并保存'); await expect(page.getByRole('button', { name: '回放口语录音 1' })).toBeVisible()
  await key(page, '交卷'); await key(page, '转写录音')
  const text = page.getByRole('textbox', { name: /转写稿/ })
  await expect(text).toHaveValue('Bonjour, voici mon objet inventé.')
  await text.fill('Bonjour, voici mon objet corrigé, entièrement imaginaire.')
  await key(page, '保存转写稿'); await expect(page.getByText(/已手动修改/)).toBeVisible()
  await key(page, '获取结构建议'); await expect(page.getByRole('heading', { name: 'AI 结构建议 · 仅供参考' })).toBeVisible()
  await key(page, '请 Codex 再给建议')
  await expect(page.getByText(/^Codex · /).first()).toBeVisible()
  for (const n of ['1', '2']) await page.getByRole('combobox', { name: `练习 ${n} 手动自评分` }).selectOption('5')
  await expect(page.getByText('得分 10/25', { exact: true })).toBeVisible()
  const activity = new URLSearchParams(page.url().split('?')[1]).get('activity')!
  expect(await result(page, activity)).toMatchObject({ score: 10, transcription: { edited: true }, oralFeedback: { provider: 'codex' } })
  await captures(page, 'oral-feedback')
  await page.reload(); await expect(text).toHaveValue('Bonjour, voici mon objet corrigé, entièrement imaginaire.')
})
test('阶段 6b-2 模型报错可重试，格式错误保留手动自评', async ({ page }) => {
  test.setTimeout(90_000)
  await write(page, 'fixture-network-once : une phrase inventée.')
  await key(page, 'AI 估分'); await expect(page.getByRole('alert')).toContainText('重试')
  await key(page, 'AI 估分'); await expect(page.getByRole('heading', { name: 'AI 估分 · 仅供参考' })).toHaveCount(2)
  const activity = await write(page, 'fixture-invalid-format : une autre phrase inventée.')
  await key(page, 'AI 估分'); await expect(page.getByRole('alert')).toContainText('AI 估分格式不对')
  await page.getByRole('combobox', { name: '练习 1 手动自评分' }).selectOption('4')
  await expect.poll(async () => (await result(page, activity) as { score: number }).score).toBe(4)
  await captures(page, 'format-error-manual')
})
test('阶段 6b-2 模拟考结果里的写作估分不直接入成绩', async ({ page }) => {
  test.setTimeout(120_000)
  const exam = await page.request.get(`/api/exams/${id}`).then((r) => r.json() as Promise<Exam>)
  const mockId = `ai-mock-${Date.now()}`
  const post = async (path: string, data: object) => { const response = await page.request.post(`/api/learn/exams/${path}`, { data }); expect(response.ok()).toBe(true); return response.json() as Promise<MockState> }
  let state = await post('mock-start', { mockId, sourceRef: exam.sourceRef })
  for (const code of ['co', 'ce', 'pe', 'po']) {
    if (code === 'po') state = await post('mock-action', { mockId, action: 'oral-exam', activityId: state.current!.activityId })
    state = await post('mock-action', { mockId, action: 'submit', activityId: state.current!.activityId, answers: code === 'pe' ? Object.fromEntries(exam.sections.pe.items.map((i) => [i.itemId, 'Un texte de test original.'])) : {} })
    if (code !== 'po') state = await post('mock-action', { mockId, action: 'next' })
  }
  await page.goto(`/#/exams/${id}/mock?mock=${mockId}`)
  await page.getByRole('tab', { name: /^写作 / }).focus(); await page.keyboard.press('Enter')
  await key(page, 'AI 估分'); await expect(page.getByRole('heading', { name: 'AI 估分 · 仅供参考' })).toHaveCount(2)
  const persisted = await page.request.get(`/api/learn/exams/mock?mock=${mockId}`).then((r) => r.json() as Promise<MockState>)
  expect(persisted.scores.pe).toBe(0); expect(persisted.passed).toBeNull()
  await captures(page, 'mock-writing-estimate')
})
