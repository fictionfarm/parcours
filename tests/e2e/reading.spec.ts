import { waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import { mockMainline } from './support/mainline'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'

const doc = JSON.parse(readFileSync(new URL('../../content/literature/daudet-chevre.json', import.meta.url), 'utf8')) as { id: string; title: string; author: string; level: string; paragraphs: string[] }
const cahiers = {
  date: '2026-10-20',
  issue: { id: 'cahiers-000000000000', title: 'Revue fictive', number: '1', documentId: 'cahiers-000000000000' },
  article: { id: 'article-00000000000000', issueId: 'cahiers-000000000000', title: 'Une salle ouverte', author: 'Exemple', level: 'B1', pages: [5],
    readMinutes: 2, cadenceDays: 1, wordCount: 30, focusZh: '', questionZh: '',
    spreads: [{ page: 5, text: 'Le cinéma ne disparaît pas : il se déplace vers d’autres salles. Les spectateurs retrouvent leurs amis avant la séance.', wordCount: 22 }] },
  originalUrl: '', sequence: { index: 1, total: 1 },
}
interface ExplainRequest { text: string; context: string }
interface SavedFlag { itemId: string; note?: string; at: string }
const cacheKey = (text: string, provider: 'deepseek' | 'claude' | 'codex' = 'deepseek') => createHash('sha256').update(`reading-explain-v3-${provider}\u0000${text}`).digest('hex')
interface SavedReading {
  kind: 'section' | 'free'; source: 'literature'; docId: string; from: number; to: number; words: number
  seconds: number; lookups: number; sessionId: string; at: string
}
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
/** 今天 (UI v7): the four lines are tabs over one panel; the 输入 tab is the first line. */
const session = (page: Page) => page.getByRole('region', { name: '核心一局四条线' })
const inputTab = (page: Page) => session(page).getByRole('tab', { name: /^输入/ })

async function mockServices(page: Page, generationService: 'claude' | 'codex' = 'claude') {
  const state = { directory: '/tmp/parcours-step4a-test', settings: { dailyMinutes: 35, reasoningEffort: 'medium', generationService }, attempts: [], flags: [] as SavedFlag[], fluency: [] as object[], reading: [] as SavedReading[] }
  const explanations: ExplainRequest[] = []
  const providerFor = (text: string) => state.flags.some((flag) =>
    flag.itemId === `explain:${cacheKey(text)}` || flag.itemId === `explain:${cacheKey(text, generationService)}`) ? generationService : 'deepseek'
  // All services in this spec are mocked; private files and AI providers are never accessed.
  await page.route('**/api/**', (route) => route.fulfill({ status: 501, json: { error: '测试未配置此接口。' } }))
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/learn/flags', async (route) => {
    const flag = { ...route.request().postDataJSON() as Omit<SavedFlag, 'at'>, at: new Date().toISOString() }
    state.flags.push(flag)
    await route.fulfill({ status: 201, json: flag })
  })
  await page.route('**/api/learn/reading', async (route) => {
    const record = { ...route.request().postDataJSON() as SavedReading, at: new Date().toISOString() }
    state.reading.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  await page.route('**/api/reading/explain/status', (route) => {
    const { text } = route.request().postDataJSON() as { text: string }
    const provider = providerFor(text)
    return route.fulfill({ json: { provider, cacheKey: cacheKey(text, provider) } })
  })
  await page.route('**/api/reading/explain', async (route) => {
    const request = route.request().postDataJSON() as ExplainRequest
    explanations.push(request)
    const provider = providerFor(request.text)
    await route.fulfill({ json: { provider, cacheKey: cacheKey(request.text, provider), meaningZh: '这里是这一段的中文意思。', notes: [{ fr: request.text.slice(0, 20), zh: '这个结构说明句子中动作与叙述的关系。' }] } })
  })
  await page.route('**/api/library/cahiers/daily**', (route) => route.fulfill({ json: cahiers }))
  await page.route('**/api/translate/selection', (route) => route.fulfill({ json: {
    kind: 'lexical', selection: 'poète', lemma: 'poète', partOfSpeech: '名词', gender: 'm', meaningZh: '诗人', translationZh: '', noteZh: '',
  } }))
  await mockMainline(page, state, { input: { kind: 'reading', itemId: doc.id, title: doc.title, from: 1, to: 4 } })
  return { state, explanations }
}

async function shots(page: Page, name: string) {
  mkdirSync('artifacts/step4a', { recursive: true })
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    await waitForSidebarSettled(page)
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(1)
    await expect(page.locator('.app3')).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect.poll(() => page.locator('.app3').evaluate((element) => Math.round(element.getBoundingClientRect().height))).toBe(viewport.height)
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    expect(await page.evaluate(() => {
      const main = document.querySelector('.main3')!
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
    })).toBe(true)
    // Resize can leave a stale compositor frame even with a single shell in the
    // DOM. Save only after two successive viewport captures agree.
    let previous: Buffer | undefined
    let captured: Buffer | undefined
    await expect.poll(async () => {
      captured = await page.screenshot({ caret: 'hide', fullPage: false })
      const stable = previous?.equals(captured) ?? false
      previous = captured
      return stable
    }, { timeout: 5000, intervals: [100, 200, 300] }).toBe(true)
    writeFileSync(`artifacts/step4a/${name}-${viewport.width}x${viewport.height}.png`, captured!)
  }
}

