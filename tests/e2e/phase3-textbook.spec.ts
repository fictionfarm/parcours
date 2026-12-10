import { waitForSidebarSettled } from './support/shell'
import { openPlayerControls } from './support/player'
import { hasContentFixture } from './support/contentFixture'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'

// Real textbook/progress/override APIs with an authored disk library and an
// isolated learn directory. Only the AI translation is mocked; no model calls.
const screenshots = resolve('tmp/phase3/screenshots')
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab 未到达 ${await target.getAttribute('aria-label') ?? await target.textContent()}`)
}
async function enter(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function openMore(page: Page) {
  const more = page.getByRole('button', { name: '更多', exact: true })
  if (await more.getAttribute('aria-expanded') !== 'true') await enter(page, more)
}
async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).analyze()
  expect(result.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([])
}
async function translation(page: Page) {
  await page.route('**/api/translate/selection', async (route) => {
    const input = route.request().postDataJSON() as { selection: string }
    await route.fulfill({ json: { kind: 'sentence', selection: input.selection, lemma: '', partOfSpeech: '', gender: '', meaningZh: '', translationZh: '卡米耶看着花园。窗户开着。', noteZh: '', cached: false } })
  })
}
async function jump(page: Page, value: string) {
  await openMore(page)
  const input = page.getByRole('textbox', { name: '印刷页码' })
  await tabTo(page, input); await page.keyboard.press('Meta+A'); await page.keyboard.type(value); await page.keyboard.press('Enter')
}
/** The close button sits in the controls' corner, before the progress bar the panel focuses first. */
async function closeAudio(page: Page) {
  const close = (await openPlayerControls(page)).getByRole('button', { name: '关闭音频', exact: true })
  for (let i = 0; i < 5 && !await close.evaluate((el) => el === document.activeElement); i++) await page.keyboard.press('Shift+Tab')
  await expect(close).toBeFocused(); await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: '音频播放' })).toHaveCount(0)
}
function surface(page: Page, number: number) { return page.getByRole('region', { name: `教材页面 p.${number}`, exact: true }) }
async function selectParagraph(page: Page, number = 2) {
  const paragraph = surface(page, number).locator('.textbook3-paragraph').first()
  await enter(page, paragraph)
  await expect(page.getByRole('toolbar', { name: '划词工具' })).toBeVisible()
  await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: '翻译', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: '划词翻译' })).toBeVisible()
}

test.skip(!hasContentFixture('phase3'), '需要阶段 3 自编夹具：scripts/phase3/run-e2e.sh。禁止使用真实教材库。')
test.beforeAll(() => {
  mkdirSync(screenshots, { recursive: true })
})
for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
  test(`教材 HTML 键盘全流程与截图 ${viewport.width}×${viewport.height}`, async ({ page, request }) => {
    await page.setViewportSize(viewport); await translation(page)
    await page.goto('/#/library')
    // 书架 (UI v7) shows one item per shelf; 「全部」 in the 课本 shelf opens the textbook shelf.
    await enter(page, page.getByRole('main').getByRole('region', { name: '课本', exact: true }).getByRole('link', { name: '全部', exact: true }))
    await expect(page.getByText(/Édition numérique interactive de test/)).toHaveCount(0)
    // A book already opened (the other viewport's run) leads the shelf and opens at its last page;
    // the toolbar's 「返回目录」 then leads to the same contents, which offer 「继续读」.
    const book = page.getByRole('link', { name: /Livre inventé B1/ })
    const resumes = /\/latelier-b1\/\d+$/u.test(await book.getAttribute('href') ?? '')
    await enter(page, book)
    if (resumes) {
      await expect(page).toHaveURL(/\/library\/textbooks\/latelier-b1\/\d+/u)
      await enter(page, page.getByRole('link', { name: '返回目录', exact: true }))
    }
    await expect(page.getByRole('heading', { name: 'Livre inventé B1' })).toBeVisible()
    await expect(page.getByRole('link', { name: '返回课本', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /^继续读 p\.\d+$/u })).toHaveCount(resumes ? 1 : 0)
    await expect(page.getByRole('link', { name: 'La fabrique · p.2', exact: true })).toBeVisible()
    await enter(page, page.getByRole('button', { name: 'Sommaire', exact: true }))
    await expect(page.getByRole('link', { name: 'Sommaire · p.4', exact: true })).toBeVisible()
    await enter(page, page.getByRole('button', { name: '未标页码和单元的媒体', exact: true }))
    await expect(page.getByRole('button', { name: '播放 Piste 42', exact: true })).toBeVisible()
    await enter(page, page.getByRole('button', { name: /Unité 1 · Le jardin inventé/ }))
    await enter(page, page.getByRole('link', { name: /Unité 1 · Le jardin inventé/ }))
    await jump(page, '2')
    await expect(surface(page, 2).locator('.textbook3-paragraph')).toHaveCount(2)
    const frame = surface(page, 2).locator('iframe')
    await expect(frame).toHaveAttribute('sandbox', 'allow-same-origin')
    expect(await page.evaluate(() => '__publisherScriptRan' in window)).toBe(false)
    const response = await request.get('/api/textbooks/latelier-b1/pages/2')
    for (const value of ["script-src 'none'", "connect-src 'none'", "frame-ancestors 'self'"]) expect(response.headers()['content-security-policy']).toContain(value)
    const count = viewport.width >= 1400 ? 2 : 1
    await expect(page.locator('.textbook3-page')).toHaveCount(count)
    const side = page.getByRole('complementary', { name: '本页和本单元媒体' })
    await expect(side.getByRole('button', { name: '播放 Piste 1', exact: true })).toBeVisible()
    await expect(side.getByRole('button', { name: '播放 Piste 2', exact: true })).toHaveCount(count === 2 ? 1 : 0)
    await expect(side.getByRole('button', { name: '播放 Piste 3', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /播放 Piste (42|43)$/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Édition numérique')
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
    await waitForSidebarSettled(page)
    const box = await surface(page, 2).boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
    expect(await page.locator('.main3').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: join(screenshots, `reader-${viewport.width}x${viewport.height}.png`) })
    await axe(page)
    await tabTo(page, page.getByLabel('教材翻页区', { exact: true })); await page.keyboard.press('ArrowRight')
    await expect(page).toHaveURL(new RegExp(`/${count === 2 ? 4 : 3}$`))
    await page.keyboard.press('Home'); await expect(page).toHaveURL(/\/2$/u)
    await page.keyboard.press('End'); await expect(page).toHaveURL(/\/4$/u)
    await jump(page, '999')
    await expect(page.getByText('书里没有这个印刷页码。')).toBeVisible()
    await jump(page, '2')
    await selectParagraph(page)
    const card = page.getByRole('dialog', { name: '划词翻译' })
    await expect(card).toContainText('Livre inventé B1 · U1 · p.2')
    await expect(card.getByRole('textbox', { name: '修改划选文字' })).toHaveValue('Camille regarde le jardin. La fenêtre est ouverte.')
    await enter(page, card.getByRole('button', { name: '下划线', exact: true }))
    await expect(card.getByText('已保存例句（下划线）。')).toBeVisible()
    await page.keyboard.press('Escape'); await expect(card).toHaveCount(0)
    const audio = surface(page, 2).getByRole('button', { name: '播放 Piste 1', exact: true })
    await enter(page, audio)
    if (await page.getByRole('button', { name: '展开左栏' }).isVisible()) await enter(page, page.getByRole('button', { name: '展开左栏' }))
    await waitForSidebarSettled(page, false)
    const bar = page.getByRole('region', { name: '音频播放' })
    await expect(bar.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
    await tabTo(page, page.getByLabel('教材翻页区', { exact: true }))
    await page.keyboard.press('Shift+ArrowRight')
    await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(9)
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Space'); await expect(bar.getByRole('button', { name: '播放', exact: true })).toBeVisible()
    await page.keyboard.press('Space'); await expect(bar.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
    await page.keyboard.press('ArrowRight'); await expect(bar).toBeVisible()
    await expect.poll(() => page.locator('audio').evaluate((el) => !(el as HTMLAudioElement).paused)).toBe(true)
    await jump(page, '2')
    await closeAudio(page)
    const image = surface(page, 2).getByRole('button', { name: '放大图片 1 · p.2' })
    await enter(page, image)
    await expect(page.getByRole('dialog', { name: '图片 1 · p.2' })).toBeVisible()
    await page.keyboard.press('Escape'); await expect(image).toBeFocused()
    const video = surface(page, 2).getByRole('button', { name: '播放 视频 1', exact: true })
    await enter(page, video)
    const layer = page.getByRole('dialog', { name: '视频 1', exact: true })
    await expect(layer.getByRole('button', { name: '字幕：关' })).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => layer.locator('video').evaluate((el) => (el as HTMLVideoElement).textTracks[0]?.mode)).toBe('disabled')
    await enter(page, layer.getByRole('button', { name: '字幕：关' }))
    await expect.poll(() => layer.locator('video').evaluate((el) => (el as HTMLVideoElement).textTracks[0]?.mode)).toBe('showing')
    await axe(page); await page.keyboard.press('Escape'); await expect(video).toBeFocused()
    await openMore(page)
    await enter(page, page.getByRole('button', { name: count === 2 ? '双页' : '单页', exact: true }))
    await page.reload(); await expect(page.locator('.textbook3-page')).toHaveCount(count === 2 ? 1 : 2)
    await page.goto('/#/examples')
    const row = page.locator('.example3-row').filter({ hasText: 'Camille regarde le jardin.' }).first()
    await expect(row).toContainText('Livre inventé B1 · U1 · p.2')
    await enter(page, row.getByRole('link', { name: '回到原文' }))
    await expect(page).toHaveURL(/\/library\/textbooks\/latelier-b1\/2\?/u)
    const result = await request.get('/api/learn/textbook/progress')
    const progress = await result.json() as Record<string, { units: Record<string, { viewed: number }> }>
    expect(progress['latelier-b1'].units['1'].viewed).toBe(3)
  })

  test(`教材 扫描页、修改框和放大 ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await translation(page)
    await page.goto('/#/library/textbooks/latelier-a1/2')
    await expect(surface(page, 2).locator('img.textbook3-scan')).toBeVisible()
    await expect(surface(page, 2).locator('iframe')).toHaveCount(0)
    await selectParagraph(page)
    const card = page.getByRole('dialog', { name: '划词翻译' })
    const editor = card.getByRole('textbox', { name: '修改划选文字' })
    await expect(editor).toBeEnabled()
    await page.keyboard.press('Meta+A'); await page.keyboard.type('Camille observe le jardin. La fenêtre est ouverte.'); await page.keyboard.press('Enter')
    await expect(card.getByText('文字已核对')).toBeVisible()
    await page.keyboard.press('Escape'); await page.reload(); await selectParagraph(page)
    await expect(card.getByRole('textbox', { name: '修改划选文字' })).toHaveValue('Camille observe le jardin. La fenêtre est ouverte.')
    await page.keyboard.press('Escape')
    const before = await surface(page, 2).boundingBox()
    await enter(page, page.getByRole('button', { name: '放大', exact: true }))
    await expect(page.getByRole('button', { name: '还原' })).toHaveAttribute('aria-pressed', 'true')
    expect((await surface(page, 2).boundingBox())!.height).toBeCloseTo(before!.height * 2, 0)
    await page.keyboard.press('Escape'); await expect(page.getByRole('button', { name: '放大', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await enter(page, page.getByRole('button', { name: '播放 Piste 1', exact: true }))
    if (await page.getByRole('button', { name: '展开左栏' }).isVisible()) await enter(page, page.getByRole('button', { name: '展开左栏' }))
    await waitForSidebarSettled(page, false)
    await expect(page.getByRole('region', { name: '音频播放' })).toBeVisible()
    await waitForSidebarSettled(page)
    await page.screenshot({ path: join(screenshots, `scan-audio-${viewport.width}x${viewport.height}.png`) })
    await axe(page)
  })

  for (const level of ['b1', 'b2']) {
    test(`教材 ${level.toUpperCase()} 整页放大后划选与热点 ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport); await translation(page)
      await page.goto(`/#/library/textbooks/latelier-${level}/2`)
      const first = surface(page, 2)
      const line = first.locator('.textbook3-line').first()
      await expect(line).toBeVisible()
      const targets = [first.locator('iframe'), line, first.locator('.textbook3-picture'), ...await first.locator('.textbook3-media').all()]
      expect(targets).toHaveLength(5)
      const before = await first.boundingBox()
      const boxes = await Promise.all(targets.map((target) => target.boundingBox()))
      await enter(page, page.getByRole('button', { name: '放大', exact: true }))
      await expect(page.getByRole('button', { name: '还原', exact: true })).toHaveAttribute('aria-pressed', 'true')
      const after = await first.boundingBox()
      expect(after!.height).toBeCloseTo(before!.height * 2, 0)
      expect(after!.width).toBeCloseTo(before!.width * 2, 0)
      for (const [index, target] of targets.entries()) {
        const box = (await target.boundingBox())!, old = boxes[index]!
        expect(box.x - after!.x).toBeCloseTo((old.x - before!.x) * 2, 0)
        expect(box.y - after!.y).toBeCloseTo((old.y - before!.y) * 2, 0)
        expect(box.width).toBeCloseTo(old.width * 2, 0)
        expect(box.height).toBeCloseTo(old.height * 2, 0)
      }
      const viewportArea = page.getByLabel('教材翻页区', { exact: true })
      expect(await viewportArea.evaluate((el) => getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight)).toBe(true)
      expect(await page.locator('.main3').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await waitForSidebarSettled(page)
      await page.screenshot({ path: join(screenshots, `${level}-zoom-${viewport.width}x${viewport.height}.png`) })
      await selectParagraph(page)
      const card = page.getByRole('dialog', { name: '划词翻译' })
      await expect(card).toContainText(`Livre inventé ${level.toUpperCase()} · U1 · p.2`)
      await expect(card.getByRole('textbox', { name: '修改划选文字' })).toHaveValue('Camille regarde le jardin. La fenêtre est ouverte.')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: '还原', exact: true })).toHaveAttribute('aria-pressed', 'true')
      const picture = first.getByRole('button', { name: '放大图片 1 · p.2' })
      await picture.click() // Pointer hit testing after scale and scrolling.
      await expect(page.getByRole('dialog', { name: '图片 1 · p.2' })).toBeVisible()
      await page.keyboard.press('Escape'); await expect(picture).toBeFocused()
      await first.getByRole('button', { name: '播放 Piste 1', exact: true }).click()
      if (await page.getByRole('button', { name: '展开左栏' }).isVisible()) await enter(page, page.getByRole('button', { name: '展开左栏' }))
      await waitForSidebarSettled(page, false)
      const bar = page.getByRole('region', { name: '音频播放' })
      await expect(bar).toContainText('Piste 1')
      await expect(bar.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
      await closeAudio(page)
      await axe(page)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: '放大', exact: true })).toHaveAttribute('aria-pressed', 'false')
      await enter(page, page.getByRole('button', { name: '放大', exact: true }))
      await enter(page, page.getByRole('button', { name: '还原', exact: true }))
      expect((await first.boundingBox())!.height).toBeCloseTo(before!.height, 0)
    })
  }
}
test('教材 练习册按单元播放音频', async ({ page }) => {
  await page.goto('/#/library/textbooks')
  const entry = page.getByRole('link', { name: /Cahier inventé B1/ })
  await expect(entry).toContainText('练习册音频'); await enter(page, entry)
  await expect(page.getByRole('heading', { name: 'Unité 1' })).toBeVisible()
  await enter(page, page.getByRole('button', { name: '播放 Piste 1', exact: true }))
  await expect(page.getByRole('region', { name: '音频播放' })).toBeVisible()
  await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
  await axe(page)
})
