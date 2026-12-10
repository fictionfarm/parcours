import { waitForAnimationsSettled } from './support/motion'
import { waitForSidebarSettled } from './support/shell'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { emptyRecords, fixtureBook } from '../../src/learn/mainlineFixture'
import { makeSession } from '../../src/learn/coreSession.mjs'
import { unitProgress } from '../../src/learn/mainline.mjs'
import { adaptAcfle, type AcfleItem } from '../../src/learn/acfle.mjs'
import chunkFile from '../fixtures/chunks.json' with { type: 'json' }
import { localDate } from '../../src/v3/learn/schedule'
import type { Attempt, Chunk, FluencyRecord, ReadingRecord } from '../../src/v3/learn/types'

test.skip(process.env.PARCOURS_PHASE11D_FIXTURE !== '1', '使用 scripts/phase11d/run-e2e.sh 的自编材料构建。')
test.describe.configure({ timeout: 90_000 })
const authored: AcfleItem = { id: 'acfle:phase11d:1', kind: 'choice', level: 'A2', prompt: 'Nora ___ une lampe.', instruction: 'Choisissez le verbe.',
  choices: ['allume', 'allumes'], answers: [['allume']], correctChoiceIndex: 0, blanks: 0,
  sourceRef: { kind: 'acfle', id: 'phase11d', label: '自编回归题' }, blindCheck: { status: 'agree' } }
