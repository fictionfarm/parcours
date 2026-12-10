import { waitForSidebarSettled } from './support/shell'
import { mkdirSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'

import { mockMainline } from './support/mainline'
import { selectTabWithKeyboard } from './support/tabs'

const title = 'Faut-il apprendre à se passer de son téléphone ?'
const text = 'Je suis allé au cinéma. Le film sont intéressant. ' + 'Je pense que les films nous aident à comprendre le monde. '.repeat(7)
const corrections = [
  { original: 'allé', corrected: 'allée', type: 'accord', explanationZh: '这里的主语是女性。' },
  { original: 'sont', corrected: 'est', type: 'conjugaison', explanationZh: '这里的主语是单数。' },
]
const structure = { problematique: false, arguments: 1, exemples: true, connecteurs: ['Je pense que'], conclusion: false, adviceZh: '例子可以再具体一点。' }
interface Piece {
  kind: 'piece'; mode: 'daily' | 'exam'; sujetId: string; text: string; words: number; seconds: number; provider: string;
  corrections: (typeof corrections[number] & { accepted: boolean })[]; structure: typeof structure; sessionId: string; at: string
}
interface Attempt { itemId: string; answer: string; correct: boolean; ms: number; kind: string; sessionId: string; at: string }
interface CorrectionRequest { text: string; consigne: string; redo?: boolean; reasoningEffort?: string }
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
/** v7 今天 (Today.tsx): the four lines are tabs; a line's panel holds its description and 开始. */
const lineTab = (page: Page, name: string) => page.getByRole('tablist', { name: '四条线' }).getByRole('tab', { name: new RegExp(`^${name}`) })
async function openLine(page: Page, name: string) {
  await lineTab(page, name).click()
  await expect(lineTab(page, name)).toHaveAttribute('aria-selected', 'true')
  return page.getByRole('tabpanel')
}
/** 练习 › 写与说: the drills are whole-row links named by their text, what the records say, and a tag. */
const drill = (page: Page, name: string) => page.getByRole('region', { name: '写与说的练习' }).getByRole('link', { name: new RegExp(`^${name} `) })
/** Back on 练习 › 写与说 after saving. */
async function expectOutputTab(page: Page) {
  await expect(page).toHaveURL(/#\/practice\/output$/)
  await expect(page.getByRole('heading', { name: '写与说', exact: true, level: 1 })).toBeAttached()
}

async function mockServices(page: Page, generationService = 'claude') {
  const state = { directory: '/tmp/parcours-step5a-test', settings: { dailyMinutes: 35, reasoningEffort: 'medium', generationService },
    attempts: [] as Attempt[], flags: [], fluency: [], reading: [], listening: [], writing: [] as Piece[] }
  const calls: CorrectionRequest[] = []
  await page.route('**/api/**', (route) => route.fulfill({ status: 501, json: { error: '测试未配置此接口。' } }))
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: '测试中使用精读。' } }))
  await page.route('**/api/writing/correct', async (route) => {
    const payload = route.request().postDataJSON() as CorrectionRequest
    calls.push(payload)
    // Like the server: a redo comes from the service saved in settings (Claude here).
    const provider = payload.redo ? generationService : 'deepseek'
    await route.fulfill({ json: { provider, structure,
      corrections: payload.redo ? [{ ...corrections[1], explanationZh: 'Claude：主语是单数。' }] : corrections,
      correctedText: payload.text.replace('allé', 'allée').replace('sont', 'est') } })
  })
  await page.route('**/api/learn/writing', async (route) => {
    const record = { ...route.request().postDataJSON() as Omit<Piece, 'at'>, at: new Date().toISOString() }
    state.writing.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  await page.route('**/api/learn/attempts', async (route) => {
    const record = { ...route.request().postDataJSON() as Omit<Attempt, 'at'>, at: new Date().toISOString() }
    state.attempts.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  await mockMainline(page, state)
  return { state, calls }
}
async function tabTo(page: Page, target: Locator) {
  for (let index = 0; index < 200; index++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘焦点没有到达指定操作')
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function screenshotsAndAxe(page: Page, name: string, anchor?: Locator, checkEditor = false) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('artifacts/step5a', { recursive: true })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    await waitForSidebarSettled(page)
    if (anchor) await anchor.scrollIntoViewIfNeeded()
    else if (!checkEditor) await page.getByRole('main').evaluate((element) => element.scrollTo({ top: 0 }))
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    expect(await page.evaluate(() => {
      const main = document.querySelector('.main3')!
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
    })).toBe(true)
    if (checkEditor) {
      // Re-enter the editor after each resize; its focus handler must reveal the whole field.
      await page.getByRole('main').focus()
      await page.getByRole('textbox', { name: '你的习作' }).focus()
      await expect(page.getByRole('textbox', { name: '你的习作' })).toBeInViewport({ ratio: 1 })
      const buttons = page.getByRole('group', { name: '推荐语块' }).getByRole('button')
      const tops = await buttons.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top))
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2)
      await expect(page.getByText('全部语块', { exact: true })).toHaveCSS('list-style-type', 'none')
    }
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await page.screenshot({ path: `artifacts/step5a/${name}-${viewport.width}x${viewport.height}.png` })
    const results = await new AxeBuilder({ page }).analyze()
    // Soft: a violation fails the test but does not hide the rest of the flow.
    expect.soft(results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? '')), `${name} ${viewport.width}`).toEqual([])
  }
}
async function enterPiece(page: Page, value = text) {
  const field = page.getByRole('textbox', { name: '你的习作' })
  await expect(field).toBeFocused()
  await page.keyboard.insertText(value)
  await activate(page, page.getByRole('button', { name: '交给 AI 批改' }))
  await expect(page.getByRole('heading', { name: '批改结果' })).toBeFocused()
}

