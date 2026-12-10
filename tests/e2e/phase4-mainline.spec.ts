import { waitForSidebarSettled } from './support/shell'
import { hasContentFixture } from './support/contentFixture'
import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { adaptBooks, type BookItem } from '../../src/learn/books.mjs'
import { adaptAcfle, type AcfleItem } from '../../src/learn/acfle.mjs'
import { sessionProgress } from '../../src/learn/coreSession.mjs'
import type { LearnRecords } from '../../src/v3/learn/types'
import type { Textbook } from '../../src/v3/textbook/types'
import { conjugate, withSubject, type Person } from '../../src/learn/conjugation.mjs'
import beginnerConnecteurs from '../../content/writing/connecteurs-a1a2.json' with { type: 'json' }
import { CONNECTEUR_CHUNKS } from '../../src/learn/connecteurChunks.mjs'

test.skip(!hasContentFixture('phase4'), '需要阶段 4 自编夹具：scripts/phase4/run-e2e.sh')

/** v7 今天 (Today.tsx): the four lines are tabs; the selected line's panel holds its details and actions. */
const lines = (page: Page) => page.getByRole('tablist', { name: '四条线' })
const line = (page: Page, name: string) => lines(page).getByRole('tab', { name: new RegExp(`^${name}`) })
const done = (page: Page) => lines(page).getByRole('tab', { name: /，已完成/ })
async function openLine(page: Page, name: string) {
  await line(page, name).click()
  await expect(line(page, name)).toHaveAttribute('aria-selected', 'true')
  return page.getByRole('tabpanel')
}
async function today(page: Page) {
  const expanded = page.getByRole('button', { name: '展开左栏' })
  if (await expanded.isVisible()) await expanded.click()
  await waitForSidebarSettled(page, false)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '今天', exact: true }).click()
}
async function captures(page: Page, name: string, returnToday = true) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('tmp/phase4/screenshots', { recursive: true })
  for (const size of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(size)
    for (const collapsed of [false, true]) {
      const button = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await button.isVisible()) await button.click()
      await waitForSidebarSettled(page, collapsed)
      await page.screenshot({ path: `tmp/phase4/screenshots/${name}-${size.width}-${collapsed ? 'collapsed' : 'open'}.png` })
      expect(await page.getByRole('main').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
    }
  }
  if (returnToday) await today(page)
}