const question = adaptAcfle([authored], { level: 'A2' })[0]
const chunks: Chunk[] = chunkFile.units['0'].map((row) => ({ ...row, id: `textbook:latelier-a1:${row.id}`, level: 'A1', source: { kind: 'textbook', bookId: 'latelier-a1', unit: '0', page: row.page } }))
function wave() {
  const rate = 8000, samples = rate * 60, buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(500 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2)
  return buffer
}
async function fixtures(page: Page) {
  const records = emptyRecords(), book = fixtureBook('latelier-a1', ['0']), at = new Date().toISOString(), today = localDate(at)
  book.chunks = chunks
  book.media = [{ ...book.media[0], id: 'audio-2', piste: 2, file: 'authored-two.wav' }]
  records.reading.push({ kind: 'free', source: 'literature', docId: 'daudet-chevre', from: 1, to: 12, words: 120, seconds: 90, lookups: 0, at, sessionId: 'authored-reading' })
  records.attempts.push({ itemId: question.id, sourceRef: question.sourceRef, unitRef: { kind: 'textbook', id: 'latelier-a2', unit: '0', label: '自编 A2' },
    answer: 'allume', correct: true, kind: 'first', at: '2020-01-01T12:00:00Z', ms: 1000, sessionId: 'old-review' })
  records.fluency.push({ kind: 'chunk', chunkId: chunks[0].id, source: chunks[0].source, answer: chunks[0].fr, right: true, inTime: true, retry: false,
    ms: 1000, limitMs: 6250, at: '2020-01-01T12:00:00Z', sessionId: 'old-chunk' })
  const current = unitProgress(book, book.units[0], [book], records)
  const session = makeSession({ current, records, today, at, candidates: { itemIds: [], reviewIds: [question.id], tenses: ['présent'], writing: { itemId: 'mainline-latelier-a1-0-write', title: '自编输出', words: 40 } } })!
  session.tasks[1] = { ...session.tasks[1], kind: 'grammar', itemIds: [], reviewIds: [question.id] }
  session.tasks[3] = { ...session.tasks[3], kind: 'retell', media: book.media }
  records.mainline!.push(session)
  const article = { id: '11d-article', title: 'Le cadre du jardin', level: 'B1', wordCount: 160, readMinutes: 2, pages: [1],
    spreads: [{ page: 1, text: Array.from({ length: 12 }, () => 'Nora filme un jardin. Le cadre reste bleu.').join('\n\n') }] }
  const issue = { id: '11d-issue', title: 'Revue inventée', number: '11', textSource: 'pdf', articles: [article] }
  const modelCalls: string[] = []
  let releaseCatalogue: (() => void) | undefined
  let holdCatalogue = false
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname
    const json = (value: unknown, status = 200) => route.fulfill({ json: value, status })
    if (path === '/api/learn/records') return json(records)
    if (path === '/api/learn/mainline/catalogue') {
      if (holdCatalogue) await new Promise<void>((resolve) => { releaseCatalogue = resolve })
      return json([book])
    }
    if (path === '/api/learn/mainline/sync') return json({})
    if (path === '/api/learn/mainline/events') return json(request.postDataJSON())
    if (path === '/api/acfle/exercises') return json(url.searchParams.get('unit')?.startsWith('latelier-a2:') ? [authored] : [])
    if (path === '/api/books/exercises' || path === '/api/content/overrides') return json([])
    if (path === '/api/learn/attempts') { const saved = { ...request.postDataJSON() as Attempt, at }; records.attempts.push(saved); return json(saved, 201) }
    if (path === '/api/learn/reading') { const saved = { ...request.postDataJSON() as ReadingRecord, at }; records.reading.push(saved); return json(saved, 201) }
    if (path === '/api/learn/fluency') { const saved = { ...request.postDataJSON() as FluencyRecord, at }; records.fluency.push(saved); return json(saved, 201) }
    if (path === '/api/learn/flags') return json({ ...request.postDataJSON() as object, at }, 201)
    if (path === '/api/learn/tasks') return json({ ladders: [], mismatches: [], unseen: [], current: null })
    if (path === '/api/learn/examples' || path === '/api/learn/examples/daily') return json({ examples: [], daily: {} })
    if (path === '/api/learn/words') return json([])
    if (path === '/api/external/frhelper/status') return json({ available: false })
    if (path === '/api/textbooks') return json([book])
    if (path === '/api/learn/textbook/progress') return json({})
    if (path.endsWith('/media/authored-two.wav')) return route.fulfill({ contentType: 'audio/wav', body: wave() })
    if (path === '/api/listening/catalogue') return json([])
    if (path === '/api/library/cahiers/index') return json({ generatedAt: at, counts: { issues: 1, articles: 1, readingDays: 1 }, issues: [issue] })
    if (path === '/api/library/cahiers/article' || path === '/api/library/cahiers/daily') return json({ article, issue, originalUrl: '', sequence: { index: 1, total: 1 } })
    if (path === '/api/library/cahiers/page') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#efebe4"/><text x="40" y="70">Page inventée</text></svg>' })
    if (/\/api\/(?:ai|reading\/explain|speech\/french|speaking|writing)/u.test(path)) modelCalls.push(path)
    return json({ error: `自编测试未配置接口：${path}` }, 501)
  })
  return { records, session, modelCalls, delayCatalogue: () => { holdCatalogue = true }, releaseCatalogue: () => { holdCatalogue = false; releaseCatalogue?.() } }
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 180; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`键盘未到达 ${await target.textContent()}`)
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function insideViewport(page: Page, target: Locator) {
  const box = await target.boundingBox(), size = page.viewportSize()!
  expect(box).not.toBeNull(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(size.width); expect(box!.y + box!.height).toBeLessThanOrEqual(size.height)
  // A control may have a bounding box even while an overflow ancestor clips it.
  expect(await target.evaluate((el) => {
    const b = el.getBoundingClientRect()
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), r = parent.getBoundingClientRect()
      if (/(auto|scroll|hidden|clip)/u.test(style.overflowY) && (b.top < r.top - 1 || b.bottom > r.bottom + 1)) return false
    }
    return true
  })).toBe(true)
}
async function capture(page: Page, info: TestInfo, name: string) {
  await waitForSidebarSettled(page)
  await page.evaluate(() => document.fonts.ready)
  for (const region of await page.locator('.main3, .main3 > .page5-fixed').all()) {
    expect(await region.evaluate((el) => ({ x: el.scrollWidth <= el.clientWidth, y: el.scrollHeight <= el.clientHeight }))).toEqual({ x: true, y: true })
  }
  expect(await page.locator('.main3').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)')
  // UI v7 controls fade their colour on focus; audit the colour the page rests at.
  await waitForAnimationsSettled(page)
  const axe = await new AxeBuilder({ page }).analyze()
  await info.attach(`${name}-axe`, { body: JSON.stringify(axe, null, 2), contentType: 'application/json' })
  expect(axe.violations.filter((entry) => ['serious', 'critical'].includes(entry.impact ?? ''))).toEqual([])
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' })
}
const main = (page: Page) => page.locator('.main3')
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
/** 今天 (UI v7): the four lines are tabs over one panel. Reach the selected tab with Tab, then arrow to the line. */
const lines = (page: Page) => page.getByRole('region', { name: '核心一局四条线' })
async function openLine(page: Page, name: RegExp) {
  const target = lines(page).getByRole('tab', { name })
  await tabTo(page, lines(page).getByRole('tab', { selected: true }))
  for (let i = 0; i < 4 && await target.getAttribute('aria-selected') !== 'true'; i++) await page.keyboard.press('ArrowRight')
  await expect(target).toHaveAttribute('aria-selected', 'true')
  return lines(page).getByRole('tabpanel', { name })
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) for (const collapsed of [false, true]) {
  test.describe(`${viewport.width}×${viewport.height} 左栏${collapsed ? '收起' : '展开'}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
      // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
      await page.emulateMedia({ reducedMotion: 'reduce' })
    })
    test('今天分开数量和等级；错答大句子更正，报告按钮完整可见', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/')
      const focus = await openLine(page, /^语言聚焦/u)
      await expect(focus).toContainText('本单元题库：变位 6 题')
      await expect(focus).toContainText('这一轮：本单元 0 题 · 到期复习 1 题（含 A2）')
      await expect(focus).not.toContainText('尚无可用练习')
      await capture(page, info, 'today-counts')
      await activate(page, focus.getByRole('button', { name: '开始复习', exact: true }))
      await expect(main(page).getByText('到期复习 · A2', { exact: true })).toBeVisible()
      await activate(page, page.getByRole('button', { name: 'allumes', exact: true }))
      await expect(page.locator('.prompt3')).toHaveText('Nora allume une lampe.')
      await expect(page.locator('.prompt3 .is-answer')).toHaveText('allume')
      await expect(page.locator('.session5-chosen del')).toHaveText('allumes')
      const flag = page.getByRole('button', { name: '这题有问题', exact: true })
      await insideViewport(page, flag)
      await capture(page, info, 'session-wrong')
      await activate(page, flag)
      await tabTo(page, page.getByRole('textbox', { name: '哪里有问题' })); await page.keyboard.insertText('自编回归测试')
      await activate(page, page.getByRole('button', { name: '算了', exact: true }))
      expect(state.modelCalls).toEqual([])
    })
    test('今天第四步复述一致；延迟加载不混入文学；窄栏音频可暂停', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/')
      const fluency = await openLine(page, /^流利度/u)
      await activate(page, fluency.getByRole('button', { name: '开始', exact: true }))
      await expect(page.getByRole('combobox')).toHaveValue('textbook:audio-2')
      expect(new URLSearchParams(page.url().split('?')[1]).get('activity')).toBe(state.session.tasks[3].activityId)
      // Reopen that exact Today link while the catalogue is still loading.
      state.delayCatalogue()
      await page.reload()
      await expect(main(page).getByText('正在准备复述…')).toBeVisible()
      await expect(main(page).getByText(/Un jardin inventé/)).toHaveCount(0)
      state.releaseCatalogue()
      await expect(page.getByRole('combobox')).toHaveValue('textbook:audio-2')
      // UI v7 shows the title once, in the 同一份内容 aside, matching the selected track above.
      await expect(main(page).getByRole('heading', { name: 'Piste 2', exact: true })).toHaveCount(1)
      await expect(main(page).getByRole('region', { name: '同一份内容' }).getByRole('heading', { name: 'Piste 2', exact: true })).toBeVisible()
      await activate(page, page.getByRole('button', { name: '播放本单元音频' }))
      await expect.poll(() => page.locator('audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
      await expect(page.locator('[data-global-audio] audio')).toHaveCount(1)
      if (!collapsed) await activate(page, page.getByRole('button', { name: '收起左栏' }))
      await waitForSidebarSettled(page, true)
      const player = page.getByRole('region', { name: '音频播放' })
      const pause = player.getByRole('button', { name: '暂停', exact: true })
      await insideViewport(page, pause)
      await activate(page, pause)
      // UI v7: the bar shows the time left (the full "elapsed / total" moved into the 音频控制 popover's scrub bar).
      await expect(player.getByRole('status')).toHaveText('已暂停')
      await expect(player.locator('.rd-time')).toBeVisible()
      await expect(player.locator('.rd-time')).toHaveText(/^−\d+:\d{2}$/u)
      await expect(player.getByRole('button', { name: '播放', exact: true })).toBeVisible()
      await capture(page, info, 'retell-compact-paused')
      await activate(page, page.getByRole('button', { name: '展开左栏' }))
      await waitForSidebarSettled(page, false)
      await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible()
      await capture(page, info, 'retell-expanded-paused')
      await activate(page, page.getByRole('button', { name: '开始三轮复述' }))
      await expect(main(page).getByLabel('复述倒计时')).toHaveText('4:00')
      expect(state.modelCalls).toEqual([])
    })
    test('口语补充讲解按话题；主线写作中性标签', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/speaking?book=latelier-a1&unit=8')
      const telephone = page.getByRole('button', { name: /补充讲解 · (?:自编)?打电话/ })
      await activate(page, telephone)
      await expect(page.getByRole('region', { name: /补充讲解 · (?:自编)?打电话/ })).toBeVisible()
      await capture(page, info, 'speaking-telephone')
      await page.keyboard.press('Escape'); await expect(telephone).toBeFocused()
      await page.goto('/#/speaking?book=latelier-a1&unit=1')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('读材料，准备陈述')
      await expect(page.getByRole('button', { name: /补充讲解/ })).toHaveCount(0)
      await capture(page, info, 'speaking-no-unrelated-note')
      await page.goto('/#/writing?book=latelier-a1&unit=0')
      await expect(main(page).locator('.page5-info')).toContainText('A1 · 短文')
      await tabTo(page, page.getByRole('textbox', { name: '你的习作' })); await page.keyboard.insertText('Je suis Nora.')
      await capture(page, info, 'writing-neutral-genre')
      expect(state.modelCalls).toEqual([])
    })
    test('书架状态与入口；文学从第十二段续读并可从头读', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/library')
      // UI v7: 书架 holds only the three shelves; 盲听 and 阶梯任务 moved to the sidebar (工具 and 我的).
      for (const [name, href] of [['课本', '#/library/textbooks'], ['文学', '#/library/literature'], ['电影手册', '#/library/cahiers']]) {
        await expect(main(page).getByRole('region', { name, exact: true }).getByRole('link', { name: '全部', exact: true })).toHaveAttribute('href', href)
      }
      if (!collapsed) {
        await activate(page, nav(page).getByRole('button', { name: '展开工具', exact: true }))
        await expect(nav(page).getByRole('link', { name: '盲听', exact: true })).toHaveAttribute('href', '#/listening')
        await activate(page, nav(page).getByRole('button', { name: '展开我的', exact: true }))
        await expect(nav(page).getByRole('link', { name: '阶梯任务', exact: true })).toHaveAttribute('href', '#/tasks')
      }
      await expect(main(page).getByText(/还没上线/)).toHaveCount(0)
      await expect(main(page).getByRole('region', { name: '文学', exact: true })).toContainText('第 12 段 / 40')
      await capture(page, info, 'library-live-entries')
      await activate(page, main(page).getByRole('region', { name: '文学', exact: true }).getByRole('link', { name: '全部', exact: true }))
      await activate(page, main(page).getByRole('link').filter({ hasText: 'daudet-chevre' }))
      const resumed = page.getByRole('group', { name: '第 12 段', exact: true })
      await expect(resumed).toBeFocused()
      await insideViewport(page, resumed)
      await expect(page.getByRole('status').filter({ hasText: '接着读第 12 段' })).toHaveCount(1)
      await capture(page, info, 'literature-resumed')
      await activate(page, page.getByRole('button', { name: '从头读' }))
      await expect(page.getByRole('group', { name: '第 1 段', exact: true })).toBeFocused()
      await insideViewport(page, page.getByRole('group', { name: '第 1 段', exact: true }))
      expect(state.modelCalls).toEqual([])
    })
    test('电影手册浮层互斥；Esc 回焦点；原刊页收起浮层', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/library/cahiers/11d-article')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Le cadre du jardin')
      const contents = page.getByRole('button', { name: '本期目录' }), more = page.getByRole('button', { name: '更多' })
      await activate(page, contents)
      await activate(page, more)
      await expect(contents).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('navigation', { name: '本期目录' })).toHaveCount(0)
      await capture(page, info, 'cahiers-more')
      await page.keyboard.press('Escape'); await expect(more).toBeFocused(); await expect(more).toHaveAttribute('aria-expanded', 'false')
      await activate(page, contents)
      await page.keyboard.press('Escape'); await expect(contents).toBeFocused(); await expect(contents).toHaveAttribute('aria-expanded', 'false')
      await activate(page, more)
      await activate(page, page.getByRole('button', { name: '对照原刊页' }))
      await expect(page.getByRole('img', { name: '原刊第 1 页' })).toBeVisible()
      await expect(more).toHaveAttribute('aria-expanded', 'false'); await expect(contents).toHaveAttribute('aria-expanded', 'false')
      await expect(more).toBeFocused()
      expect(state.modelCalls).toEqual([])
    })
    test('练习词汇入口高亮词汇库并保留返回练习', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/practice')
      // UI v7: 工具 no longer lists 词汇库; its entry is 我的 > 词汇库 in the sidebar. A collapsed sidebar
      // shows only the four parent icons, so that variant opens the page by address.
      if (collapsed) await page.goto('/#/words')
      else {
        await activate(page, nav(page).getByRole('button', { name: '展开我的', exact: true }))
        await activate(page, nav(page).getByRole('link', { name: '词汇库', exact: true }))
      }
      await expect(main(page).getByRole('heading', { name: '词汇库', exact: true })).toBeAttached()
      await expect(nav(page).getByRole('link', { name: collapsed ? '我的' : '词汇库', exact: true })).toHaveClass(/active/)
      const back = nav(page).getByRole('link', { name: '工具', exact: true })
      await expect(back).toHaveAttribute('href', '#/practice')
      await capture(page, info, 'words-from-practice')
      await activate(page, back)
      await expect(main(page).getByRole('heading', { name: '工具', exact: true })).toBeAttached()
      await expect(main(page).getByRole('navigation', { name: '专项练习' })).toBeVisible()
      expect(state.modelCalls).toEqual([])
    })
    test('语块开始前与进度旁显示本轮数量；卡片仅标教材单元', async ({ page }, info) => {
      const state = await fixtures(page)
      await page.goto('/#/practice')
      const entry = main(page).getByRole('navigation', { name: '专项练习' }).getByRole('link', { name: /^语块回想/u })
      await expect(entry).toContainText('到期 1 · 新 5')
      await activate(page, entry)
      await expect(main(page).locator('.page5-info')).toContainText('到期 1 · 新 5')
      await expect(page.getByLabel('语块出处')).toHaveText("L'atelier A1 · 第 0 单元")
      await expect(page.getByRole('textbox', { name: '写出法语语块' })).toBeFocused()
      await capture(page, info, 'chunks-counts-source')
      // Deliberately wrong after the screenshot; use the unchanged retry flow by keyboard.
      await page.keyboard.insertText('erreur'); await page.keyboard.press('Enter')
      await expect(page.getByText('没想起', { exact: true })).toBeVisible()
      await expect(page.getByRole('textbox', { name: '再打一遍法语语块' })).toBeFocused()
      await page.keyboard.insertText(chunks[0].fr); await page.keyboard.press('Enter')
      await expect(page.getByRole('textbox', { name: '写出法语语块' })).toBeFocused()
      await expect(main(page).locator('.page5-info')).toContainText('2 / 6 个 · 到期 1 · 新 5')
      expect(state.modelCalls).toEqual([])
    })
  })
}
