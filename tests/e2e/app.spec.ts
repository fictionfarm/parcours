import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { waitForAnimationsSettled } from './support/motion'

interface Item { id: string; point: string; type: string; prompt: string; hint?: string; answer: string; options?: string[] }
const ITEMS = (JSON.parse(readFileSync(new URL('../../content/grammar/batch-01.json', import.meta.url), 'utf8')) as { items: Item[] }).items
const pointItems = (point: string) => ITEMS.filter((item) => item.point === point)
// A group for one point holds at most ten questions, taken from the batches in order (as the bank loads them).
const BANK = Array.from({ length: 15 }, (_, index) => `batch-${String(index + 1).padStart(2, '0')}.json`)
  .flatMap((file) => (JSON.parse(readFileSync(new URL(`../../content/grammar/${file}`, import.meta.url), 'utf8')) as { items: (Item & { status?: string })[] }).items)
  .filter((item) => item.status === 'online')
const groupItems = (point: string) => BANK.filter((item) => item.point === point).slice(0, 10)

test.beforeEach(async ({ page }) => {
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: 'RFI 暂时连不上，今天先精读。' } }))
})

/** An in-memory copy of the learning-record service, so each test starts from nothing. */
async function mockRecords(page: Page, settings: Record<string, unknown> = {}) {
  const state = { directory: '/tmp/parcours-test', settings: { dailyMinutes: 35, ...settings }, attempts: [] as unknown[], flags: [] as unknown[], fluency: [] as unknown[], reading: [] as unknown[] }
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/learn/attempts', async (route) => {
    const saved = { ...route.request().postDataJSON() as object, at: new Date().toISOString() }
    state.attempts.push(saved)
    await route.fulfill({ status: 201, json: saved })
  })
  await page.route('**/api/learn/flags', async (route) => {
    const saved = { ...route.request().postDataJSON() as object, at: new Date().toISOString() }
    state.flags.push(saved)
    await route.fulfill({ status: 201, json: saved })
  })
  await page.route('**/api/learn/settings', async (route) => {
    state.settings = { ...state.settings, ...route.request().postDataJSON() as object }
    await route.fulfill({ json: state.settings })
  })
  await page.route('**/api/ai/codex/status', (route) => route.fulfill({ json: { reachable: true, reasoningEfforts: ['low', 'medium', 'high'] } }))
  await page.route('**/api/ai/reading/status', (route) => route.fulfill({ json: { configured: true, model: 'deepseek-flash', message: '已找到密钥；联网和额度尚未验证。' } }))
  return state
}

const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
/** v7: the question number sits in the topbar (useLearningStep), as 「第 n / N 题」. */
const toolbar = (page: Page) => page.getByRole('banner', { name: '学习工具栏' })

/** Answers the item on screen: types into the field or picks the option. */
async function answer(page: Page, value: string, type: string) {
  if (type === 'choice') await page.getByRole('group', { name: '选项' }).getByRole('button', { name: value, exact: true }).click()
  else {
    const field = type === 'form' ? page.getByRole('textbox', { name: '你的答案' }) : page.getByRole('textbox', { name: '填空' })
    await field.fill(value)
    await field.press('Enter')
  }
}

test('one navigation on every page, and a session belongs to the section it came from', async ({ page }) => {
  await mockRecords(page)
  // Redesign 1206 sidebar: six entries on one level; an entry's parts are tabs in the toolbar, not sidebar rows.
  // The page h1 names the entry or tab, so it is only for screen readers.
  for (const [path, heading] of [['/#/', '今天'], ['/#/library/textbooks', '课本'], ['/#/listening', '盲听'], ['/#/practice', '语法与错题'], ['/#/me', '进步']]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toHaveCount(1)
    await expect(nav(page).getByRole('link')).toHaveText(['今天', '书架', '盲听', '练习', '我的', 'AI'])
  }
  // 设置 is a sheet over the page, not a page of its own.
  await page.goto('/#/settings')
  await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible()
  await expect(nav(page).getByRole('link')).toHaveText(['今天', '书架', '盲听', '练习', '我的', 'AI'])
  await page.goto(`/#/session?source=point&point=futur-simple`)
  await expect(nav(page).getByRole('link', { name: '练习' })).toHaveClass(/active/)
  await page.goto('/#/session?source=today')
  await expect(nav(page).getByRole('link', { name: /今天/ })).toHaveClass(/active/)
})