/** Walk Tab order, rather than clicking the next action or assigning focus. */
async function tabTo(page: Page, target: Locator) {
  for (let count = 0; count < 160; count++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘焦点没有到达指定操作')
}

test('literature: shelf, ladder, keyboard explanation disclosure and Esc, with screenshots', async ({ page }) => {
  const { explanations } = await mockServices(page)
  await page.goto('/#/library')
  // 书架 opens on 课本; the toolbar's 「文学」 tab opens the whole literature shelf.
  await tabTo(page, page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '文学', exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '文学', exact: true, level: 1 })).toBeAttached()
  // Nothing read yet: no 「继续读」 lead, every work is a cover with its author and level.
  await expect(page.getByRole('main').getByRole('link', { name: /继续读/ })).toHaveCount(0)
  const books = page.getByRole('list', { name: '全部文学', exact: true }).getByRole('button')
  await expect(books).toHaveCount(4)
  await expect(books.first()).toContainText(doc.title)
  await expect(books.first()).toContainText(`${doc.author} · ${doc.level}`)
  await shots(page, 'literature-list')
  // A cover only selects; the shelf's right pane opens the chosen work.
  const work = books.first()
  await tabTo(page, work)
  await page.keyboard.press('Enter')
  await expect(work).toHaveAttribute('aria-pressed', 'true')
  await tabTo(page, page.getByRole('complementary', { name: `${doc.title} 里面` }).getByRole('link', { name: `打开 ${doc.title}`, exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: doc.title })).toBeVisible()
  await expect(nav(page)).toBeVisible()
  expect(explanations).toEqual([])
  const first = page.getByRole('button', { name: '讲解第 1 段', exact: true })
  await tabTo(page, first)
  await page.keyboard.press('Enter')
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  expect(explanations).toEqual([{ text: doc.paragraphs[0], context: doc.title }])
  await shots(page, 'literature-explanation')
  await page.keyboard.press('Escape')
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Enter')
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  expect(explanations).toHaveLength(1)
})