test('step5a: today → keyboard writing → choices → saved result → correction review, screenshots and axe', async ({ page }) => {
  test.setTimeout(120_000)
  const { state, calls } = await mockServices(page)
  await page.goto('/#/')
  const output = await openLine(page, '输出')
  await expect(output).toContainText('写 160 词')
  await expect(output.getByRole('heading', { name: title })).toBeVisible()
  await expect(output.getByRole('button', { name: '开始', exact: true })).toBeEnabled()
  await screenshotsAndAxe(page, 'today-output-ready', output)
  await activate(page, output.getByRole('button', { name: '开始', exact: true }))
  const field = page.getByRole('textbox', { name: '你的习作' })
  await expect(field).toBeFocused()
  await expect(nav(page).getByRole('link', { name: '今天', exact: true })).toHaveClass(/active/)
  await expect(page.getByRole('button', { name: '交给 AI 批改' })).toBeDisabled()
  expect(calls).toHaveLength(0)
  await page.keyboard.insertText('texte')
  await page.keyboard.press('ArrowLeft')
  const recommended = page.getByRole('group', { name: '推荐语块' }).getByRole('button', { name: 'À mon avis,', exact: true })
  await tabTo(page, recommended)
  await expect(page.locator('.writing3-connector-help').first()).toContainText('依我看')
  await expect(field).toHaveValue('texte')
  await page.keyboard.press('Enter')
  // A chunk gets a space on each side it touches a word (src/v3/writing/insertChunk.ts).
  await expect(field).toHaveValue('text À mon avis, e')
  await expect(field).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(text)
  await screenshotsAndAxe(page, 'writing-halfway', undefined, true)
  // The native inline panel stays in this page, closes with Escape and restores focus.
  const allBlocks = page.getByText('全部语块', { exact: true })
  await activate(page, allBlocks)
  await expect(allBlocks.locator('..')).toHaveAttribute('open', '')
  const phrase = page.getByRole('group', { name: '举例', exact: true }).getByRole('button', { name: 'À titre d’exemple,', exact: true })
  await activate(page, phrase)
  await expect(field).toHaveValue(`${text}À titre d’exemple, `)
  await expect(field).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(text)
  await tabTo(page, phrase)
  await page.keyboard.press('Escape')
  await expect(allBlocks.locator('..')).not.toHaveAttribute('open', '')
  await expect(allBlocks).toBeFocused()
  expect(calls).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '交给 AI 批改' }))
  await expect(page.getByRole('heading', { name: '批改结果' })).toBeFocused()
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ text, reasoningEffort: 'medium' }); expect(calls[0].redo).toBeUndefined()
  expect(calls[0].consigne).toContain('seulement un paragraphe')
  const original = page.locator('.writing3-text').first()
  await expect(original.locator('mark')).toHaveText(['allé', 'sont'])
  expect(await original.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    copy.querySelectorAll('sup').forEach((number) => number.remove())
    return copy.textContent
  })).toBe(text)
  await expect(page.getByText('一段仿写不要求', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await screenshotsAndAxe(page, 'correction-results')
  await activate(page, page.getByRole('group', { name: '第 1 处修改' }).getByRole('button', { name: '接受', exact: true }))
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await activate(page, page.getByRole('group', { name: '第 2 处修改' }).getByRole('button', { name: '不接受', exact: true }))
  await activate(page, page.getByRole('button', { name: '保存', exact: true }))
  await expect(lineTab(page, '输出')).toHaveAccessibleName(/^输出.*，已完成/)
  expect(state.writing).toHaveLength(1)
  expect(state.writing[0].corrections.map((correction) => correction.accepted)).toEqual([true, false])
  expect(state.writing[0].seconds).toBeGreaterThan(0)
  await page.reload()
  await expect(lineTab(page, '输出')).toHaveAccessibleName(/^输出.*，已完成/)
  await page.goto('/#/session?source=point&point=present-irreguliers')
  await expect(page.getByLabel('本题').getByText('你写过的句子', { exact: true })).toBeVisible()
  const answer = page.getByRole('textbox', { name: '你的改法' })
  await expect(answer).toBeFocused()
  await expect(page.locator('.writing3-review mark')).toHaveText('allé')
  await screenshotsAndAxe(page, 'grammar-correction')
  await expect(answer).toBeFocused()
  await page.keyboard.insertText('ALLÉE')
  await page.keyboard.press('Enter')
  await expect(page.getByText('对了', { exact: true })).toBeVisible()
  await expect.poll(() => state.attempts.length).toBe(1)
  expect(state.attempts[0]).toMatchObject({ itemId: expect.stringMatching(/^wc-[a-f0-9]{12}$/), correct: true })
  await activate(page, nav(page).getByRole('link', { name: '我的', exact: true }))
  // The records are in 我的 › 档案.
  await activate(page, page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }))
  await selectTabWithKeyboard(page, page.getByRole('tablist', { name: '记录分类' }), '写')
  await expect(page.getByText('改错句 1 道 · 0 道到期')).toBeVisible()
  await activate(page, page.getByRole('link', { name: title, exact: true }))
  await expect(page.getByRole('heading', { name: '写过的习作' })).toBeVisible()
  await expect(page.getByText('已接受', { exact: true })).toHaveCount(1)
  await screenshotsAndAxe(page, 'saved-piece')
  expect(calls).toHaveLength(1)
})