test('阶段 4 主线：首日 ac-fle 单选和填空 → 3/3 核心 → 加练过半当天解锁 → 写 40 词，重启仍保留', async ({ page }) => {
  test.setTimeout(120_000)
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => { localStorage.setItem('parcours.textbook.spread', 'single') })
  // AI responses are stubbed; learning, manifests, playback and persistence use the real local service.
  await page.route('**/api/writing/correct', (route) => route.fulfill({ json: { provider: 'codex', corrections: [], correctedText: '', structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } } }))
  await page.route('**/api/translate/selection', (route) => route.fulfill({ json: { translationZh: '卡米耶和朋友一起看花园。', mode: 'sentence' } }))
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
  await expect(done(page)).toHaveCount(0)
  await expect(lines(page).getByRole('tab')).toHaveCount(4)
  const focusPanel = await openLine(page, '语言聚焦')
  await expect(focusPanel.getByText(/^本单元题库：/)).toHaveCount(1)
  await expect(focusPanel.getByText(/^这一轮：本单元 \d+ 题 · 到期复习/)).toHaveCount(1)
  // The daily example is a widget on the 还想学 screen since v7.
  await page.getByRole('navigation', { name: '还想学' }).getByRole('button', { name: '还想学', exact: true }).click()
  const daily = page.getByRole('region', { name: '今日例句' })
  await expect(daily.locator('.example3-fr')).toHaveText('Camille regarde le jardin avec son amie.')
  await expect(daily).not.toContainText('prochain chapitre')
  await page.getByRole('button', { name: '回到今天这一局', exact: true }).click()
  await captures(page, 'core-new')
  await (await openLine(page, '输入')).getByRole('button', { name: '开始', exact: true }).focus()
  await page.keyboard.press('Enter')
  const readerHead = page.locator('.textbook3-reader .page5-head')
  await expect(readerHead.getByRole('heading', { level: 1 })).toHaveText('Livre inventé A1')
  await expect(readerHead.locator('.page5-info')).toHaveText('Unité 0 · p.2')
  await page.getByRole('button', { name: '播放 Piste 1' }).click()
  await expect.poll(async () => {
    const data = await page.request.get('/api/learn/records').then((r) => r.json() as Promise<{ mainline: { type: string }[] }>)
    return data.mainline.filter((e) => e.type === 'listened').length
  }).toBe(1)
  await page.getByLabel('教材翻页区').focus(); await page.keyboard.press('ArrowRight')
  await expect(readerHead.locator('.page5-info')).toHaveText('Unité 0 · p.3')
  await today(page)
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
  await expect(done(page)).toHaveCount(1)
  await (await openLine(page, '语言聚焦')).getByRole('button', { name: '开始', exact: true }).click()
  const raw = await page.request.get('/api/acfle/exercises?unit=latelier-a1%3A0').then((r) => r.json() as Promise<AcfleItem[]>)
  const exercises = [...adaptAcfle(raw, { level: 'A1' }), ...unitExerciseSet('latelier-a1', '0', 'A1')].slice(0, 10)
  expect(exercises.some((item) => item.source === 'acfle' && item.type === 'choice')).toBe(true)
  expect(exercises.some((item) => item.source === 'acfle' && item.type === 'cloze')).toBe(true)
  for (const [index, exercise] of exercises.entries()) {
    if (index < 2) await captures(page, `acfle-${exercise.type}`, false)
    if (exercise.instruction) await expect(page.getByText(exercise.instruction, { exact: true })).toBeVisible()
    await expect(page.locator('.is-answer, [data-answer], [data-correct]')).toHaveCount(0)
    if (exercise.type === 'choice') {
      await page.getByRole('group', { name: '选项' }).getByRole('button', { name: exercise.answer, exact: true }).click()
    } else {
      const field = page.getByRole('textbox', { name: exercise.type === 'cloze' ? '填空' : '你的答案' })
      if (exercise.origin?.blankIndex === 1 && exercise.origin.id.endsWith(':2')) await expect(page.locator('.prompt3')).toContainText('Hugo est sportif. Inès est')
      await field.fill(exercise.answer)
      if (exercise.answer === "l'") expect(await field.evaluate((element) => element.nextSibling?.textContent)).toBe('hiver.')
      await field.press('Enter')
    }
    await expect(page.getByText('对了', { exact: true })).toBeVisible()
    if (exercise.answer === "l'") {
      await expect(page.locator('.feedback3 .key')).toHaveText("Il aime l'hiver.")
      await captures(page, 'acfle-elision', false)
    }
    await page.getByRole('button', { name: /下一题|看小结/ }).click()
  }
  await expect(page.locator('.summary3 .score')).toHaveText('10 / 10')
  await today(page)
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
  await expect(done(page)).toHaveCount(2)
  await expect(line(page, '输出')).toHaveAccessibleName(/^输出.*，锁住\s*单元输入 3 \/ 15\s*到 8 开放$/)
  await expect((await openLine(page, '输出')).getByRole('link', { name: '继续输入' })).toBeVisible()
  await (await openLine(page, '流利度')).getByRole('button', { name: '开始', exact: true }).click()
  for (let n = 0; n < 10; n++) {
    const prompt = await page.locator('.fluency3-question').innerText()
    const [subject, verb, tense] = prompt.split(' · ')
    expect(tense).toBe('现在时')
    const person = (subject === 'elle' ? 'il' : subject === 'elles' ? 'ils' : subject) as Person, gender = subject.startsWith('elle') ? 'f' : 'm'
    const answer = withSubject(person, conjugate(verb, 'présent', person, { gender })[0], { gender })
    await page.getByRole('textbox').fill(answer); await page.getByRole('textbox').press('Enter')
    if (n < 9) { await expect(page.getByRole('textbox')).toBeEnabled(); await expect(page.getByRole('textbox')).toHaveValue('') }
  }
  await expect(page.getByRole('heading', { name: '变位速答小结' })).toBeVisible()
  // Phase 9b: on conjugation days the fluency step continues with up to five chunks.
  await page.getByRole('button', { name: /^继续语块回想（.+）$/u }).click()
  for (let n = 0; n < 5; n++) {
    const hint = await page.locator('#chunk-form .what').innerText()
    const chunk = CONNECTEUR_CHUNKS.find((entry) => entry.zh === hint)
    expect(chunk, hint).toBeDefined()
    await page.getByRole('textbox').fill(chunk!.fr); await page.getByRole('textbox').press('Enter')
    await page.getByRole('button', { name: n < 4 ? '下一张' : '看小结', exact: true }).click()
  }
  await expect(page.getByRole('heading', { name: '语块回想小结' })).toBeVisible()
  await page.getByRole('link', { name: '回到今天' }).click()
  await expect(page.getByRole('heading', { name: '加练', exact: true })).toBeVisible()
  await captures(page, 'extra')
  await page.reload()
  await expect(page.getByRole('heading', { name: '加练', exact: true })).toBeVisible()
  const firstDay = await page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
  const books = await page.request.get('/api/learn/mainline/catalogue').then((r) => r.json() as Promise<Textbook[]>)
  const session = firstDay.mainline!.find((event) => event.type === 'session-started')!
  if (session.type !== 'session-started') throw new Error('缺少首局记录')
  expect(sessionProgress(session, firstDay, books)).toMatchObject({ done: 3, total: 3, complete: true })
  expect(firstDay.mainline!.filter((event) => event.type === 'core-complete')).toHaveLength(1)
  expect(firstDay.writing).toHaveLength(0)
  // Continue input through the locked line's extra-practice link; the core's two pages stay frozen.
  await (await openLine(page, '输出')).getByRole('link', { name: '继续输入' }).click()
  await expect(readerHead.locator('.page5-info')).toHaveText('Unité 0 · p.4')
  for (let n = 0; n < 4; n++) {
    await page.getByLabel('教材翻页区').focus(); await page.keyboard.press('ArrowRight')
    await expect(readerHead.locator('.page5-info')).toContainText(`p.${n + 5}`)
  }
  await today(page)
  await expect(page.getByRole('heading', { name: '今天', exact: true })).toBeVisible()
  await expect(done(page)).toHaveCount(3)
  await (await openLine(page, '输出')).getByRole('button', { name: '开始', exact: true }).click()
  const recommended = page.getByRole('group', { name: '推荐语块' }).getByRole('button')
  const a1 = beginnerConnecteurs.groups.flatMap((group) => group.items).filter((item) => item.level === 'A1').map((item) => item.fr)
  await expect(recommended).toHaveText(['et', 'D’abord,', 'J’aime'])
  expect((await recommended.allTextContents()).every((text) => a1.includes(text))).toBe(true)
  await page.getByText('全部语块', { exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.writing3-blocks')).toBeVisible()
  const all = page.locator('.writing3-blocks button')
  await expect(all).toHaveCount(a1.length)
  expect((await all.allTextContents()).every((text) => a1.includes(text))).toBe(true)
  await captures(page, 'writing-a1-connectors', false)
  await page.getByText('全部语块', { exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('.writing3-blocks')).toBeHidden()
  await page.getByRole('textbox', { name: '你的习作' }).fill('Bonjour '.repeat(40).trim())
  await expect(page.locator('#writing-count')).toContainText('40 / 40 词')
  await page.getByRole('button', { name: '交给 AI 批改' }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('heading', { name: '加练', exact: true })).toBeVisible()
  const records = await page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
  expect(records.mainline!.filter((event) => event.type === 'core-complete')).toHaveLength(1)
  expect(records.mainline!.find((event) => event.type === 'session-started')).toEqual(session)
  expect(records.writing[0].words).toBe(40)
  // Book questions follow ac-fle and conjugation in this authored U0.
  const extraFocus = await openLine(page, '语言聚焦')
  await expect(extraFocus.getByText(/练习书 1 题/u).first()).toBeVisible()
  const rawBooks = await page.request.get('/api/books/exercises?unit=latelier-a1%3A0').then((r) => r.json() as Promise<BookItem[]>)
  const allItems = [...adaptAcfle(raw, { level: 'A1' }), ...unitExerciseSet('latelier-a1', '0', 'A1'), ...adaptBooks(rawBooks, { level: 'A1' })]
  await expect(page.getByRole('region', { name: '加练四条线' })).toBeVisible()
  await extraFocus.getByRole('button', { name: '开始', exact: true }).click()
  await expect(page.locator('.session5 .page5-head')).toBeVisible()
  const extraRecords = await page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
  const extraSession = extraRecords.mainline!.filter((e) => e.type === 'session-started').at(-1)!
  if (extraSession.type !== 'session-started') throw new Error('缺少加练记录')
  const focus = extraSession.tasks.find((t) => t.line === 'focus')!
  const selected = [...focus.reviewIds, ...focus.itemIds].map((id) => allItems.find((item) => item.id === id)!)
  expect(selected.some((item) => item.source === 'books')).toBe(true)
  for (const item of selected) {
    if (item.source === 'books') {
      await expect(page.getByLabel('整道练习的上下文和范例')).toContainText('Mina aime offrir')
      await expect(page.getByLabel('整道练习的上下文和范例')).toContainText('→ 本题')
      await expect(page.getByLabel('整道练习的上下文和范例')).not.toContainText('Mina prépare')
      await expect(page.getByLabel('整道练习的上下文和范例')).toContainText('2. Nora prépare un … demain.')
      await expect(page.getByLabel('整道练习的上下文和范例')).not.toContainText('___')
      await expect(page.locator('.session3')).not.toContainText(item.answer)
      await captures(page, 'book-question', false)
    }
    const field = page.getByRole('textbox', { name: item.type === 'cloze' ? '填空' : '你的答案' })
    await field.fill(item.answer); await field.press('Enter')
    await expect(page.getByText('对了', { exact: true })).toBeVisible()
    // The last question offers « 看小结 » instead of « 下一题 ».
    await expect(page.getByRole('button', { name: /下一题|看小结/u })).toBeEnabled()
    await page.keyboard.press('Enter')
  }
  const persisted = await page.request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
  expect(persisted.attempts.some((a) => a.sourceRef?.kind === 'book' && a.correct && a.unitRef?.id === 'latelier-a1')).toBe(true)
  await page.goto('/#/library/textbooks/latelier-a1')
  await expect(page.getByText('当前主线单元')).toBeVisible()
  // v5 contents are master-detail: each unit states its locked quiz in its own steps, one unit at a time.
  const unit = page.getByRole('region', { name: '单元内容' })
  await expect(unit.getByText(/前五步完成后开放/u)).toHaveCount(1)
  await page.getByRole('button', { name: 'Unité 1 · Suite inventée' }).click()
  await expect(unit.getByRole('heading', { name: 'Unité 1 · Suite inventée' })).toBeVisible()
  await expect(unit.getByText(/前五步完成后开放/u)).toHaveCount(1)
})