test('today input: successful lookup, saved section, returned result, reload and next section', async ({ page }) => {
  const { state } = await mockServices(page)
  state.fluency.push({ kind: 'shadow', textId: 'f-01', sentences: 7, seconds: 90, sessionId: 'f-today-test', at: new Date().toISOString() })
  await page.goto('/#/')
  await inputTab(page).click()
  await expect(inputTab(page)).toHaveAttribute('aria-selected', 'true')
  const inputPanel = session(page).getByRole('tabpanel', { name: /^输入/ })
  await expect(inputPanel).toContainText(`精读《${doc.title}》第 1–4 段`)
  await expect(inputPanel.getByRole('button', { name: '开始', exact: true })).toHaveClass(/primary/)
  await expect(page.getByRole('heading', { name: /^今天$/ })).toHaveCSS('outline-style', 'none')
  await shots(page, 'today-input-ready')
  await tabTo(page, inputPanel.getByRole('button', { name: '开始', exact: true }))
  // 今天 draws the keyboard focus ring as a box shadow (pages7.css .rd-today :focus-visible).
  expect(await inputPanel.getByRole('button', { name: '开始', exact: true }).evaluate((button) =>
    button.matches(':focus-visible') && getComputedStyle(button).boxShadow !== 'none')).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('.reading3-range.is-today').first()).toBeInViewport()
  await expect(page.locator('.reading3-range.is-today').first()).not.toBeFocused()
  await page.evaluate(() => document.fonts.ready)
  // The reader slides in from the side; select once it has come to rest.
  await waitForAnimationsSettled(page)
  // Select a real word in the French paragraph, then use the existing translation control.
  await page.locator('[data-paragraph="0"] > p').evaluate((paragraph) => {
    const node = paragraph.firstChild!
    const start = node.textContent!.indexOf('poète')
    const range = document.createRange()
    range.setStart(node, start); range.setEnd(node, start + 'poète'.length)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
    paragraph.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  const toolbar = page.getByRole('toolbar', { name: '划词工具' })
  await expect(toolbar).toBeVisible()
  // Observe the same DOM node continuously for a full second; an ordinary
  // auto-waited click must succeed without force or repeated reselection.
  expect(await toolbar.evaluate(async (element) => {
    const initial = element.getBoundingClientRect()
    const started = performance.now()
    return new Promise<boolean>((resolve) => {
      const frame = () => {
        const current = element.getBoundingClientRect()
        if (!element.isConnected || !current.width || Math.abs(current.x - initial.x) > 1 || Math.abs(current.y - initial.y) > 1) { resolve(false); return }
        if (performance.now() - started >= 1000) { resolve(true); return }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
  })).toBe(true)
  await toolbar.getByRole('button', { name: '翻译' }).click()
  await expect(page.getByRole('dialog', { name: '划词翻译' }).getByText('诗人')).toBeVisible()
  await expect(page.getByRole('dialog', { name: '划词翻译' })).toContainText('DeepSeek flash')
  await page.keyboard.press('Escape')
  await tabTo(page, page.getByRole('button', { name: '今天读完了' }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: /^今天$/ })).toBeFocused()
  await expect.poll(() => state.reading.length).toBe(1)
  const saved = state.reading[0]
  expect(saved).toMatchObject({ kind: 'section', source: 'literature', docId: doc.id, from: 1, lookups: 1 })
  expect(saved.seconds).toBeGreaterThan(0)
  expect(saved.to).toBe(4)
  expect(saved.words).toBeGreaterThan(0)
  await expect(inputTab(page)).toHaveAccessibleName(/^输入\s*，已完成/)
  // The only primary action is now the next line's: 语言聚焦 is the selected panel.
  await expect(page.locator('.btn3.primary')).toHaveCount(1)
  await expect(session(page).getByRole('tabpanel')).toHaveAccessibleName(/^语言聚焦/)
  await expect(session(page).getByRole('tabpanel').locator('.btn3.primary')).toHaveCount(1)
  await page.reload()
  await expect(inputTab(page)).toHaveAccessibleName(/^输入\s*，已完成/)
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  const start = page.locator('.reading3-range.is-today').first()
  await expect(start).toBeInViewport()
  await expect(start).not.toBeFocused()
  await expect(start.locator('[data-paragraph]')).toHaveAttribute('data-paragraph', String(saved.to))
  // The bundled supplemental-note row (phase 7c, placement "literature") sits above the reading area.
  const noteRow = await page.locator('.notes7c').evaluateAll((rows) => rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0))
  expect(await start.evaluate((element) => element.getBoundingClientRect().top) - noteRow).toBeLessThan(180)
  // The current paragraph must start at the top of the inner reading area,
  // without retaining the old page-level sticky-header gap.
  await expect.poll(() => start.evaluate((element) => Math.abs(element.getBoundingClientRect().top - element.closest('.reader-main')!.getBoundingClientRect().top))).toBeLessThan(2)
  // Reading records now live in 我的 › 档案, under 「读」.
  await nav(page).getByRole('link', { name: '我的', exact: true }).click()
  await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }).click()
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '读', exact: true }).click()
  const progress = page.getByRole('region', { name: '读到哪了' })
  await expect(progress.getByRole('heading', { name: '读到哪了', exact: true })).toBeVisible()
  await expect(progress.getByText(`读到第 ${saved.to} 段 / 共 ${doc.paragraphs.length} 段`)).toBeVisible()
})