test('step5a: a second correction replaces corrections and clears decisions; practice daily returns to practice', async ({ page }) => {
  const { state, calls } = await mockServices(page)
  await page.goto('/#/practice/output')
  await activate(page, drill(page, '每日仿写'))
  // Check the highlight on the writing page itself, not on the 练习 page it was opened from.
  await expect(page).toHaveURL(/#\/writing\?mode=today&from=practice$/)
  await expect(page.getByRole('textbox', { name: '你的习作' })).toBeFocused()
  await expect(nav(page).getByRole('link', { name: '练习', exact: true })).toHaveClass(/active/)
  await enterPiece(page)
  await activate(page, page.getByRole('button', { name: '全部接受' }))
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  // Codex is no longer offered (redesign 1206): the redo is named after the service saved in settings.
  await activate(page, page.getByRole('button', { name: '请 Claude 再批改一遍' }))
  await expect(page.getByText('Claude 批改 · 批改由 AI 生成，可能有错。')).toBeVisible()
  await expect(page.locator('.writing3-corrections li')).toHaveCount(1)
  await expect(page.getByText('已选择 0 / 1 处，逐条选择后可以保存。')).toBeVisible()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(calls.map((call) => call.redo === true)).toEqual([false, true])
  expect(calls[1].reasoningEffort).toBe('medium')
  await activate(page, page.getByRole('button', { name: '全部不接受' }))
  await activate(page, page.getByRole('button', { name: '保存', exact: true }))
  await expectOutputTab(page)
  expect(state.writing[0]).toMatchObject({ provider: 'claude', mode: 'daily', corrections: [{ original: 'sont', accepted: false }] })
})

test('step5a: a profile that still names Codex gets no second correction, only the way to choose again', async ({ page }) => {
  const { calls } = await mockServices(page, 'codex')
  await page.goto('/#/writing?mode=today&from=practice')
  await enterPiece(page)
  await expect(page.getByText('以前选的 Codex 不再提供。在「设置 › AI 服务」里重选一个服务后，可以再批改一遍。')).toBeVisible()
  await expect(page.getByRole('button', { name: /再批改一遍/ })).toHaveCount(0)
  expect(calls).toHaveLength(1)
})

test('a link to 设置 inside the writing page opens the sheet over it; the page and what was written stay', async ({ page }) => {
  const { calls } = await mockServices(page, 'codex')
  await page.goto('/#/writing?mode=today&from=practice')
  await enterPiece(page)
  // One correction chosen before leaving for 设置: local state that a remount would lose.
  const firstChoice = page.getByRole('button', { name: '接受', exact: true }).first()
  await firstChoice.click()
  await expect(page.getByText(/已选择 1 \/ /u)).toBeVisible()
  const url = page.url()
  await page.getByRole('link', { name: '设置 › AI 服务' }).click()
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
  expect(page.url()).toBe(url)
  await page.getByRole('button', { name: '关闭设置' }).click()
  await expect(page.getByRole('dialog', { name: '设置' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '批改结果' })).toBeVisible()
  await expect(page.getByText(/已选择 1 \/ /u)).toBeVisible()
  await page.getByRole('button', { name: '继续修改' }).click()
  await expect(page.getByRole('textbox', { name: '你的习作' })).toHaveValue(text)
  expect(calls).toHaveLength(1)
})

test('the old #/settings address still opens the sheet over the page that was open', async ({ page }) => {
  await mockServices(page)
  await page.goto('/#/practice/output')
  await expect(page.getByRole('heading', { name: '写与说', exact: true, level: 1 })).toBeAttached()
  await page.evaluate(() => { location.hash = '#/settings' })
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
  await expect(page).toHaveURL(/#\/practice\/output$/u)
})

test('step5a: exam subject groups, outline, optional timer and full structure, with screenshots and axe', async ({ page }) => {
  test.setTimeout(120_000)
  const { state, calls } = await mockServices(page)
  await page.goto('/#/practice/output')
  await activate(page, drill(page, '考试作文'))
  const subjects = page.getByRole('list', { name: '作文题目', exact: true })
  const pager = page.getByRole('navigation', { name: '作文题目分页', exact: true })
  await expect(subjects.getByRole('link').first()).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))) })
  const pages = Number((await pager.getByRole('status').innerText()).split('/')[1])
  expect(pages).toBeGreaterThan(1)
  const seen = new Set<string>(), descriptions: string[] = []
  for (let current = 1; current <= pages; current++) {
    await expect(pager.getByRole('status')).toHaveText(`${current} / ${pages}`)
    for (const link of await subjects.getByRole('link', { name: /^写：/ }).all()) {
      const href = await link.getAttribute('href')
      expect(href).toMatch(/^#\/writing\?mode=exam&sujet=w-\d+$/)
      expect(seen.has(href!)).toBe(false)
      seen.add(href!)
    }
    descriptions.push(...await subjects.getByRole('listitem').allTextContents())
    if (current < pages) {
      await expect(pager.getByRole('button', { name: '下一页' })).toBeEnabled()
      await activate(page, pager.getByRole('button', { name: '下一页' }))
    }
  }
  expect(seen.size).toBe(30)
  expect(descriptions).toHaveLength(30)
  await expect(pager.getByRole('button', { name: '下一页' })).toBeDisabled()
  // The former genre headings are now a filter plus metadata on every row.
  const genreFilter = page.getByRole('combobox', { name: '文体', exact: true })
  for (const genre of ['论证文', '信件', '评论']) {
    await expect(genreFilter.getByRole('option', { name: genre, exact: true })).toHaveCount(1)
    expect(descriptions.some((row) => row.includes(genre))).toBe(true)
    await genreFilter.selectOption({ label: genre })
    await expect(subjects.getByRole('listitem').first()).toContainText(genre)
    for (const row of await subjects.getByRole('listitem').all()) await expect(row).toContainText(genre)
  }
  await genreFilter.selectOption('all')
  await expect(page.getByRole('link', { name: `写：${title}`, exact: true })).toBeVisible()
  await screenshotsAndAxe(page, 'exam-subjects')
  await activate(page, page.getByRole('link', { name: `写：${title}`, exact: true }))
  await expect(page.getByRole('timer', { name: '写作用时' })).toBeVisible()
  await expect(page.getByRole('timer')).not.toHaveText('已用时 0:00')
  await activate(page, page.getByRole('button', { name: '隐藏计时' }))
  await expect(page.getByRole('timer')).toHaveCount(0)
  await activate(page, page.getByText('提纲（可选）', { exact: true }))
  await tabTo(page, page.getByRole('textbox', { name: '提出问题' }))
  await page.keyboard.insertText('Le cinéma nous aide-t-il ?')
  for (const label of ['论点 1 + 例子', '论点 2 + 例子', '结论']) await expect(page.getByRole('textbox', { name: label })).toBeVisible()
  const field = page.getByRole('textbox', { name: '你的习作' })
  await tabTo(page, field)
  await page.keyboard.insertText(text.repeat(2))
  await screenshotsAndAxe(page, 'exam-outline', page.getByText('提纲（可选）', { exact: true }))
  expect(calls).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '交给 AI 批改' }))
  await expect(page.getByRole('heading', { name: '批改结果' })).toBeFocused()
  await expect(page.getByText('一段仿写不要求', { exact: true })).toHaveCount(0)
  await activate(page, page.getByRole('button', { name: '全部接受' }))
  await activate(page, page.getByRole('button', { name: '保存', exact: true }))
  await expectOutputTab(page)
  expect(state.writing[0].mode).toBe('exam')
  await activate(page, drill(page, '考试作文'))
  // v5 joins level, genre, length and the written mark into one line under the title.
  await expect(page.getByText('B1 · 论证文 · 160 词 · 写过', { exact: true })).toBeVisible()
})