test('a session: a wrong first answer shows the key and comes back once, Enter checks and moves on, the summary counts first answers', async ({ page }) => {
  const state = await mockRecords(page)
  const items = groupItems('imparfait-formation')
  await page.goto('/#/practice')
  // Each grammar point is one row link named by its text; one level at a time. With no book in progress
  // the list opens at the first level, A1 (the list has had A1 points since all 97 were listed).
  const levels = page.getByRole('radiogroup', { name: '等级' })
  await expect(levels.getByRole('radio', { name: 'A1' })).toHaveAttribute('aria-checked', 'true')
  await levels.getByRole('radio', { name: 'A2' }).click()
  await expect(levels.getByRole('radio', { name: 'A2' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('region', { name: 'A2 语法点' }).getByRole('link', { name: /^未完成过去时的构成/ }).click()
  await expect(toolbar(page)).toContainText(`第 1 / ${items.length} 题`)

  // First item wrong: the key, the explanation and the retry note appear; Enter moves on.
  await answer(page, 'nous faisons', 'form')
  await expect(page.getByText('不对', { exact: true })).toBeVisible()
  await expect(page.locator('.feedback3 .key')).toContainText(items[0].answer)
  await expect(page.getByText('这题会在这一组最后再出现一次。')).toBeVisible()
  await expect(toolbar(page)).toContainText(`第 1 / ${items.length + 1} 题`)
  await page.keyboard.press('Enter')

  for (const item of items.slice(1)) {
    await answer(page, item.answer, item.type)
    await expect(page.getByText('对了', { exact: true })).toBeVisible()
    await page.keyboard.press('Enter')
  }
  // The retry of the first item, then the summary.
  await expect(page.getByText('再做一次', { exact: false })).toBeVisible()
  await answer(page, items[0].answer, items[0].type)
  await page.keyboard.press('Enter')
  await expect(page.locator('.summary3 .score')).toHaveText(`${items.length - 1} / ${items.length}`)
  await expect(page.locator('.missed3')).toContainText(items[0].answer)
  expect(state.attempts).toHaveLength(items.length + 1)
  expect(state.attempts.map((attempt) => (attempt as { kind: string }).kind).filter((kind) => kind === 'retry')).toHaveLength(1)
})

test('an answer that differs only in accents is called out', async ({ page }) => {
  await mockRecords(page)
  // A group holds ten questions, so use an accented item within the first ten.
  const item = ITEMS.find((candidate) => candidate.id === 'g1-035')!
  await page.goto('/#/session?source=point&point=passe-compose-auxiliaire-accord')
  for (const earlier of pointItems('passe-compose-auxiliaire-accord').slice(0, pointItems('passe-compose-auxiliaire-accord').indexOf(item))) {
    await answer(page, earlier.answer, earlier.type)
    await page.keyboard.press('Enter')
  }
  await answer(page, 'elles sont arrivees', item.type)
  await expect(page.getByText('字母对了，重音符号或撇号不对')).toBeVisible()
})

test('a flagged item leaves practice at once and is listed under 我的', async ({ page }) => {
  const state = await mockRecords(page)
  const [first, second] = pointItems('futur-simple')
  await page.goto('/#/session?source=point&point=futur-simple')
  await answer(page, first.answer, first.type)
  await page.getByRole('button', { name: '这题有问题' }).click()
  await page.getByRole('textbox', { name: '哪里有问题' }).fill('测试：标记一道题')
  await page.getByRole('button', { name: '记下这题' }).click()
  await expect(page.getByText('已记下。这题先不再出现')).toBeVisible()
  expect(state.flags).toHaveLength(1)

  // Flagged items are listed under 我的 › 档案 › 取舍 (the old 标记 tab).
  await page.goto('/#/me/archive')
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '取舍', exact: true }).click()
  await expect(page.locator('.missed3').last()).toContainText('测试：标记一道题')
  // A new session on the same point starts with the next item.
  await page.goto('/#/session?source=point&point=futur-simple&n=2')
  await expect(page.getByText(second.answer.split(' ')[0], { exact: false }).first()).toBeVisible()
  await expect(page.locator('.form3 .what')).not.toHaveText(new RegExp(first.answer.split(' ')[1] ?? first.answer))
})

test('legacy duration settings are ignored; grammar groups contain ten questions', async ({ page }) => {
  const state = await mockRecords(page, { dailyMinutes: 25 })
  await page.goto('/#/settings')
  await expect(page.getByRole('radio', { name: /分钟/ })).toHaveCount(0)
  await page.goto('/#/session?source=point&point=present-irreguliers')
  await expect(toolbar(page)).toContainText('第 1 / 10 题')
  expect(state.settings.dailyMinutes).toBe(25)
})

test('answers are kept by the local service across a reload', async ({ page }) => {
  await page.goto('/#/')
  const before = await page.request.get('/api/learn/records').then((response) => response.json() as Promise<{ attempts: unknown[] }>)
  await page.goto('/#/session?source=point&point=present-irreguliers&n=reload')
  const shown = await page.locator('.form3 .what').textContent()
  const item = pointItems('present-irreguliers').find((candidate) => candidate.hint === shown)!
  await answer(page, item.answer, item.type)
  await expect(page.getByText('对了', { exact: true })).toBeVisible()
  await page.reload()
  await expect.poll(async () => (await page.request.get('/api/learn/records').then((response) => response.json() as Promise<{ attempts: unknown[] }>)).attempts.length)
    .toBe(before.attempts.length + 1)
})

test('the Cahiers reader opens inside the shell, and selection translation works there', async ({ page }) => {
  await mockRecords(page)
  const reading = {
    date: '2026-10-17',
    issue: { id: 'cahiers-000000000000', title: 'Revue fictive', number: '1', documentId: 'cahiers-000000000000' },
    article: { id: 'article-00000000000000', issueId: 'cahiers-000000000000', title: 'Titre de test', author: 'Exemple', level: 'B1', pages: [5],
      readMinutes: 2, cadenceDays: 1, wordCount: 30, focusZh: '', questionZh: '',
      spreads: [{ page: 5, text: 'Le cinéma ne disparaît pas : il se déplace vers d’autres salles. ■', wordCount: 12 }] },
    originalUrl: '', sequence: { index: 1, total: 1 },
  }
  const requests: { selection: string; reasoningEffort?: string }[] = []
  await page.route('**/api/library/cahiers/daily**', (route) => route.fulfill({ json: reading }))
  await page.route('**/api/translate/selection', async (route) => {
    requests.push(route.request().postDataJSON() as { selection: string })
    await route.fulfill({ json: { kind: 'lexical', selection: 'déplace', lemma: 'se déplacer', partOfSpeech: '代词式动词', gender: '', meaningZh: '转移', translationZh: '', noteZh: '', cached: false } })
  })
  await page.route('**/api/library/cahiers/article?**', (route) => route.fulfill({ json: reading }))
  await page.goto('/#/')
  // 今天 › 今天还能做 leads to the day's Cahiers article, opened in the shell.
  await page.getByRole('navigation', { name: '今天还能做' }).getByRole('link', { name: /今天的一篇 · 电影手册/ }).click()
  await expect(page).toHaveURL(/#\/library\/cahiers\/article-00000000000000$/)
  await expect(page.getByRole('heading', { name: 'Titre de test' })).toBeVisible()
  await expect(nav(page)).toBeVisible()
  await page.evaluate(() => {
    const paragraph = Array.from(document.querySelectorAll('.reader-page p')).find((element) => element.textContent?.includes('déplace'))!
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()!
    while (!node.textContent!.includes('déplace')) node = walker.nextNode()!
    const start = node.textContent!.indexOf('déplace')
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 'déplace'.length)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    paragraph.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  await page.getByRole('toolbar', { name: '划词工具' }).getByRole('button', { name: '翻译' }).click()
  await expect(page.getByRole('dialog', { name: '划词翻译' }).getByText('se déplacer')).toBeVisible()
  expect(requests[0].selection).toBe('déplace')
})

test('main pages have no serious accessibility problems', async ({ page }) => {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockRecords(page)
  for (const path of ['/#/', '/#/library', '/#/practice', '/#/me', '/#/settings', '/#/session?source=point&point=futur-simple', '/#/session?source=point&point=infinitif-apres-verbe']) {
    await page.goto(path)
    await expect(page.locator('#main-content')).toBeVisible()
    await waitForAnimationsSettled(page)
    const results = await new AxeBuilder({ page }).analyze()
    // Soft, so one page's violations do not hide the next page's.
    expect.soft(results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? '')), path).toEqual([])
  }
})

test('a long 我的 page keeps the main keyboard-focusable and records keyboard-pageable', async ({ page }) => {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const state = await mockRecords(page)
  await page.route('**/api/learn/words', (route) => route.fulfill({ json: [] }))
  state.fluency = Array.from({ length: 14 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - index)
    return { kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true, ms: 2000, at: date.toISOString(), sessionId: `f-${index}` }
  })
  await page.setViewportSize({ width: 1040, height: 700 })
  // The records moved from 我的 to its 档案 tab (redesign 1206); 变位速答 is listed under 说.
  await page.goto('/#/me/archive')
  await expect(page.getByRole('heading', { name: '档案', exact: true })).toBeAttached()
  const main = page.getByRole('main')
  await expect(page.getByRole('tablist', { name: '记录分类' })).toBeVisible()
  await expect(main).toHaveAttribute('tabindex', '0')
  await expect.poll(() => main.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
  // The first Tab stop bypasses the entire sidebar without changing the hash route.
  await nav(page).getByRole('link', { name: '今天' }).focus()
  await page.keyboard.press('Shift+Tab')
  const skip = page.getByRole('link', { name: '跳到学习区' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/me\/archive$/)
  await expect(main).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBe(0)
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
  const records = page.getByRole('list', { name: '变位速答记录', exact: true })
  // No pager. All 14 days are listed and the record panel scrolls by itself; it is a Tab stop
  // (ScrollArea) so PageDown / End page through it from the keyboard.
  await expect(records.getByRole('listitem')).toHaveCount(14)
  const scroller = page.getByRole('region', { name: '说记录', exact: true })
  await expect.poll(() => scroller.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await scroller.focus(); await expect(scroller).toBeFocused()
  // Whether a row is inside the scroller's visible box (the page viewport does not clip it).
  const shown = (row: 'first' | 'last') => scroller.evaluate((element, which) => {
    const items = element.querySelectorAll('[aria-label="变位速答记录"] > li'), item = items[which === 'first' ? 0 : items.length - 1]
    const box = element.getBoundingClientRect(), rect = item.getBoundingClientRect()
    return rect.top >= box.top - .5 && rect.bottom <= box.bottom + .5
  }, row)
  // How far the panel overflows depends on the CJK fallback font's line height (a few rows on macOS, barely a
  // pixel on Linux CI), so the checks follow the scroll position rather than which rows start hidden.
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(0)
  await page.keyboard.press('PageDown')
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('End')
  await expect.poll(() => scroller.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(1)
  await expect.poll(() => shown('last')).toBe(true)
  await page.keyboard.press('Home')
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0)
  expect(await shown('first')).toBe(true)
  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
})
