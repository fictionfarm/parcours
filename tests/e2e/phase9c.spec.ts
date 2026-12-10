import { waitForSidebarSettled } from './support/shell'
import { expect, test, type Page, type TestInfo, type Locator } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pruningChunkId, resetPruningFixture } from '../../scripts/phase9c/fixture.mjs'
import { authoredChunks } from '../../scripts/phase9b/fixture.mjs'
import type { PruningOverview } from '../../src/learn/pruning.mjs'
import type { LearnRecords } from '../../src/v3/learn/types'

const learn = process.env.PARCOURS_PHASE9C_LEARN
test.skip(!learn, '请用 scripts/phase9c/run-e2e.sh 创建隔离自编档案')
test.beforeEach(async ({ page }) => {
  if (!learn) throw new Error('缺少阶段 9c 临时学习目录')
  await resetPruningFixture(learn)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (['http:', 'https:'].includes(url.protocol) && url.hostname !== '127.0.0.1') await route.abort()
    else await route.continue()
  })
  await page.route('**/api/learn/examples/daily', (route) => route.fulfill({ json: { examples: [], daily: {} } }))
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
})
async function keyboardTo(page: Page, control: Locator) {
  for (let i = 0; i < 160; i++) {
    if (await control.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
async function audit(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready)
  const axe = await new AxeBuilder({ page }).analyze()
  await info.attach(`${name}-axe`, { body: JSON.stringify(axe), contentType: 'application/json' })
  expect(axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
  expect(await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('.main3')!
    const bg = getComputedStyle(main).backgroundColor.match(/\d+/g)?.slice(0, 3).map(Number) ?? []
    return { noScroll: main.scrollHeight <= main.clientHeight + 1 && main.scrollWidth <= main.clientWidth + 1 && document.documentElement.scrollHeight <= innerHeight + 1,
      light: bg.length === 3 && bg.every((c) => c > 180) }
  })).toEqual({ noScroll: true, light: true })
  await waitForSidebarSettled(page)
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) {
  for (const collapsed of [false, true]) {
    test(`修剪 startup, CLI, keyboard restore and due recall ${viewport.width} ${collapsed ? 'collapsed' : 'expanded'}`, async ({ page }, info) => {
      if (!learn) throw new Error('没有隔离档案')
      await page.setViewportSize(viewport)
      await page.goto('/#/me')
      const records = await (await page.request.get('/api/learn/records')).json() as LearnRecords
      expect(records.pruning).toEqual([])
      const overview = await (await page.request.get('/api/learn/pruning')).json() as PruningOverview
      expect(overview.error).toBeUndefined()
      const list = overview.latest!
      const candidate = list.candidates.find((c) => c.object.id === pruningChunkId)!
      expect(candidate.category).toBe('retire')
      expect(await readFile(join(learn, `pruning/lists/${list.id}.md`), 'utf8')).toContain('来源统计')
      const original = await readFile(join(learn, 'fluency.jsonl'), 'utf8')
      const input = join(learn, 'phase9c-authored-decisions.json')
      await writeFile(input, JSON.stringify([{ candidateId: candidate.id, action: 'retire', reason: '自编夹具：四次都能及时回想。' }]))
      const cli = (...args: string[]) => promisify(execFile)(process.execPath, ['scripts/phase9c/pruning.mjs', 'decide', '--learn', learn, '--list', list.id, '--input', input, ...args])
      await cli()
      expect((await (await page.request.get('/api/learn/pruning')).json() as PruningOverview).decisions).toEqual([])
      await cli('--apply')
      await page.reload()
      const toggle = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏', exact: true })
      if (await toggle.count()) { await keyboardTo(page, toggle); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      await keyboardTo(page, page.getByRole('tab', { name: '词汇', exact: true }))
      await page.keyboard.press('End')
      await expect(page.getByRole('tab', { name: '修剪', selected: true })).toBeFocused()
      await expect(page.getByText(/已执行 1 条/)).toBeVisible()
      await expect(page.getByText('已会，不再复习', { exact: true })).toBeVisible()
      await expect(page.getByRole('tabpanel', { name: '修剪', exact: true })).toContainText(`${authoredChunks[0].fr} · ${authoredChunks[0].zh}`)
      await expect(page.getByRole('tabpanel', { name: '修剪', exact: true })).not.toContainText(pruningChunkId)
      // 我的 (UI v7) also has the overview's 对比 table, so look in the 修剪 panel's source table.
      await expect(page.getByRole('tabpanel', { name: '修剪', exact: true }).getByRole('table')).toContainText('Livre inventé')
      await audit(page, info, 'pruning-applied')
      // Prove the decision changes the real review planner before restoring it.
      await page.goto('/#/fluency?mode=chunks&due=1')
      await expect(page.getByText('今天没有到期语块。', { exact: true })).toBeVisible()
      await page.goto('/#/me?tab=修剪')
      const restore = page.getByRole('button', { name: `恢复${authoredChunks[0].fr} · ${authoredChunks[0].zh}`, exact: true })
      await keyboardTo(page, restore)
      await page.keyboard.press('Enter')
      await expect(page.getByText('已恢复，原有学习记录已保留。')).toBeVisible()
      await expect(page.getByRole('heading', { name: '修剪', exact: true })).toBeFocused()
      await expect(page.getByText('目前没有生效的决定。')).toBeVisible()
      await audit(page, info, 'pruning-restored')
      const after = await (await page.request.get('/api/learn/pruning')).json() as PruningOverview
      expect(after.decisions).toHaveLength(2)
      expect(after.decisions[1]).toMatchObject({ action: 'undo', undoOf: after.decisions[0].id, executor: 'learner' })
      expect(await readFile(join(learn, 'fluency.jsonl'), 'utf8')).toBe(original)
      await page.goto('/#/fluency?mode=chunks&due=1')
      await expect(page.getByRole('textbox', { name: '写出法语语块' })).toBeFocused()
      await expect(page.getByText('带着微笑', { exact: true })).toBeVisible()
      await page.reload()
      await expect(page.getByText('带着微笑', { exact: true })).toBeVisible()
      await audit(page, info, 'review-restored')
    })
  }
}
