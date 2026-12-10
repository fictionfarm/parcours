import AxeBuilder from '@axe-core/playwright'
import { expectShellFrame, waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import { openPlayerControls } from './support/player'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { emptyRecords } from '../../src/learn/mainlineFixture'
import { validateWordInput, validateWordRecord } from '../../src/learn/words.mjs'
import { exampleState, type ExampleEvent } from '../../src/learn/examples.mjs'
import { localDate } from '../../src/v3/learn/schedule'
import type { ExamCatalogue } from '../../src/v3/exams/types'
import { mockMainline } from './support/mainline'
import type { BlindListening } from '../../src/v3/learn/listening'

test.skip(process.env.PARCOURS_UI_V5C_FIXTURE !== '1', '使用 playwright.ui-v5c.config.ts 的自编文学构建。')

const examId = 'delf-a1-sujet-fixture-tp'
const sentence = 'Camille regarde la petite maison près du jardin avec son amie.'
const material: BlindListening = {
  source: { id: 'rfi-mots-actualite', name: 'Programme inventé', minutes: 1 }, level: 'A1', textbook: 'latelier-a1', media: 'audio-1', dictation: true,
  episode: { id: 'v5c-audio', title: 'Une maison inventée', audioUrl: '/fixture-v5c.wav', pageUrl: 'https://example.test/authored', publishedAt: '2026-10-30', duration: '00:02' },
}
function wave() {
  const samples = 8000 * 2, buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(1000 * Math.sin(2 * Math.PI * 220 * i / 8000)), 44 + i * 2)
  return buffer
}
async function fixtures(page: Page) {
  const records = emptyRecords(), at = new Date().toISOString(), speech: string[] = []
  const events: ExampleEvent[] = Array.from({ length: 60 }, (_, i) => ({ type: 'collect', exampleId: `ex-${String(i + 1).padStart(64, '0')}`, itemId: `ex-${String(i + 1).padStart(64, '0')}`, sessionId: 'v5c', at,
    sourceRef: { kind: 'free', id: 'v5c', label: '自编例句' }, text: `${sentence} Voici la phrase ${i + 1}.`, translationZh: `自编例句 ${i + 1}`, style: 'underline', anchor: sentence }))
  events.push({ ...events[0], type: 'daily', date: localDate(at) })
  const words = Array.from({ length: 70 }, (_, i) => validateWordRecord({ ...validateWordInput({ lemma: i ? `mot-${i}` : 'parler', meaningZh: `自编词条 ${i}`, partOfSpeech: i ? '名词' : '动词',
    forms: [{ form: i ? `mots-${i}` : 'parlons', context: sentence, source: '自编夹具', at }] }), id: `word-${i}`, createdAt: at, updatedAt: at }))
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (/^\/api\/(textbooks(?:\/|$)|exams(?:\/|$)|learn\/(?:exams|textbook)(?:\/|$)|reference\/tenses$)/u.test(path)) return route.continue()
    return route.fulfill({ status: 501, json: { error: `自编测试未配置接口：${path}` } })
  })
  await mockMainline(page, records, { level: 'A1' })
  await page.route('**/api/learn/tasks', (route) => route.fulfill({ json: { ladders: [], mismatches: [], unseen: [], current: null } }))
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  for (const field of ['reading', 'fluency', 'attempts', 'writing', 'speaking']) await page.route(`**/api/learn/${field}`, (route) => route.fulfill({ status: 201, json: { ...route.request().postDataJSON() as object, at } }))
  await page.route('**/api/learn/words', (route) => route.fulfill({ json: words }))
  await page.route('**/api/learn/examples', async (route) => {
    if (route.request().method() === 'POST') { const event = route.request().postDataJSON() as ExampleEvent; events.push(event); await route.fulfill({ json: event }) }
    else await route.fulfill({ json: exampleState(events) })
  })
  await page.route('**/api/learn/examples/daily', (route) => route.fulfill({ json: exampleState(events) }))
  await page.route('**/api/content/overrides?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/external/frhelper/status', (route) => route.fulfill({ json: { available: false } }))
  await page.route('**/api/speech/french', (route) => { speech.push((route.request().postDataJSON() as { text: string }).text); return route.fulfill({ contentType: 'audio/wav', body: wave() }) })
  await page.route('**/fixture-v5c.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wave() }))
  await page.route('**/api/speech/status', (route) => route.fulfill({ json: { available: true, voice: { name: '自编测试语音' }, message: '测试音频已就绪' } }))
  await page.route('**/api/ai/codex/status', (route) => route.fulfill({ json: { reachable: true, reasoningEfforts: ['low', 'medium', 'high'] } }))
  await page.route('**/api/ai/reading/status', (route) => route.fulfill({ json: { configured: false, model: 'deepseek-flash', message: '测试不连接 AI 服务。' } }))
  await page.route('**/api/transcription/status', (route) => route.fulfill({ json: { engine: { available: true }, models: [{ id: 'test', label: '自编转写替身', installed: true }], download: null } }))
  await page.route('**/api/listening/catalogue', (route) => route.fulfill({ json: [{ id: 'latelier-a1', title: 'Livre inventé A1', units: Array.from({ length: 15 }, (_, i) => ({ unit: String(i), title: `Unité ${i}`, tracks: Array.from({ length: 20 }, (_, j) => ({ ...material, media: `audio-${j}`, episode: { ...material.episode, title: `Piste ${j + 1}` } })) })) }] }))
  await page.route('**/api/listening/material?*', (route) => route.fulfill({ json: material }))
  await page.route('**/api/listening/next**', (route) => route.fulfill({ json: material }))
  await page.route('**/api/listening/options?*', (route) => route.fulfill({ json: { estimatedSeconds: 180, reasoningEffort: 'high' } }))
  await page.route('**/api/listening/questions', (route) => route.fulfill({ json: { questions: [{ kind: 'gist', question: 'Que regarde Camille ?', options: ['Une maison.', 'Une gare.', 'Une mer.'], answer: 0, evidence: sentence, explanationZh: '自编句子里提到了房子。' }], filtered: true, transcript: { text: sentence, accuracy: 'original' } } }))
  const reading = { issue: { id: 'v5c', title: 'Cahiers inventés', number: 1, textSource: 'pdf' }, article: { id: 'v5c-article', title: 'La fenêtre du jardin', author: '自编测试', readMinutes: 2, wordCount: 400, level: 'A1', section: '自编测试', spreads: [{ page: 1, text: Array.from({ length: 20 }, () => sentence).join('\n\n'), wordCount: 400 }] }, originalUrl: '', sequence: { index: 1, total: 1 } }
  for (const path of ['daily?*', 'article?*']) await page.route(`**/api/library/cahiers/${path}`, (route) => route.fulfill({ json: reading }))
  await page.route('**/api/library/cahiers/index', (route) => route.fulfill({ json: { issues: [{ id: 'v5c', title: 'Cahiers inventés', articles: [{ id: 'v5c-article', title: reading.article.title, pages: [1], readMinutes: 2 }] }] } }))
  // 书库: invented imports, one per kind, organised (and a scan still being read), with their readers' data.
  const lit = 'book-e000000000000001', mag = 'book-e000000000000003', text = 'book-e000000000000005', at0 = '2026-11-26T08:00:00.000Z'
  const books = [
    { id: lit, kind: 'literature', title: 'Le pont inventé', author: '自编测试', format: 'txt', importedAt: at0, textSource: 'text', paragraphCount: 20, level: 'A2', chapterCount: 2, processing: { status: 'processed' } },
    { id: 'book-e000000000000002', kind: 'literature', title: 'Un brouillon inventé', author: '', format: 'txt', importedAt: at0, textSource: 'text', paragraphCount: 4, processing: { status: 'failed', error: '自编失败原因。' } },
    { id: mag, kind: 'magazine', title: 'Revue inventée', author: '', format: 'pdf', importedAt: at0, textSource: 'text', paragraphCount: 9, pageCount: 4, level: 'B1', articleCount: 1, processing: { status: 'processed' } },
    { id: 'book-e000000000000004', kind: 'magazine', title: 'Revue scannée inventée', author: '', format: 'pdf', importedAt: at0, textSource: 'ocr', paragraphCount: 0, pageCount: 30, ocr: { status: 'failed', done: 3, total: 30, error: '自编识别失败。' }, processing: { status: 'unprocessed' } },
    { id: text, kind: 'textbook', title: 'Méthode inventée', author: '', format: 'pdf', importedAt: at0, textSource: 'ocr', paragraphCount: 9, pageCount: 6, level: 'A1', sectionCount: 2, processing: { status: 'processed' } },
  ]
  const article = { id: `${mag}-a1`, issueId: mag, issueTitle: 'Revue inventée', title: 'Le marché inventé', section: '自编栏目', author: '', level: 'B1', pages: [2, 3], wordCount: 400, readMinutes: 2, textSource: 'text' }
  const textbook = { id: text, kind: 'textbook', title: 'Méthode inventée', author: '', level: 'A1', levelReasonZh: '自编。', textSource: 'ocr', pageCount: 6, processedAt: at0,
    sections: [{ title: 'Unité inventée 1', pages: { from: 2, to: 3 } }, { title: 'Unité inventée 2', pages: { from: 4, to: 6 } }], exercisePages: [3], listeningPages: [5] }
  await page.route(/\/api\/library\/(?:books|imported)(?:\/|$|\?)/u, (route) => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/library/books') return route.fulfill({ json: { books } })
    if (path === '/api/library/books/trash') return route.fulfill({ json: { books: [] } })
    if (path === '/api/library/books/state') return route.fulfill({ json: { signature: 'e2e' } })
    if (path === '/api/library/imported/literature') return route.fulfill({ json: { books: [{ id: lit, title: books[0].title, author: books[0].author, level: 'A2', textSource: 'text', processedAt: at0, paragraphCount: 20, chapters: [{ title: 'Chapitre inventé', from: 1, to: 10 }, { title: 'Chapitre suivant', from: 11, to: 20 }] }] } })
    if (path === `/api/library/books/${lit}/literature`) return route.fulfill({ json: { ...books[0], uploaded: true, levelReasonZh: '自编。', processedAt: at0,
      paragraphs: Array.from({ length: 20 }, () => sentence), chapters: [{ title: 'Chapitre inventé', from: 1, to: 10 }, { title: 'Chapitre suivant', from: 11, to: 20 }] } })
    if (path === `/api/library/books/${mag}/articles`) return route.fulfill({ json: { book: books[2], articles: [article] } })
    if (path === '/api/library/imported/magazines/article' && url.searchParams.get('id') === article.id) return route.fulfill({ json: { issue: { id: mag, title: 'Revue inventée', number: '', documentId: mag, textSource: 'text' },
      article: { ...article, spreads: [2, 3].map((page) => ({ page, text: Array.from({ length: 8 }, () => sentence).join(' '), wordCount: 200 })) }, sequence: { index: 1, total: 1 } } })
    if (path === `/api/library/books/${text}/textbook`) return route.fulfill({ json: textbook })
    if (path === `/api/library/books/${text}/pages`) return route.fulfill({ json: { title: textbook.title, accuracy: 'ocr', section: 'Unité inventée 1',
      pages: (url.searchParams.get('pages') ?? '').split(',').map((page) => ({ page: Number(page), text: Array.from({ length: 6 }, () => sentence).join('\n'), wordCount: 60 })) } })
    return route.fulfill({ status: 404, json: { error: `自编测试未配置书库接口：${path}` } })
  })
  // 书库 as a catalogue (docs/tasks/library-redesign-contract.md §1): the imports above plus one bundled issue.
  const flags = { canDelete: true, canProcess: true, canFillAuthors: false, editable: true, cover: false }
  const catalog = [
    { ...flags, id: 'v5c', segment: 'magazine', source: 'bundled', title: 'Cahiers inventés', author: 'Rédactrice inventée', info: ['N° 1'], sort: '0', status: 'new', canDelete: false, canProcess: false, canFillAuthors: true },
    ...books.map((book, i) => ({ ...flags, id: book.id, segment: book.kind, source: 'imported', title: book.title, author: book.author, info: [book.format.toUpperCase()], sort: String(i + 1),
      status: book.ocr ? 'unprocessed' : book.processing.status === 'processed' ? 'new' : book.processing.status, upload: book })),
  ]
  const contents: Record<string, object> = {
    v5c: { kind: 'magazine', sections: [{ name: 'Cinéma', articles: [{ id: 'v5c-article', title: reading.article.title, author: '', pages: [1, 1], readMinutes: 2, level: 'A1' }] }] },
    [lit]: { kind: 'literature', chapters: [{ title: 'Chapitre inventé', from: 1 }, { title: 'Chapitre suivant', from: 11 }], paragraphCount: 20 },
    [mag]: { kind: 'magazine', sections: [{ name: '自编栏目', articles: [{ id: article.id, title: article.title, author: '', pages: [2, 3], readMinutes: 2, level: 'B1' }] }] },
    [text]: { kind: 'textbook', units: textbook.sections.map((section) => ({ title: section.title, pages: [section.pages.from, section.pages.to] })) },
  }
  await page.route(/\/api\/library\/(?:catalog|cahiers\/issues)(?:\/|$|\?)/u, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/library/catalog') return route.fulfill({ json: { items: catalog } })
    if (path === '/api/library/cahiers/issues') return route.fulfill({ json: { issues: [{ id: 'v5c', title: 'Cahiers inventés', number: '1', source: 'bundled', articles: [{ id: 'v5c-article', title: reading.article.title, author: '', pages: [1], readMinutes: 2 }] },
      { id: mag, title: 'Revue inventée', source: 'imported', articles: [{ id: article.id, title: article.title, author: '', pages: [2, 3], readMinutes: 2 }] }] } })
    if (path.endsWith('/cover')) return route.fulfill({ status: 404, json: { error: '自编测试没有封面。' } })
    const item = catalog.find((entry) => path === `/api/library/catalog/${entry.id}`)
    if (item) return route.fulfill({ json: { item, contents: contents[item.id] ?? { kind: 'none', reason: '还没有整理，整理后才有目录。' } } })
    return route.fulfill({ status: 404, json: { error: `自编测试未配置书库接口：${path}` } })
  })
  return { speech, words, records }
}