test('step5a: correction and save failures remain retryable without discarding draft or decisions', async ({ page }) => {
  const { state, calls } = await mockServices(page)
  let correctionFails = true
  let saveFails = true
  await page.route('**/api/writing/correct', async (route) => {
    if (correctionFails) { correctionFails = false; await route.fulfill({ status: 502, json: { error: 'DeepSeek 额度已经用完，请充值后重试。' } }) }
    else await route.fallback()
  })
  await page.route('**/api/learn/writing', async (route) => {
    if (saveFails) { saveFails = false; await route.fulfill({ status: 500, json: { error: '磁盘暂时不可写。' } }) }
    else await route.fallback()
  })
  await page.goto('/#/writing?mode=today')
  const field = page.getByRole('textbox', { name: '你的习作' })
  await expect(field).toBeFocused()
  await page.keyboard.insertText(text)
  await activate(page, page.getByRole('button', { name: '交给 AI 批改' }))
  await expect(page.getByRole('alert')).toContainText('额度已经用完')
  await expect(field).toHaveValue(text)
  await activate(page, page.getByRole('button', { name: '重试批改' }))
  await expect(page.getByRole('heading', { name: '批改结果' })).toBeFocused()
  await activate(page, page.getByRole('button', { name: '全部接受' }))
  await activate(page, page.getByRole('button', { name: '保存', exact: true }))
  await expect(page.getByRole('alert')).toContainText('磁盘暂时不可写')
  expect(state.writing).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '重试保存' }))
  await expect(page.getByRole('heading', { name: /^今天$/ })).toBeVisible()
  expect(state.writing[0].corrections.every((correction) => correction.accepted)).toBe(true)
  expect(state.writing).toHaveLength(1)
  expect(calls).toHaveLength(1)
})
