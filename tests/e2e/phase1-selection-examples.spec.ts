import { waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { chooseDaily, exampleId, exampleState, validateExampleEvent, type ExampleEvent } from '../../src/learn/examples.mjs'
import { sourceKey } from '../../src/learn/sourceRef.mjs'
import type { SourceRef } from '../../src/learn/sourceRef.mjs'
interface TextOverride { key: string; sourceRef: SourceRef; original: string; text: string; accuracy: 'ocr-verified'; at: string }

const doc = JSON.parse(readFileSync(new URL('../../content/literature/daudet-chevre.json', import.meta.url), 'utf8')) as { id: string; title: string; paragraphs: string[] }
const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim()
const original = normalize(doc.paragraphs[1])
const edited = original.replace('Tu', 'Il')
const ocrArticle = {
  issue: { id: 'issue-phase1', documentId: 'issue-phase1', title: 'Texte de test', number: '1', textSource: 'ocr' },
  article: { id: 'article-phase1', issueId: 'issue-phase1', title: 'La rivière', author: 'Test', level: 'B1', pages: [1], readMinutes: 1, cadenceDays: 1, wordCount: 20, focusZh: '', questionZh: '',
    spreads: [{ page: 1, text: 'Elle marche près de la riviere avec son amie.', wordCount: 10 }] },
  originalUrl: '', sequence: { index: 1, total: 1 },
}
interface TranslationInput { selection: string; context: string; mode?: 'sentence' }

/** Browser flows use a persistent in-test event log and mocked AI. Every API is
 * intercepted: this spec cannot read or write the learner's/private directories.
 * Disk persistence and the production route handlers are covered by server tests.
 */
async function services(page: Page, initial: ExampleEvent[] = []) {
  const events = [...initial]
  const overrides: TextOverride[] = []
  const translations: TranslationInput[] = []
  let failTranslation = false
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url())
    const ok = (json: unknown, status = 200) => route.fulfill({ status, json })
    if (url.pathname === '/api/learn/records') return ok({ directory: '/tmp/phase1-mock', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] })
    if (url.pathname === '/api/learn/reading') return ok({ ...request.postDataJSON() as object, at: new Date().toISOString() }, 201)
    if (url.pathname === '/api/learn/words') return ok([])
    if (url.pathname === '/api/external/frhelper/status') return ok({ available: false })
    if (url.pathname === '/api/library/cahiers/article') return ok(ocrArticle)
    if (url.pathname === '/api/learn/examples') {
      if (request.method() === 'POST') {
        const event = validateExampleEvent(request.postDataJSON())
        events.push(event); return ok(event, 201)
      }
      return ok(exampleState(events))
    }
    if (url.pathname === '/api/learn/examples/daily') {
      const input = request.postDataJSON() as { date: string; sessionId: string; at: string }
      const state = exampleState(events)
      if (!state.daily[input.date]) {
        const item = chooseDaily(state, input.date)
        const fallback = { kind: 'literature' as const, id: doc.id, label: doc.title, paragraph: 6 }
        const text = 'Ni les caresses de leur maître, ni la peur du loup, rien ne les retenait.'
        const id = item?.exampleId ?? await exampleId(fallback, text)
        events.push(validateExampleEvent({ type: 'daily', exampleId: id, itemId: id, sourceRef: item?.sourceRef ?? fallback,
          ...input, ...(!item ? { text, anchor: text } : {}) }))
      }
      return ok(exampleState(events), 201)
    }
    if (url.pathname === '/api/content/overrides') {
      if (request.method() === 'POST') {
        const input = request.postDataJSON() as TextOverride
        const row: TextOverride = { ...input, key: sourceKey(input.sourceRef), accuracy: 'ocr-verified', at: new Date().toISOString() }
        overrides.push(row); return ok(row, 201)
      }
      return ok([...new Map(overrides.filter((o) => o.key === url.searchParams.get('key')).map((o) => [o.original, o])).values()])
    }
    if (url.pathname === '/api/translate/selection') {
      const input = request.postDataJSON() as TranslationInput
      translations.push(input)
      if (failTranslation) return ok({ error: '测试：翻译暂时不可用。' }, 502)
      return ok({ kind: 'sentence', selection: input.selection, lemma: '', partOfSpeech: '', gender: '', meaningZh: '', translationZh: '他仍然沿着熟悉的小路向前走。', noteZh: '', cached: false })
    }
    return ok({ error: '此测试未配置该接口。' }, 503)
  })
  return { events, overrides, translations, fail: (value: boolean) => { failTranslation = value } }
}
async function tabTo(page: Page, target: Locator) {
  for (let index = 0; index < 80; index++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘没有到达目标控件。')
}
async function selectParagraph(page: Page, number: number) {
  const paragraph = page.locator(`[data-paragraph="${number}"] > p`)
  await paragraph.scrollIntoViewIfNeeded()
  await paragraph.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  const translate = page.getByRole('toolbar', { name: '划词工具' }).getByRole('button', { name: '翻译' })
  await expect(translate).toBeVisible()
  await tabTo(page, translate); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '修改划选文字' })).toBeFocused()
}
/** 今日例句 sits at the foot of 今天's 今日复利 zone (redesign 1206; no widget screen any more). */
async function openTodayWidgets(page: Page) {
  const compound = page.getByRole('region', { name: '今日复利' })
  await expect(compound).toBeVisible()
  return compound.getByRole('region', { name: '今日例句' })
}
async function shot(page: Page, name: string) {
  await waitForSidebarSettled(page)
  mkdirSync('artifacts/phase1', { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  // A page change leaves the old page fading out on top (shell/PageStage.tsx) for 150 ms: measure the page at rest.
  await waitForAnimationsSettled(page)
  expect(await page.locator('.main3').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  const { width, height } = page.viewportSize()!
  await page.screenshot({ path: `artifacts/phase1/${name}-${width}x${height}.png`, caret: 'hide' })
}
async function axe(page: Page) {
  await waitForAnimationsSettled(page)
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const result = await new AxeBuilder({ page }).analyze()
  // Soft: a violation fails the test but does not hide the rest of the flow.
  expect.soft(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
}

for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
  test(`phase1 collection, marks, library, recall and daily ${viewport.width}x${viewport.height}`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize(viewport)
    // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // Clock fixture changes the user's local day and recorded event times.
    await page.clock.setFixedTime(new Date('2026-10-24T12:00:00Z'))
    const state = await services(page)
    await page.goto(`/#/library/literature/${doc.id}`)
    await expect(page.getByRole('heading', { name: doc.title })).toBeVisible()
    await selectParagraph(page, 1)
    const editor = page.getByRole('textbox', { name: '修改划选文字' })
    await editor.fill(edited); await editor.press('Enter')
    await expect.poll(() => state.translations.at(-1)?.selection).toBe(edited)
    await expect(page.getByText('他仍然沿着熟悉的小路向前走。')).toBeVisible()
    await shot(page, 'selection-editor'); await axe(page)
    await tabTo(page, page.getByRole('button', { name: '下划线', exact: true })); await page.keyboard.press('Enter')
    await expect(page.getByText('已保存例句（下划线）。')).toBeVisible()
    await expect.poll(() => state.events.some((e) => e.type === 'translate')).toBe(true)
    const saved = state.events.find((e) => e.type === 'collect')!
    expect(saved).toMatchObject({ text: edited, anchor: original, sourceRef: { kind: 'literature', id: doc.id, paragraph: 1 }, style: 'underline' })
    expect(state.overrides).toHaveLength(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // Add the second visual style without changing the chosen first sentence.
    await selectParagraph(page, 0)
    await tabTo(page, page.getByRole('button', { name: '底色', exact: true })); await page.keyboard.press('Enter')
    await expect(page.getByText('已保存例句（底色）。')).toBeVisible()
    await page.keyboard.press('Escape')
    // Close/reopen the route and then reload: marks must be reconstructed from events.
    await page.goto('/#/examples')
    await expect(page.getByRole('heading', { name: '例句库' })).toBeVisible()
    await page.goto(`/#/library/literature/${doc.id}`); await page.reload()
    await expect(page.locator('[data-paragraph="1"] .is-underline')).toHaveText(normalize(doc.paragraphs[1]))
    await expect(page.locator('[data-paragraph="0"] .is-highlight')).toHaveText(doc.paragraphs[0])
    await shot(page, 'paragraph-marks')
    // 我的 › 例句 is the example library itself; its count sits in the toolbar.
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).click()
    await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '例句', exact: true }).click()
    await expect(page).toHaveURL(/#\/examples$/)
    await expect(page.getByRole('banner', { name: '学习工具栏' })).toContainText('2 句 · 收藏 0 句')
    // A row is named by the sentence followed by its source.
    await page.getByRole('list', { name: '例句列表', exact: true }).getByRole('button', { name: new RegExp(`^${edited.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`) }).click()
    const row = page.locator('.example3-row').filter({ hasText: edited })
    await expect(row).toContainText('他仍然沿着熟悉的小路向前走。')
    await tabTo(page, row.getByRole('button', { name: '收藏', exact: true })); await page.keyboard.press('Enter')
    await expect(row.getByRole('button', { name: '取消收藏' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /例句回想/ })).toHaveCount(0)
    await shot(page, 'examples-list'); await axe(page)
    await row.getByRole('link', { name: '回到原文' }).click()
    await expect(page.locator('[data-paragraph="1"]')).toBeFocused()
    await expect(page.locator('[data-paragraph="1"]')).toBeInViewport()
    await page.goto('/#/')
    const daily = await openTodayWidgets(page)
    await expect(daily).toContainText(edited)
    await expect(daily.getByText('他仍然沿着熟悉的小路向前走。')).toBeHidden()
    await daily.scrollIntoViewIfNeeded()
    await shot(page, 'daily-example')
    await tabTo(page, daily.getByRole('button', { name: '看中文', exact: true })); await page.keyboard.press('Enter')
    await expect(daily.getByRole('button', { name: '收起中文', exact: true })).toHaveAttribute('aria-expanded', 'true')
    await expect(daily.getByText('他仍然沿着熟悉的小路向前走。')).toBeVisible()
    await axe(page)
    await page.reload()
    await expect(daily).toContainText(edited)
    expect(state.events.filter((e) => e.type === 'daily')).toHaveLength(1)
    await page.clock.setFixedTime(new Date('2026-10-25T12:01:00Z'))
    await page.goto('/#/examples')
    await tabTo(page, page.getByRole('button', { name: '例句回想（1 条到期）' })); await page.keyboard.press('Enter')
    const recall = page.getByRole('region', { name: '例句回想' })
    await expect(recall).toContainText('他仍然沿着熟悉的小路向前走。')
    await expect(recall.getByText(edited, { exact: true })).toHaveCount(0)
    await shot(page, 'example-recall'); await axe(page)
    await tabTo(page, recall.getByRole('button', { name: '看原句' })); await page.keyboard.press('Enter')
    await expect(recall.getByText(edited, { exact: true })).toBeVisible()
    await tabTo(page, recall.getByRole('button', { name: '记得', exact: true })); await page.keyboard.press('Enter')
    await expect(page.getByText('这组例句回想完成了。')).toBeVisible()
    expect(state.events.at(-1)).toMatchObject({ type: 'review', result: 'remembered', exampleId: saved.exampleId })
    await page.getByRole('button', { name: '回到例句库' }).click()
    await expect(page.getByRole('button', { name: /例句回想/ })).toHaveCount(0)
  })

  test(`phase1 OCR override survives reselection ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const state = await services(page)
    await page.goto('/#/library/cahiers/article-phase1')
    await expect(page.getByRole('heading', { name: 'La rivière' })).toBeVisible()
    await selectParagraph(page, 0)
    const editor = page.getByRole('textbox', { name: '修改划选文字' })
    await editor.fill('Elle marche près de la rivière avec son amie.'); await editor.press('Enter')
    await expect.poll(() => state.overrides.length).toBe(1)
    await expect(page.getByText('文字已核对')).toBeVisible()
    await page.keyboard.press('Escape'); await page.reload()
    await selectParagraph(page, 0)
    await expect(editor).toHaveValue('Elle marche près de la rivière avec son amie.')
    await expect(page.getByText('文字已核对')).toBeVisible()
    await shot(page, 'ocr-editor'); await axe(page)
  })
}

test('phase1 failed translation keeps collection and can be retried from the library', async ({ page }) => {
  const state = await services(page)
  state.fail(true)
  await page.goto(`/#/library/literature/${doc.id}`)
  await selectParagraph(page, 1)
  await page.getByRole('button', { name: '下划线', exact: true }).click()
  await expect(page.getByText('已保存例句（下划线）。')).toBeVisible()
  await expect(page.getByText(/例句已保存，翻译未完成/)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/#/examples')
  await expect(page.locator('.example3-row').getByText(original, { exact: true })).toBeVisible()
  state.fail(false)
  await page.getByRole('button', { name: '补翻译' }).click()
  await expect(page.getByText('他仍然沿着熟悉的小路向前走。')).toBeVisible()
  expect(state.events.filter((e) => e.type === 'collect')).toHaveLength(1)
})

test('phase1 empty-library daily translation is cached and favorite promotes the suggestion', async ({ page }) => {
  const state = await services(page)
  await page.goto('/#/')
  const daily = await openTodayWidgets(page)
  await expect(daily.locator('.example3-fr')).toBeVisible()
  // Nothing is sent to translate until the learner asks for the Chinese (AI only on a click).
  await page.waitForTimeout(500)
  expect(state.translations).toHaveLength(0)
  await daily.getByRole('button', { name: '看中文' }).click()
  await expect.poll(() => state.events.filter((e) => e.type === 'translate').length).toBe(1)
  const sentence = await daily.locator('.example3-fr').innerText()
  expect(sentence.split(/\s+/u).length).toBeGreaterThanOrEqual(12)
  expect(sentence.split(/\s+/u).length).toBeLessThanOrEqual(30)
  await page.reload()
  await expect(daily.locator('.example3-fr')).toHaveText(sentence)
  // The translation was kept with the example: opening it again sends nothing.
  await daily.getByRole('button', { name: '看中文' }).click()
  await expect(daily.locator('.example3-daily-translation')).toBeVisible()
  expect(state.translations).toHaveLength(1)
  expect(exampleState(state.events).examples.filter((e) => e.collected)).toHaveLength(0)
  await daily.getByRole('button', { name: '收藏', exact: true }).click()
  await expect(daily.getByRole('button', { name: '取消收藏' })).toBeVisible()
  await page.goto('/#/examples')
  await expect(page.locator('.example3-row')).toContainText(sentence)
  await expect(page.locator('.example3-row')).toContainText('已收藏')
})