// Every App.tsx route pattern appears here; query-driven workspaces have extra rows.
export const routes = [
  ['today', '/', '今天'], ['session', '/session?source=point&point=present-irreguliers', '高频不规则动词的现在时'],
  ['fluency', '/fluency?mode=conjugation', '变位速答'], ['shadow', '/fluency?mode=shadow', '跟读'], ['reread', '/fluency?mode=reread', '重复朗读'],
  ['listening', '/listening', '盲听'], ['listening-answer', '/listening?textbook=latelier-a1&media=audio-1', '盲听'],
  ['writing', '/writing', '仿写一段'], ['writing-picker', '/writing?mode=exam', '考试作文 · 选题'], ['writing-exam', '/writing?mode=exam&sujet=w-01', '写一篇作文'],
  ['speaking', '/speaking?mode=practice', '读材料，准备陈述'], ['retell', '/retell', '4/3/2 复述'],
  ['practice', '/practice', '工具'], ['tasks', '/tasks', '任务'], ['exams', '/exams?level=A1', '考试样题'], ['exam-answer', `/exams/${examId}/co`, '听力'], ['exam-result', `/exams/${examId}/co`, '听力'], ['exam-browse', `/exams/${examId}/pe`, '写作'],
  ['library', '/library', '书架'], ['textbooks', '/library/textbooks', '课本'], ['contents', '/library/textbooks/latelier-b1', 'Livre inventé B1'], ['reader', '/library/textbooks/latelier-b1/2', 'Livre inventé B1'],
  ['literature', '/library/literature', '文学'], ['literature-reader', '/library/literature/daudet-chevre', 'Un jardin inventé'],
  ['cahiers-daily', '/library/cahiers', 'La fenêtre du jardin'], ['cahiers-article', '/library/cahiers/v5c-article', 'La fenêtre du jardin'],
  ['books', '/library/books', '书库'], ['books-magazine', '/library/books/book-e000000000000003', 'Revue inventée'], ['books-literature-item', '/library/books/book-e000000000000001', 'Le pont inventé'],
  ['books-textbook', '/library/textbooks/imported/book-e000000000000005', 'Méthode inventée'],
  ['books-textbook-page', '/library/textbooks/imported/book-e000000000000005/pages/2', 'Méthode inventée'], ['books-magazine-article', '/library/magazines/book-e000000000000003-a1', 'Le marché inventé'],
  ['books-literature', '/library/literature/book-e000000000000001', 'Le pont inventé'],
  ['words', '/words', '词汇库'], ['verbs', '/verbs', '动词'], ['verb', '/verbs/parler', '动词'], ['tenses', '/tenses', '时态'], ['tense', '/tenses/present', '时态'],
  ['me', '/me', '我的'], ['examples', '/examples', '例句库'], ['settings', '/settings', '设置'], ['fallback', '/route-does-not-exist', '今天'],
] as const

