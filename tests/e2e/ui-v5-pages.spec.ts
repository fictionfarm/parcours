import { waitForSidebarSettled } from './support/shell'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { emptyRecords, fixtureBook } from '../../src/learn/mainlineFixture'
import { makeSession } from '../../src/learn/coreSession.mjs'
import { unitProgress } from '../../src/learn/mainline.mjs'
import { unitExerciseSet } from '../../src/learn/unitExercises.mjs'
import { adaptAcfle, type AcfleItem } from '../../src/learn/acfle.mjs'
import { validateWordInput, validateWordRecord } from '../../src/learn/words.mjs'
import { localDate } from '../../src/v3/learn/schedule'
import type { Attempt } from '../../src/v3/learn/types'

test.describe.configure({ timeout: 90_000 })

const examId = 'delf-a1-sujet-fixture-tp'
// Since phase 7b only blind-checked items reach the language focus.
const authored: AcfleItem[] = [
  { id: 'acfle:v5-authored:1', kind: 'choice', prompt: 'Nora cherche un livre. Elle va à la ___.', instruction: 'Choisissez le lieu.', choices: ['bibliothèque', 'rivière', 'cuisine'], answers: [['bibliothèque']], blanks: 0, correctChoiceIndex: 0,
    sourceRef: { kind: 'acfle', id: 'v5-authored', label: '自编 v5 夹具' }, level: 'A1', blindCheck: { status: 'agree' } },
  { id: 'acfle:v5-authored:2', kind: 'blank', prompt: 'Lina commande un {{1}}.', instruction: 'Complétez avec le nom de la boisson.', answers: [['café']], blanks: 1,
    sourceRef: { kind: 'acfle', id: 'v5-authored', label: '自编 v5 夹具' }, level: 'A1', blindCheck: { status: 'agree' } },
]
async function context(page: Page, questions = authored) {
  const book = fixtureBook('latelier-a1', ['0']), records = emptyRecords(), at = new Date().toISOString()
  const current = unitProgress(book, book.units[0], [book], records)
  const verb = unitExerciseSet(book.id, '0', 'A1').find((item) => item.type === 'form' && item.verb)!
  const ids = [...adaptAcfle(questions, { level: 'A1' }).map((item) => item.id), verb.id]
  const session = makeSession({ current, records, today: localDate(at), at, candidates: { itemIds: ids, writing: { itemId: 'v5-note', title: 'Un mot au port', prompt: 'Écris un mot à ton amie.', words: 40 }, tenses: ['présent'] } })!
  // Freeze exactly three authored/test-generated questions; no private records or books.
  session.tasks[1].itemIds = ids; session.tasks[1].reviewIds = []
  records.mainline!.push(session)
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  await page.route('**/api/learn/mainline/catalogue', (route) => route.fulfill({ json: [book] }))
  await page.route('**/api/learn/mainline/sync', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/acfle/exercises?*', (route) => route.fulfill({ json: questions }))
  await page.route('**/api/books/exercises?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/learn/attempts', (route) => {
    const saved = { ...route.request().postDataJSON() as Omit<Attempt, 'at'>, at }
    records.attempts.push(saved)
    return route.fulfill({ status: 201, json: saved })
  })
  return { records, verb, url: `/#/session?source=today&book=${book.id}&unit=0&activity=${encodeURIComponent(session.tasks[1].activityId)}` }
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab 未到达 ${await target.textContent()}`)
}
async function noScroll(page: Page) {
  await waitForSidebarSettled(page)
  for (const selector of ['.main3', '.page5-fixed']) {
    expect(await page.locator(selector).evaluate((element) => ({ vertical: element.scrollHeight <= element.clientHeight, horizontal: element.scrollWidth <= element.clientWidth }))).toEqual({ vertical: true, horizontal: true })
  }
  const main = (await page.locator('.main3').boundingBox())!
  // v7 tool pages (词汇库): the index scrolls by itself, so the index box and its selected row must fit, not every row.
  for (const element of await page.locator('.page5-head, .session5-footer, .rd-bar, .rd-index, .word5-row[aria-pressed="true"], .rd-detail, .exam6-reader, .exam6-card, .exam6-entry, .pager5').all()) {
    if (!await element.isVisible()) continue
    const box = (await element.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(main.y)
    expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height)
    expect(box.x).toBeGreaterThanOrEqual(main.x)
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width)
  }
  // List rows and their actions must fit their allotted viewport, not just be clipped by the page.
  for (const selector of ['.word5-list-space', '.exam5-entries', '.exam6-entry']) {
    for (const element of await page.locator(selector).all()) expect(await element.evaluate((e) => e.scrollHeight <= e.clientHeight)).toBe(true)
  }
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)
}
async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await noScroll(page)
  // Soft: an audit finding is reported without hiding what the rest of the flow does.
  expect.soft((await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
  const path = info.outputPath(`${name}.png`)
  await waitForSidebarSettled(page)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) {
  for (const collapsed of [false, true]) {
    test.describe(`${viewport.width}×${viewport.height} ${collapsed ? '收起' : '展开'}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(viewport)
        await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
        // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
        await page.emulateMedia({ reducedMotion: 'reduce' })
      })
      test('v5 做题：单选、填空、变位、对错、Enter、小结；不滚动与截图', async ({ page }, info) => {
        const state = await context(page)
        await page.goto(state.url)
        await expect(page.getByRole('heading', { name: '语言聚焦' })).toBeVisible()
        const wrong = page.getByRole('group', { name: '选项' }).getByRole('button', { name: 'rivière', exact: true })
        await tabTo(page, wrong); await page.keyboard.press('Enter')
        await expect(page.locator('.options3 .is-wrong')).toContainText('✗')
        await expect(page.locator('.options3 .is-answer')).toContainText('✓')
        await expect(page.getByRole('button', { name: '下一题' })).toBeEnabled()
        await capture(page, info, 'session')
        await page.keyboard.press('Enter')
        await expect(page.getByRole('textbox', { name: '填空' })).toBeFocused()
        await page.keyboard.type('caf')
        await tabTo(page, page.getByRole('button', { name: 'é', exact: true })); await page.keyboard.press('Enter')
        await expect(page.getByRole('textbox', { name: '填空' })).toHaveValue('café')
        await page.keyboard.press('Enter')
        await expect(page.getByText('对了', { exact: true })).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('textbox', { name: '你的答案' })).toBeFocused()
        await page.keyboard.type(state.verb.answer); await page.keyboard.press('Enter')
        await expect(page.getByText('对了', { exact: true })).toBeVisible()
        await page.keyboard.press('Enter')
        await expect(page.getByText(/再做一次/)).toBeVisible()
        const correct = page.getByRole('group', { name: '选项' }).getByRole('button', { name: 'bibliothèque', exact: true })
        await tabTo(page, correct); await page.keyboard.press('Enter')
        await expect(page.getByRole('button', { name: '看小结' })).toBeEnabled()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: '本组小结' })).toBeVisible()
        await expect(page.locator('.summary3 .score')).toHaveText('2 / 3')
        expect(state.records.attempts).toHaveLength(4)
        await noScroll(page)
      })
      test('v5 词汇：2646 条自编数据、搜索、详情、分页、导入开关；不滚动与截图', async ({ page }, info) => {
        // The axe pass over all 2646 rows is most of this test: about 33 s on a Mac (21 s of it axe), 80–95 s on a
        // GitHub ubuntu runner, which sat on the shared 90 s line.
        test.setTimeout(240_000)
        await context(page)
        const at = '2026-10-30T00:00:00Z'
        const words = Array.from({ length: 2646 }, (_, i) => validateWordRecord({ ...validateWordInput({ lemma: `mot-${String(i).padStart(4, '0')}`, meaningZh: i === 42 ? '港口' : `自编词汇 ${i}`, partOfSpeech: '名词', starred: i % 7 === 0,
          forms: [{ form: `mots-${i}`, context: 'Elle regarde les bateaux dans le port.', source: '自编例句', sourceRef: { kind: 'literature', id: 'v5-invented', label: '自编例句', paragraph: 0 }, at }] }), id: `v5-word-${i}`, createdAt: at, updatedAt: at }))
        await page.route('**/api/learn/words', (route) => route.fulfill({ json: words }))
        await page.route('**/api/external/frhelper/status', (route) => route.fulfill({ json: { available: false } }))
        await page.goto('/#/words')
        await expect(page.locator('.topbar .v8-me-kept')).toHaveText('2646 个词条')
        await tabTo(page, page.getByRole('searchbox', { name: '搜索词汇' })); await page.keyboard.insertText('港口')
        await expect(page.locator('.word5-row')).toHaveCount(1)
        await tabTo(page, page.locator('.word5-row')); await page.keyboard.press('Enter')
        await expect(page.getByRole('region', { name: '词条详情' })).toBeFocused()
        await expect(page.getByRole('heading', { name: 'mot-0042' })).toBeVisible()
        await expect(page.getByRole('link', { name: '查看出处' })).toHaveAttribute('href', '#/library/literature/v5-invented?paragraph=0')
        await tabTo(page, page.getByRole('searchbox', { name: '搜索词汇' })); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Backspace')
        await tabTo(page, page.locator('.word5-row[aria-pressed="true"]')); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: 'mot-0001' })).toBeVisible()
        // v7: no pager. The index lists every entry and scrolls by itself; PageDown / End move the selection.
        await expect(page.locator('.word5-row')).toHaveCount(2646)
        const index = page.getByRole('region', { name: '词条索引' })
        expect(await index.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
        await tabTo(page, page.locator('.word5-row[aria-pressed="true"]'))
        await page.keyboard.press('PageDown')
        await expect(page.getByRole('heading', { name: 'mot-0001' })).toHaveCount(0)
        await page.keyboard.press('End')
        await expect(page.getByRole('heading', { name: 'mot-2645' })).toBeVisible()
        await expect(page.locator('.word5-row[aria-pressed="true"]')).toBeFocused()
        await expect(page.locator('.word5-row[aria-pressed="true"]')).toBeInViewport()
        expect(await index.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
        await capture(page, info, 'words')
        await tabTo(page, page.getByRole('button', { name: '导入词汇', exact: true })); await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: '导入法语助手生词本' })).toBeVisible()
        await noScroll(page)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('button', { name: '导入词汇', exact: true })).toBeFocused()
        await expect(page.getByRole('button', { name: '导入词汇', exact: true })).toHaveAttribute('aria-expanded', 'false')
      })
      test('v5 考试：列表、听力答题、交卷、三种原页、自评；不滚动与截图', async ({ page }, info) => {
        test.skip(process.env.PARCOURS_EXAM_FIXTURE !== '1', '需要自编考试夹具：scripts/ui-v5/run-pages-e2e.sh')
        await page.goto('/#/exams?level=A1')
        await expect(page.getByRole('heading', { name: '考试样题' })).toBeVisible()
        // UI v7: the index lists the papers and only the selected paper's sections are links; the
        // first paper opened depends on earlier runs (an unfinished one opens first), so choose it.
        const entry = page.getByRole('region', { name: '样题详情' }).getByRole('link', { name: `${examId} 听力练习`, exact: true })
        const papers = page.getByRole('navigation', { name: '样题列表' }).getByRole('button')
        await expect(papers.first()).toBeVisible()
        for (const row of await papers.all()) {
          if (await entry.isVisible()) break
          await tabTo(page, row); await page.keyboard.press('Enter')
        }
        await expect(entry).toBeVisible()
        await capture(page, info, 'exam-list')
        await tabTo(page, entry); await page.keyboard.press('Enter')
        await tabTo(page, page.getByRole('button', { name: '开始答题', exact: true })); await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: '答题卡', exact: true })).toBeVisible()
        const first = page.getByRole('group', { name: '练习 1 第 1 题', exact: true })
        await tabTo(page, first.getByRole('button', { name: 'A', exact: true })); await page.keyboard.press('Enter')
        await capture(page, info, 'exam-answer')
        await tabTo(page, page.getByRole('button', { name: '交卷', exact: true })); await page.keyboard.press('Enter')
        await expect(page.getByRole('button', { name: '继续作答' })).toBeFocused()
        await tabTo(page, page.getByRole('button', { name: '仍然交卷' })); await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: '听力结果' })).toBeFocused()
        for (const label of ['官方答案页', '听力原文', '考生册']) {
          const tab = page.getByRole('tab', { name: label, exact: true })
          await page.getByRole('tablist', { name: '查看材料' }).getByRole('tab', { selected: true }).focus()
          while (await tab.getAttribute('aria-selected') !== 'true') await page.keyboard.press('ArrowRight')
          await expect(page.getByRole('img', { name: new RegExp(label) })).toBeVisible()
        }
        const grade = page.getByRole('combobox', { name: '练习 1 第 4 题自评分', exact: true })
        await tabTo(page, grade)
        await grade.selectOption('5')
        await expect(grade).toHaveValue('5')
        await expect(page.getByText('自动判分 5 + 自评 5', { exact: true })).toBeVisible()
        await capture(page, info, 'exam-result')
      })
    })
  }
}

test('v5 长题干仅在题卡内部滚动，主按钮始终可见', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 700 })
  const state = await context(page, [{ ...authored[0], prompt: `${'Lina cherche une petite bibliothèque près du port. '.repeat(80)} Quel lieu choisit-elle ?` }, authored[1]])
  await page.goto(state.url)
  const card = page.locator('.session5-scroll'), footer = page.locator('.session5-footer')
  await expect(page.getByRole('heading', { name: '语言聚焦' })).toBeVisible()
  expect(await card.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true)
  await page.getByRole('button', { name: 'rivière', exact: true }).click()
  await expect(page.getByRole('button', { name: '下一题' })).toBeEnabled()
  const before = await footer.boundingBox()
  await card.evaluate((e) => { e.scrollTop = e.scrollHeight })
  expect((await footer.boundingBox())!.y).toBe(before!.y)
  await expect(page.getByRole('button', { name: '下一题' })).toBeInViewport()
  await noScroll(page)
})