test('reading save and explanation failures remain local and can be retried', async ({ page }) => {
  const { state } = await mockServices(page)
  let failExplain = true
  let failSave = true
  await page.route('**/api/reading/explain', async (route) => {
    if (failExplain) await route.fulfill({ status: 502, json: { error: 'DeepSeek 额度已经用完，请充值后重试。' } })
    else await route.fallback()
  })
  await page.route('**/api/learn/reading', async (route) => {
    if (failSave) await route.fulfill({ status: 500, json: { error: '磁盘暂时不可写。' } })
    else await route.fallback()
  })
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  await page.getByRole('button', { name: '讲解第 1 段', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('额度已经用完')
  failExplain = false
  await page.getByRole('button', { name: '重试讲解' }).click()
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  await page.getByRole('button', { name: '今天读完了' }).click()
  await expect(page.getByRole('alert')).toContainText('磁盘暂时不可写')
  expect(state.reading).toHaveLength(0)
  failSave = false
  await page.getByRole('button', { name: '重试保存阅读记录' }).click()
  await expect(page.getByRole('heading', { name: /^今天$/ })).toBeVisible()
  expect(state.reading[0].lookups).toBe(0)
  expect(state.reading).toHaveLength(1)
})

test('flagging an explanation keeps the confirmation until the next explicit expansion', async ({ page }) => {
  const { state, explanations } = await mockServices(page)
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  const button = page.getByRole('button', { name: '讲解第 1 段', exact: true })
  await button.click()
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  await page.getByRole('textbox', { name: '讲解问题备注（可选）' }).fill('原文已经有 seras。')
  await page.getByRole('button', { name: '这条讲解有问题', exact: true }).click()
  await expect(page.getByText('已标记，下次展开会重新讲解。')).toBeVisible()
  expect(state.flags).toMatchObject([{ itemId: `explain:${cacheKey(doc.paragraphs[0])}`, note: '原文已经有 seras。' }])
  expect(explanations).toHaveLength(1)
  await expect(page.getByText('这里是这一段的中文意思。')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  expect(explanations).toHaveLength(2)
})

test('a flagged explanation is regenerated by the chosen service (Claude) on reopening and stays with it after reload and another flag', async ({ page }) => {
  const { state } = await mockServices(page)
  let finish!: () => void
  const generation = new Promise<void>((resolve) => { finish = resolve })
  let waitForRedo = true
  await page.route('**/api/reading/explain', async (route) => {
    if (state.flags.length && waitForRedo) { waitForRedo = false; await generation }
    await route.fallback()
  })
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  const button = page.getByRole('button', { name: '讲解第 1 段', exact: true })
  await button.click()
  await expect(page.getByText('DeepSeek 讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
  await page.getByRole('button', { name: '这条讲解有问题', exact: true }).click()
  await expect(page.getByText('已标记，下次展开会重新讲解。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Claude 正在重新讲解…')).toBeVisible()
  finish()
  await expect(page.getByText('Claude 重新讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
  await shots(page, 'claude-explanation')
  await page.reload()
  await button.click()
  await expect(page.getByText('Claude 重新讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
  await page.getByRole('button', { name: '这条讲解有问题', exact: true }).click()
  await expect(page.getByText('已标记，下次展开会重新讲解。')).toBeVisible()
  expect(state.flags.at(-1)?.itemId).toBe(`explain:${cacheKey(doc.paragraphs[0], 'claude')}`)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Claude 重新讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
})

test('with Codex saved from before, a flagged explanation is not sent: the paragraph asks for a new choice in 设置', async ({ page }) => {
  const { explanations } = await mockServices(page, 'codex')
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  const button = page.getByRole('button', { name: '讲解第 1 段', exact: true })
  await button.click()
  await expect(page.getByText('DeepSeek 讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
  await page.getByRole('button', { name: '这条讲解有问题', exact: true }).click()
  await expect(page.getByText('以前选的 Codex 不再提供。在「设置 › AI 服务」里重选一个服务后，收起再展开就会重新讲解。')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/以前选的 Codex 不再提供/u)).toBeVisible()
  await expect(page.getByText(/正在重新讲解/u)).toHaveCount(0)
  expect(explanations).toHaveLength(1)
})

/** Real visible time is the behavior under test; also check that the sticky bar never covers the paragraph. */
async function readWholeParagraph(page: Page, number: number) {
  const paragraph = page.locator(`[data-paragraph="${number - 1}"] > p`)
  await paragraph.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(paragraph).toBeInViewport({ ratio: 1 })
  expect(await paragraph.evaluate(async (element) => {
    const root = element.closest('.reader-main')!
    const bar = document.querySelector('.page5-head')!
    const started = performance.now()
    return new Promise<boolean>((resolve) => {
      const frame = () => {
        const box = element.getBoundingClientRect()
        const bounds = root.getBoundingClientRect()
        if (document.visibilityState !== 'visible' || box.top < bar.getBoundingClientRect().bottom || box.bottom > bounds.bottom
          || box.left < bounds.left || box.right > bounds.right) { resolve(false); return }
        if (performance.now() - started >= 2200) { resolve(true); return }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
  })).toBe(true)
}

test('free reading: visible paragraphs and lookups persist on leaving, update the shelf and continue in today', async ({ page }) => {
  const { state } = await mockServices(page)
  await page.setViewportSize({ width: 1040, height: 700 })
  await page.goto(`/#/library/literature/${doc.id}`)
  await expect(page.getByRole('heading', { name: doc.title })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.bringToFront()
  await readWholeParagraph(page, 1)
  await page.locator('[data-paragraph="0"] > p').evaluate((paragraph) => {
    const node = paragraph.firstChild!
    const start = node.textContent!.indexOf('poète')
    const range = document.createRange()
    range.setStart(node, start); range.setEnd(node, start + 'poète'.length)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
    paragraph.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  await page.getByRole('toolbar', { name: '划词工具' }).getByRole('button', { name: '翻译' }).click()
  await expect(page.getByRole('dialog', { name: '划词翻译' }).getByText('诗人')).toBeVisible()
  await page.keyboard.press('Escape')
  await readWholeParagraph(page, 6)
  expect(state.reading).toHaveLength(0)
  // Leave through the toolbar's one way back to the shelf.
  await page.getByRole('banner').getByRole('link', { name: '返回文学', exact: true }).click()
  await expect.poll(() => state.reading.length).toBe(1)
  const saved = state.reading[0]
  expect(saved).toMatchObject({ kind: 'free', source: 'literature', docId: doc.id, from: 1, lookups: 1 })
  expect(saved.to).toBeGreaterThanOrEqual(6)
  expect(saved.to).toBeLessThan(doc.paragraphs.length)
  expect(saved.seconds).toBeGreaterThanOrEqual(4)
  const progress = `读到第 ${saved.to} 段 / 共 ${doc.paragraphs.length} 段`
  // The shelf's 「正在读」 strip now leads with the work being read, with where you are in it.
  const lead = page.getByRole('main').getByRole('region', { name: '正在读' })
  await expect(lead).toContainText(doc.title)
  await expect(lead).toContainText(`${doc.author} · 第 ${saved.to} 段 / ${doc.paragraphs.length}`)
  await expect(lead.getByRole('link', { name: `继续读 ${doc.title}`, exact: true })).toHaveAttribute('href', `#/library/literature/${doc.id}?paragraph=${saved.to - 1}`)
  const covers = page.getByRole('list', { name: '全部文学', exact: true }).getByRole('button')
  await expect(covers).toHaveCount(4)
  await expect(covers.filter({ hasText: doc.title })).toHaveAttribute('aria-pressed', 'true')
  await nav(page).getByRole('link', { name: '我的', exact: true }).click()
  await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }).click()
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '读', exact: true }).click()
  await expect(page.getByRole('region', { name: '读到哪了' }).getByText(progress)).toBeVisible()
  await page.reload()
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '读', exact: true }).click()
  await expect(page.getByRole('region', { name: '读到哪了' }).getByText(progress)).toBeVisible()
  await nav(page).getByRole('link', { name: '今天', exact: true }).click()
  await page.goto(`/#/library/literature/${doc.id}?source=today`)
  await expect(page.locator('.reading3-range.is-today').first().locator('[data-paragraph]')).toHaveAttribute('data-paragraph', String(saved.to))
  expect(state.reading).toHaveLength(1)
})

test('missed conjugations: one-line rows, practice above the list and the corrected summary', async ({ page }) => {
  const { state } = await mockServices(page)
  const cells = [
    { verb: 'être', tense: 'présent', person: 'je', expected: 'je suis' },
    { verb: 'avoir', tense: 'présent', person: 'tu', expected: 'tu as' },
  ]
  state.fluency.push(...cells.map(({ verb, tense, person }) => ({ kind: 'conjugation', verb, tense, person,
    answer: 'erreur', correct: false, ms: 1000, sessionId: 'f-missed', at: new Date().toISOString() })))
  await page.route('**/api/learn/fluency', async (route) => {
    const record = { ...route.request().postDataJSON() as object, at: new Date().toISOString() }
    state.fluency.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  // Missed conjugations are kept in 我的 › 档案, under 「说」.
  await page.goto('/#/me/archive')
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
  const link = page.getByRole('link', { name: '专门练这些' })
  const rows = page.locator('.conjugation3-missed li')
  await expect(rows).toHaveCount(2)
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    await waitForSidebarSettled(page)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.locator('.conjugation3-missed').evaluate((list) =>
      list.parentElement!.previousElementSibling!.getBoundingClientRect().bottom <= list.getBoundingClientRect().top)).toBe(true)
    for (const row of await rows.all()) expect(await row.evaluate((element) => {
      const left = element.querySelector('.zh')!.getBoundingClientRect()
      const right = element.querySelector('.fr')!.getBoundingClientRect()
      // UI v7: one line per cell, the prompt on the left and the right form at the row's end, both inside the row.
      const row = element.getBoundingClientRect()
      return right.left >= left.right && right.top < left.bottom && left.top < right.bottom
        && left.left >= row.left && right.right <= row.right + .5 && Math.abs(right.right - row.right) <= 1
    })).toBe(true)
  }
  await shots(page, 'me-missed-conjugations')
  await link.click()
  for (let index = 0; index < cells.length; index++) {
    const question = await page.locator('.fluency3-question').innerText()
    const cell = cells.find(({ verb, person }) => question.startsWith(`${person} · ${verb} ·`))!
    const input = page.getByRole('textbox', { name: '写出主语＋变位' })
    await input.fill(cell.expected)
    await input.press('Enter')
    await expect.poll(() => state.fluency.length).toBe(cells.length + index + 1)
    await expect(input).toHaveValue('')
  }
  await page.getByRole('button', { name: '结束', exact: true }).click()
  await expect(page.getByText('刚才答错的 2 题都练对了，已从「我的」里移出。')).toBeVisible()
  await expect(page.getByText('答错的会更常出现。')).toHaveCount(0)
  await shots(page, 'missed-conjugations-summary')
  await nav(page).getByRole('link', { name: '我的', exact: true }).click()
  await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }).click()
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
  await expect(page.getByText('没有待重做的变位。')).toBeVisible()
  await expect(page.getByRole('link', { name: '专门练这些' })).toHaveCount(0)
})

test('Cahiers: the shared paragraph explanation stays inside the shell, with screenshots', async ({ page }) => {
  const { state, explanations } = await mockServices(page)
  // 书架 › 电影手册 is now the issues' shelf; an article opens at its own address.
  await page.route('**/api/library/cahiers/article?**', (route) => route.fulfill({ json: cahiers }))
  await page.goto(`/#/library/cahiers/${cahiers.article.id}`)
  await expect(page.getByRole('heading', { name: cahiers.article.title })).toBeVisible()
  expect(explanations).toEqual([])
  const button = page.getByRole('button', { name: '讲解第 1 段', exact: true })
  await tabTo(page, button)
  await page.keyboard.press('Enter')
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  expect(explanations[0]).toEqual({ text: cahiers.article.spreads[0].text, context: cahiers.article.title })
  await expect(nav(page)).toBeVisible()
  await shots(page, 'cahiers-explanation')
  await page.keyboard.press('Escape')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await nav(page).getByRole('link', { name: '书架', exact: true }).click()
  expect(state.reading).toHaveLength(0)
})

test('step4a pages and open explanations have no serious axe violations at both window sizes', async ({ page }) => {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  await mockServices(page)
  await page.route('**/api/library/cahiers/article?**', (route) => route.fulfill({ json: cahiers }))
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    for (const path of ['/#/library/literature', `/#/library/literature/${doc.id}?source=today`, `/#/library/cahiers/${cahiers.article.id}`]) {
      await page.goto(path)
      // The shelf's h1 is screen-reader only; the readers show theirs.
      await expect(page.getByRole('heading', { level: 1 })).toBeAttached()
      await waitForSidebarSettled(page)
      if (path !== '/#/library/literature') {
        await page.getByRole('button', { name: '讲解第 1 段', exact: true }).click()
        // Only the live page: for a moment after a change of page, a hidden, inert copy of the page
        // just left (shell/pageMotion.ts) still holds that page's open explanation.
        await expect(page.locator('main').getByText('这里是这一段的中文意思。')).toBeVisible()
      }
      // The explanation fades in (also under reduced motion); audit the page it settles on.
      await waitForAnimationsSettled(page)
      const result = await new AxeBuilder({ page }).analyze()
      expect.soft(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')), `${path} ${viewport.width}`).toEqual([])
    }
  }
})

test('paragraph numbers of 1 to 4 digits stay on one line in the left gutter, with page-two numbering, in both skins and all reading sizes', async ({ page }) => {
  await mockServices(page)
  // An authored long book: 1200 paragraphs, read in pages of 200, so the last page runs 1001–1200.
  const id = 'book-00000000000000aa'
  const long = { id, title: 'Un long livre fictif', author: '', format: 'txt', importedAt: '2026-11-25T10:00:00.000Z',
    paragraphs: Array.from({ length: 1200 }, (_, index) => `Paragraphe ${index + 1} : Claire traverse la place et regarde les fenêtres ouvertes.`) }
  await page.route(`**/api/library/books/${id}`, (route) => route.fulfill({ json: long }))
  // Not organised in 书库: the reader asks for the organised text first and reads the imported text on a 404.
  await page.route(`**/api/library/books/${id}/literature`, (route) => route.fulfill({ status: 404, json: { error: '这本书还没有 AI 整理。', code: 'not-processed' } }))
  const gutterNumber = (number: number) => page.getByRole('button', { name: `讲解第 ${number} 段`, exact: true })
  // The plain skin gives every button one fixed height (v8 .btn3), taller than the gutter's own min-height,
  // so a one-digit number in the same skin and size is the one-line reference.
  let oneLine = 0
  const check = async (numbers: number[], label: string) => {
    for (const number of numbers) {
      const button = gutterNumber(number)
      await button.scrollIntoViewIfNeeded()
      const box = await button.evaluate((element) => {
        const paragraph = element.closest('.reading3-paragraph')!.querySelector(':scope > p')!.getBoundingClientRect()
        const own = element.getBoundingClientRect()
        const before = getComputedStyle(element, '::before')
        return { content: before.content, whiteSpace: before.whiteSpace, height: own.height, minHeight: parseFloat(getComputedStyle(element).minHeight),
          right: own.right, left: own.left, textLeft: paragraph.left, overflow: element.scrollWidth - element.clientWidth }
      })
      // One line: the button keeps the height a one-digit number has and nothing spills out of it.
      if (number < 10) oneLine = Math.max(box.minHeight, box.height)
      expect(box.whiteSpace, `${label} ${number} white-space`).toBe('nowrap')
      expect(box.height, `${label} ${number} height`).toBeLessThanOrEqual(oneLine + 0.5)
      expect(box.overflow, `${label} ${number} overflow`).toBeLessThanOrEqual(0)
      // Right-aligned in the gutter, clear of the text.
      expect(box.right, `${label} ${number} right`).toBeLessThanOrEqual(box.textLeft)
      expect(box.left, `${label} ${number} left`).toBeGreaterThanOrEqual(0)
      // The number shown is the paragraph's own, not a counter that restarts on each page.
      expect(box.content, `${label} ${number}`).toBe(`"${number}"`)
    }
  }
  for (const skin of ['plain', 'crayon'] as const) {
    for (const size of ['small', 'medium', 'large'] as const) {
      await page.evaluate(({ skin, size }) => {
        if (skin === 'crayon') localStorage.setItem('parcours.v7.skin', 'crayon'); else localStorage.removeItem('parcours.v7.skin')
        localStorage.setItem('parcours.v7.readingSize', size)
      }, { skin, size }).catch(() => undefined)
      await page.goto(`/#/library/literature/${doc.id}`)
      await page.reload()
      await expect(page.getByRole('heading', { name: doc.title })).toBeVisible()
      await check([1, 10, 67], `${skin} ${size} literature`)
      await page.goto(`/#/library/literature/${id}?paragraph=200`)
      await page.reload()
      await expect(page.getByRole('heading', { name: long.title })).toBeVisible()
      // Page 2 starts at 201, not at 1.
      await expect(page.locator('[data-reading-number]').first()).toHaveAttribute('data-reading-number', '201')
      await check([201, 400], `${skin} ${size} page 2`)
      await page.goto(`/#/library/literature/${id}?paragraph=1100`)
      await page.reload()
      await expect(page.getByRole('heading', { name: long.title })).toBeVisible()
      await check([1001, 1200], `${skin} ${size} page 6`)
    }
  }
  // Focus mode and an open explanation keep the number in its slot.
  await page.goto(`/#/library/literature/${id}?paragraph=1100`)
  await page.reload()
  await expect(page.getByRole('heading', { name: long.title })).toBeVisible()
  await page.getByRole('button', { name: '专注', exact: true }).click()
  await expect(page.getByRole('button', { name: '退出专注' })).toBeVisible()
  await check([1001, 1200], 'focus')
  await page.getByRole('button', { name: '退出专注' }).click()
  await gutterNumber(1001).click()
  await expect(gutterNumber(1001)).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('这里是这一段的中文意思。')).toBeVisible()
  await check([1001, 1002], 'expanded')
})