async function noScroll(page: Page) {
  await expectShellFrame(page)
  for (const selector of ['.main3', '.main3 > .page5-fixed', '.textbook3-outlet', '.textbook3-outlet > .page5-fixed']) for (const element of await page.locator(selector).all()) {
    expect(await element.evaluate((el) => ({ y: el.scrollHeight <= el.clientHeight, x: el.scrollWidth <= el.clientWidth })), selector).toEqual({ y: true, x: true })
  }
  const main = (await page.locator('.main3').boundingBox())!
  for (const element of await page.locator('.page5-head, .page5-columns, .page5-footer, .pager5').all()) {
    if (!await element.isVisible()) continue
    // A pager inside an explicitly scrollable record subsection may need scrolling into view.
    if (await element.evaluate((el) => Boolean(el.closest('.history5-list')))) continue
    const box = (await element.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(main.x); expect(box.y).toBeGreaterThanOrEqual(main.y)
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width)
    expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height)
  }
  // Detect cut-off rows, including the last action in each page of a measured list.
  for (const body of await page.locator('.paged5-body, .exam5-entries, .word5-list-space').all()) {
    expect(await body.evaluate((el) => el.scrollHeight <= el.clientHeight), '分页内容应当放得下，不能靠裁切伪装').toBe(true)
  }
}
async function singleLineTools(page: Page) {
  await waitForSidebarSettled(page)
  // A closing 更多 popover keeps its controls :visible while it fades out.
  await waitForAnimationsSettled(page)
  for (const toolbar of await page.locator('.textbook3-reader .page5-head-right, .cahiers5 .page5-head-right').all()) {
    const controls = toolbar.locator('button:visible, a:visible, input:visible, select:visible, summary:visible')
    const tops = []
    const main = (await page.locator('.main3').boundingBox())!
    for (const control of await controls.all()) {
      const box = (await control.boundingBox())!
      tops.push(box.y)
      expect(box.x).toBeGreaterThanOrEqual(main.x)
      expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width)
    }
    expect(tops.length).toBeGreaterThan(1)
    expect(Math.max(...tops) - Math.min(...tops), '标题带右侧所有控件上沿应在同一行').toBeLessThanOrEqual(1)
  }
}
async function audit(page: Page, info: TestInfo, name: string, screenshot: boolean) {
  await page.evaluate(() => document.fonts.ready)
  await noScroll(page)
  await singleLineTools(page)
  expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
  await info.attach('route-check', { body: JSON.stringify({ route: page.url(), viewport: page.viewportSize(), name, noScroll: true }), contentType: 'application/json' })
  if (screenshot) {
    await waitForSidebarSettled(page)
    const path = info.outputPath(`${name}.png`)
    await page.screenshot({ path }); await info.attach(name, { path, contentType: 'image/png' })
  }
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) for (const collapsed of [false, true]) {
  test.describe(`${viewport.width}×${viewport.height} ${collapsed ? '收起' : '展开'}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
    })
    for (const [name, path, heading] of routes) test(`v5c 全路由 ${name} ${path}`, async ({ page }, info) => {
      await fixtures(page); await page.goto(`/#${path}`)
      await waitForSidebarSettled(page, collapsed)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(heading)
      if (name === 'listening-answer') {
        // 11c: the entry asks for a question group before the first listen.
        await page.getByRole('button', { name: '出一组新题' }).click()
        await expect(page.getByRole('heading', { level: 1 })).toContainText('第一遍')
        await page.getByRole('button', { name: '播放第一遍', exact: true }).click()
        await page.getByRole('button', { name: '听完了，开始复述' }).click()
        await page.getByRole('button', { name: '跳过复述' }).click()
        await expect(page.getByRole('form', { name: '听力题目' })).toBeVisible()
      }
      if (name === 'exam-answer' || name === 'exam-result') {
        await page.getByRole('button', { name: '开始答题' }).click(); await expect(page.locator('#exam5-answers')).toBeVisible()
        if (name === 'exam-result') { await page.getByRole('button', { name: '交卷', exact: true }).click(); await page.getByRole('button', { name: '仍然交卷' }).click(); await expect(page.getByRole('heading', { name: '听力结果' })).toBeVisible() }
      }
      if (name === 'examples') await expect(page.locator('.example3-row')).toContainText(sentence)
      if (name === 'words') await expect(page.locator('.word5-lemma')).toHaveText('parler')
      if (name === 'reader') await expect(page.getByRole('region', { name: '教材页面 p.2', exact: true })).toBeVisible()
      // UI v7: the page title is the sidebar entry; the chosen verb or tense heads the detail pane.
      if (name === 'verb') await expect(page.getByRole('region', { name: '动词详情' }).getByRole('heading', { level: 2 })).toHaveText('parler')
      if (name === 'tense') await expect(page.getByRole('article', { name: '时态详情' }).getByRole('heading', { level: 2 })).toHaveText('现在时')
      if (name === 'settings') await expect(page.getByText('测试音频已就绪')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      // UI v7: 我的, 设置 and 例句库 no longer use the fitted side panel (they are tab and index/detail layouts),
      // and an empty side panel (跟读) is hidden so the workspace takes the full width.
      if (name === 'shadow') {
        await expect(page.locator('.workspace5 > .panel5')).toBeHidden()
        expect(await page.locator('.workspace5 > section.page5-stack:first-child').evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width)).toBeGreaterThan(.99)
      }
      // 变位速答 is one card, as in the grammar round: the question and its feedback share it, with no side column.
      if (name === 'fluency') {
        await expect(page.locator('.workspace5')).toHaveCount(0)
        // As wide as the page head above it.
        expect(await page.locator('.session5-card').evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.querySelector('.page5-head')!.getBoundingClientRect().width)).toBeGreaterThan(.99)
      }
      if (['reread', 'writing'].includes(name)) {
        // Sparse statistics/settings must take their content height, without a tall empty panel.
        const panel = page.locator('.page5-fit-panel')
        await expect(panel).toBeVisible()
        expect(await panel.evaluate((element) => element.getBoundingClientRect().height < element.parentElement!.getBoundingClientRect().height)).toBe(true)
        expect(await panel.evaluate((element) => {
          const content = element.querySelector('.page5-scroll')!
          return content.scrollHeight <= content.clientHeight
        })).toBe(true)
      }
      if (name === 'session' || name === 'fluency') {
        const question = page.locator(name === 'session' ? '.form3 .what' : '.fluency3-question')
        // UI v7 (drills7.css): the question uses the title size and the answer field is at most 360px wide.
        await expect(question).toHaveCSS('font-size', '20px')
        const [field, form] = await page.locator('.form3 input').first().evaluate((element) => [element.getBoundingClientRect().width, element.closest('.form3')!.getBoundingClientRect().width])
        expect(Math.abs(field - Math.min(360, form))).toBeLessThanOrEqual(1)
      }
      if (name.startsWith('cahiers-')) {
        const article = (await page.locator('.reader-article').boundingBox())!, folio = (await page.locator('.reader-folio').first().boundingBox())!
        const scroller = (await page.locator('.reader-main').boundingBox())!
        // UI v7 (pages7.css): the folio sits above its paragraph inside the article column, not in the left margin.
        const paragraph = (await page.locator('.reading3-paragraph > p').first().boundingBox())!
        expect(article.x).toBeGreaterThanOrEqual(scroller.x)
        expect(folio.x).toBeGreaterThanOrEqual(article.x)
        expect(folio.x + folio.width).toBeLessThanOrEqual(article.x + article.width)
        expect(folio.y + folio.height).toBeLessThanOrEqual(paragraph.y + 1)
        expect(article.x + article.width).toBeLessThan(scroller.x + scroller.width)
        // Count actual rendered characters in the first prose line, not a CSS token value.
        const count = await page.locator('.reading3-paragraph > p').first().evaluate((p) => {
          const text = p.firstChild!, range = document.createRange()
          range.setStart(text, 0); range.setEnd(text, 1)
          const top = range.getBoundingClientRect().top
          let length = 1
          for (; length < (text.textContent?.length ?? 0); length++) {
            range.setStart(text, length); range.setEnd(text, length + 1)
            if (range.getBoundingClientRect().top > top + 2) break
          }
          return length
        })
        expect(count).toBeLessThanOrEqual(80)
      }
      if (name === 'tenses' || name === 'tense') {
        // UI v7: one unpaged index of all 18 tenses.
        await expect(page.getByRole('navigation', { name: '时态索引' }).getByRole('link')).toHaveCount(18)
        await expect(page.getByRole('navigation', { name: /分页/u })).toHaveCount(0)
      }
      if (name === 'verbs') await expect(page.getByRole('searchbox', { name: '搜索动词' })).toHaveAttribute('placeholder', '搜索')
      await audit(page, info, name, true)
      if (['reader', 'cahiers-daily', 'cahiers-article'].includes(name)) {
        const more = page.getByRole('button', { name: '更多', exact: true })
        await more.focus(); await page.keyboard.press('Enter')
        const tools = page.getByRole('group', { name: '更多工具' })
        await expect(tools).toBeVisible()
        await page.keyboard.press('Tab'); await expect(tools.getByRole('link').first()).toBeFocused()
        await page.keyboard.press('Escape'); await expect(more).toBeFocused(); await expect(tools).toBeHidden()
        await singleLineTools(page)
      }
    })
    for (const path of ['/library/textbooks/latelier-b1', '/library/textbooks/latelier-b1/2']) test(`v5d 进度失败提示与重试 ${path}`, async ({ page }, info) => {
      await fixtures(page)
      let failed = true
      await page.route('**/api/learn/textbook/progress', (route) => route.fulfill(failed ? { status: 503, json: { error: '自编读取失败' } } : { json: {} }))
      await page.goto(`/#${path}`)
      const warning = page.getByRole('alert').filter({ hasText: '阅读进度读取失败' })
      await expect(warning).toBeVisible()
      // UI v7: the title row is the h1's own container (the contents page has no .page5-head).
      const header = (await page.locator('.main3 h1').first().locator('..').boundingBox())!, box = (await warning.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(header.y + header.height)
      await audit(page, info, path.endsWith('/2') ? 'reader-progress-error' : 'contents-progress-error', true)
      failed = false
      await warning.getByRole('button', { name: '重试读取进度' }).focus(); await page.keyboard.press('Enter')
      await expect(warning).toHaveCount(0); await noScroll(page)
    })
    test('v5d 书架有记录时继续入口和两列高度', async ({ page }, info) => {
      const { records } = await fixtures(page)
      records.reading.push({ kind: 'free', source: 'literature', docId: 'daudet-chevre', from: 1, to: 5, at: '2026-10-30', words: 100, seconds: 30, lookups: 0, sessionId: 'v5d-authored' })
      await page.route('**/api/learn/textbook/progress', (route) => route.fulfill({ json: { 'latelier-b1': { lastPage: 3, at: '2026-10-30', pages: [2, 3], units: {} } } }))
      await page.goto('/#/library')
      // UI v7: each of the three shelves shows one card that continues where you were (no separate 继续 links).
      const card = (name: string) => page.getByRole('region', { name, exact: true }).locator('a.rd-shelf-card')
      await expect(card('课本')).toHaveAttribute('href', '#/library/textbooks/latelier-b1/3')
      await expect(card('文学')).toHaveAttribute('href', '#/library/literature/daudet-chevre?paragraph=4')
      await expect(card('电影手册')).toHaveAttribute('href', '#/library/cahiers/v5c-article')
      // The shelves sit side by side in one row of equal height, and nothing in them is clipped.
      const shelf = page.locator('.rd-shelf-three')
      expect(await shelf.evaluate((element) => {
        const boxes = Array.from(element.children, (child) => child.getBoundingClientRect())
        return boxes.length === 3 && boxes.every((box) => Math.abs(box.top - boxes[0].top) <= 1 && Math.abs(box.height - boxes[0].height) <= 1)
          && [element, ...Array.from(element.children)].every((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)
      })).toBe(true)
      await audit(page, info, 'library-progress', true)
    })
    test('v5d 盲听来源用键盘切换', async ({ page }, info) => {
      await fixtures(page); await page.goto('/#/listening')
      // UI v7: the source tabs became one index (RFI 节目, then the book's units) beside a detail pane.
      const index = page.getByRole('navigation', { name: '节目与单元' })
      const daily = index.getByRole('button', { name: '每日盲听', exact: true }), unit = index.getByRole('button', { name: /^Unité 0 /u })
      await daily.focus(); await page.keyboard.press('Enter')
      await expect(daily).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('region', { name: '每日盲听' }).getByRole('link', { name: '开始每日盲听' })).toBeVisible()
      await audit(page, info, 'listening-rfi', true)
      await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await expect(unit).toBeFocused()
      await page.keyboard.press('Enter'); await expect(unit).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('region', { name: '单元音轨' }).getByRole('link', { name: /^Piste 1(?!\d)/u })).toBeVisible()
      await noScroll(page)
    })
  })
}

