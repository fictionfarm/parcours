import { waitForSidebarSettled } from './support/shell'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { LearnRecords } from '../../src/v3/learn/types'
import type { MaterialQuestions } from '../../src/v3/materials/types'
test.skip(process.env.PARCOURS_MATERIAL_FIXTURE !== '1', '通过 scripts/phase8a/run-e2e.sh 运行自编夹具')
const evidence = process.env.PARCOURS_MATERIAL_EVIDENCE ?? ''
function stages() { try { return readFileSync(join(evidence, 'progress.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => (JSON.parse(line) as { stage: string }).stage) } catch { return [] } }
function calls() { try { return readFileSync(join(evidence, 'model-calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length } catch { return 0 } }
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
async function key(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true })
  await tabTo(page, button); await page.keyboard.press('Enter')
}
async function captures(page: Page, name: string) {
  mkdirSync(evidence, { recursive: true })
  for (const width of [1440, 1040]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
    for (const collapsed of [false, true]) {
      const label = collapsed ? '收起左栏' : '展开左栏'
      if (await page.getByRole('button', { name: label, exact: true }).isVisible()) await key(page, label)
      await waitForSidebarSettled(page, collapsed)
      expect(await page.getByRole('main').evaluate((element) => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true)
      expect(await page.locator('.material5-practice').evaluate((element) => {
        const bounds = element.getBoundingClientRect()
        return bounds.bottom <= window.innerHeight && bounds.right <= window.innerWidth && bounds.height > 100
      })).toBe(true)
      const audit = await new AxeBuilder({ page }).analyze()
      expect(audit.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(evidence, `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}.png`) })
    }
  }
}
async function records(page: Page) { return page.request.get('/api/learn/records').then((response) => response.json() as Promise<LearnRecords>) }
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // All unrelated AI endpoints fail closed. The material endpoint uses the preload fake.
  await page.route(/\/api\/(?:ai|codex|speaking|transcription|translate|reading\/explain|listening)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '仅阶段 8a 自编模型可用' } }))
})
test('阶段 8a 损坏的材料作答不阻断学习记录接口', async ({ page }) => {
  const before = await records(page)
  // Only mutate the isolated profile created by this e2e configuration.
  expect(basename(before.directory)).toMatch(/^parcours-material-e2e-learn-/u)
  const path = join(before.directory, 'material-attempts.jsonl')
  const original = existsSync(path) ? readFileSync(path, 'utf8') : undefined
  try {
    writeFileSync(path, `${original ?? ''}\nnull\n{}\n{"broken"\n`)
    const response = await page.request.get('/api/learn/records')
    expect(response.status()).toBe(200)
    const after = await response.json() as LearnRecords
    expect(after.materialAttempts).toEqual(before.materialAttempts ?? [])
    expect(after.attempts).toEqual(before.attempts)
    expect(after.mainline).toEqual(before.mainline)
  } finally {
    if (original === undefined) rmSync(path)
    else writeFileSync(path, original)
  }
})
for (const [kind, path] of [['literature', '/library/literature/daudet-chevre'], ['cahiers', '/library/cahiers/article-aaaaaaaaaaaaaa']]) {
  test(`阶段 8a ${kind} 键盘出题、作答、依据、改写、小结和缓存`, async ({ page }) => {
    test.setTimeout(180_000)
    const beforeCalls = calls(), beforeStages = stages().length
    await page.goto(`/#${path}`)
    await expect(page.getByRole('button', { name: '出题练习', exact: true })).toBeEnabled()
    expect(calls()).toBe(beforeCalls)
    const before = await records(page)
    await key(page, '出题练习')
    await expect(page.getByRole('button', { name: '开始出题', exact: true })).toBeVisible()
    expect(calls()).toBe(beforeCalls)
    await key(page, '开始出题')
    await expect(page.getByRole('list', { name: '出题进度' })).toBeVisible()
    await expect(page.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
    expect(stages().slice(beforeStages)).toEqual(expect.arrayContaining(['preparing', 'drafting', 'checking', 'filtering']))
    expect(calls() - beforeCalls).toBe(3)
    for (let index = 0; index < 5; index++) {
      const radio = page.getByRole('radio').first()
      await tabTo(page, radio); await page.keyboard.press('Space')
      if (index === 1) await page.keyboard.press('ArrowDown')
      await key(page, '确认答案')
      await expect(page.getByText(index === 1 ? '× 这题答错了' : '✓ 答对了', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '下一题', exact: true })).toBeFocused()
      if (index === 0) {
        const locate = page.getByRole('button', { name: /定位原文依据/ })
        await tabTo(page, locate); await page.keyboard.press('Enter')
        await expect(page.locator('.material5-located')).toBeVisible()
        await expect(page.locator('.material5-located')).toContainText('Léa')
        await captures(page, `${kind}-evidence`)
      }
      await key(page, '下一题')
    }
    const rewrite = page.getByRole('textbox', { name: '你的改写' })
    await tabTo(page, rewrite); await page.keyboard.type('Paul a beau travailler une heure, il ne termine pas.')
    await key(page, '看参考答案')
    await captures(page, `${kind}-rewrite`)
    await key(page, '自评已掌握')
    await expect(page.getByRole('button', { name: '查看小结', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('6 条材料练习记录已保存。')).toBeVisible()
    await expect(page.getByText('自动判分 4 / 5 题答对。')).toBeVisible()
    await captures(page, `${kind}-summary`)
    const after = await records(page)
    expect((after.materialAttempts?.length ?? 0) - (before.materialAttempts?.length ?? 0)).toBe(6)
    expect(after.attempts).toEqual(before.attempts)
    expect(after.mainline).toEqual(before.mainline)
    const count = calls()
    await page.reload(); await key(page, '出题练习')
    await expect(page.getByText('已读取本机缓存。')).toBeVisible()
    expect(calls()).toBe(count)
  })
}
test('阶段 8a OCR 自评、取消、拒绝客户端正文', async ({ page }) => {
  test.setTimeout(120_000)
  const id = 'article-bbbbbbbbbbbbbb'
  await page.goto(`/#/library/cahiers/${id}`)
  await key(page, '出题练习')
  await expect(page.getByText('识别文字，待核对 · 不自动判分')).toBeVisible()
  await key(page, '开始出题'); await key(page, '取消出题')
  await expect(page.getByText('已取消，可以继续阅读或重新出题。')).toBeVisible()
  await key(page, '开始出题')
  await tabTo(page, page.getByRole('radio').first()); await page.keyboard.press('Space')
  await key(page, '看参考答案')
  await expect(page.getByText('参考答案 · 请自行核对')).toBeVisible()
  await key(page, '自评需再练')
  const record = (await records(page)).materialAttempts?.at(-1)
  expect(record).toMatchObject({ accuracy: 'ocr', grading: 'self', selfAssessment: 'again' })
  expect(record).not.toHaveProperty('correct')
  const bad = await page.request.post('/api/material-questions', { data: { kind: 'cahiers', id, text: '客户端自编正文' } })
  expect(bad.status()).toBe(400)
  const cache = await page.request.post('/api/material-questions/cache', { data: { kind: 'cahiers', id } })
  expect(await cache.json() as MaterialQuestions).toMatchObject({ status: 'ready', cached: true })
})