test('v5c 六套样题、星标和下拉的键盘操作', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); const { words } = await fixtures(page)
  const catalogue = await (await page.request.get('/api/exams')).json() as ExamCatalogue
  const source = catalogue.exams.find((exam) => exam.id === examId)!
  await page.route('**/api/exams', (route) => route.fulfill({ json: { exams: Array.from({ length: 20 }, (_, i) => ({ ...source, id: `delf-a1-sujet-${i + 1}-tp`, title: `自编样题 ${i + 1}` })), results: {} } }))
  // UI v7: the papers are one index beside the detail (no "20 套样题" count or pages); at least six fit in view.
  await page.goto('/#/exams?level=A1')
  const papers = page.getByRole('navigation', { name: '样题列表' }).getByRole('button')
  await expect(papers).toHaveCount(20)
  await expect.poll(() => papers.evaluateAll((elements) => {
    const index = elements[0].closest('nav')!.getBoundingClientRect()
    return elements.filter((element) => { const box = element.getBoundingClientRect(); return box.top >= index.top && box.bottom <= index.bottom }).length
  })).toBeGreaterThanOrEqual(6); await noScroll(page)
  await page.goto('/#/words'); const star = page.getByRole('button', { name: '星标', exact: true })
  await star.focus(); await expect(star).toBeFocused()
  await page.route('**/api/learn/words/word-0', (route) => { words[0].starred = true; return route.fulfill({ json: words[0] }) })
  const patched = page.waitForRequest((request) => request.url().endsWith('/api/learn/words/word-0') && request.method() === 'PATCH')
  await page.keyboard.press('Space'); expect((await patched).postDataJSON()).toEqual({ starred: true }); await expect(star).toHaveAttribute('aria-pressed', 'true')
  // Native <select> keyboard handling belongs to the browser (on macOS ArrowDown opens the menu); check the restyled control still selects.
  const sort = page.getByRole('combobox', { name: '排序' }); await sort.focus(); await expect(sort).toBeFocused(); await sort.selectOption('alphabetical')
  await expect(sort).toHaveValue('alphabetical')
})
for (const [path, selector] of [['/words', '.word3-detail .speak5-button'], ['/examples', '.example3-row .speak5-button'], ['/verbs/parler', '[aria-label="动词详情"] .speak5-button']] as const) {
  test(`v5c 朗读进入唯一顶栏播放器 ${path}`, async ({ page }) => {
    const { speech } = await fixtures(page); await page.goto(`/#${path}`)
    const button = page.locator(selector).first(); await button.focus(); await page.keyboard.press('Enter')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-global-audio] audio')).toHaveCount(1)
    await expect(page.getByRole('region', { name: '音频播放' })).toBeVisible()
    await expect.poll(() => page.locator('[data-global-audio] audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
    await page.keyboard.press('Space'); await expect(button).toHaveAttribute('aria-pressed', 'false')
    const calls = speech.length; await page.keyboard.press('Enter'); await expect(button).toHaveAttribute('aria-pressed', 'true'); expect(speech).toHaveLength(calls)
    const controls = await openPlayerControls(page)
    await expect(controls.getByRole('slider', { name: '播放进度' })).toBeVisible()
    expect(await controls.evaluate((dialog) => {
      const box = dialog.getBoundingClientRect()
      const inputs = Array.from(dialog.querySelectorAll<HTMLElement>('input, button'))
      return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
        && inputs.every((control) => {
          const bounds = control.getBoundingClientRect(), hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
          return Boolean(hit && control.contains(hit))
        })
    }), '圆角内容面板不能裁掉播放器浮层控件').toBe(true)
  })
}
