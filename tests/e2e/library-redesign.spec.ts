import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/* 书库 as a catalogue (docs/tasks/library-redesign-contract.md §6–§7). Every item and line of text here is
   invented; the library endpoints are answered by page.route, the rest by the test server's empty folders. */

const MAG = 'book-f000000000000001', DUP = 'book-f000000000000002', NOVEL = 'book-f000000000000003', TEXT = 'book-f000000000000004'
const sentence = 'Une phrase inventée pour le test, sans aucun texte réel.'
const flags = { canDelete: false, canProcess: false, canFillAuthors: false, editable: true, cover: true }
const upload = (id: string, kind: string, title: string) => ({ id, kind, title, author: '', format: 'pdf', importedAt: '2026-12-01T08:00:00.000Z', textSource: 'text', paragraphCount: 20, pageCount: 8,
  processing: { status: 'processed' } })
const issues = Array.from({ length: 6 }, (_, i) => ({ ...flags, id: `cahiers-inv${i}`, segment: 'magazine', source: 'bundled', title: `Revue inventée · N° ${90 - i}`, author: i === 2 ? '' : 'Rédactrice Inventée',
  info: [`N° ${90 - i}`, '6 篇'], sort: `0-${i}`, status: i === 0 ? 'reading' : 'new', progress: i === 0 ? { read: 2, total: 6, unit: 'articles' } : undefined, canFillAuthors: true }))
const items = [
  ...issues,
  { ...flags, id: MAG, segment: 'magazine', source: 'imported', title: 'Revue importée', author: '', info: ['PDF', '8 页'], sort: '1-a', status: 'new', canDelete: true, canProcess: true, canFillAuthors: true, upload: upload(MAG, 'magazine', 'Revue importée') },
  { ...flags, id: DUP, segment: 'magazine', source: 'imported', title: 'Revue inventée · N° 89', author: '', info: ['N° 89'], sort: '1-b', status: 'new', canDelete: true, canProcess: true,
    duplicateOf: { id: 'cahiers-inv1', number: '89' }, upload: upload(DUP, 'magazine', 'Revue inventée · N° 89') },
  { ...flags, id: 'literature-conte', segment: 'literature', source: 'bundled', title: 'Un conte inventé', author: 'Auteur Imaginaire', info: ['A2'], sort: 'a', status: 'reading', cover: false, progress: { read: 30, total: 100, unit: 'percent' } },
  { ...flags, id: NOVEL, segment: 'literature', source: 'imported', title: 'Le pont inventé', author: 'Autrice Imaginaire', info: ['EPUB'], sort: 'b', status: 'new', canDelete: true, canProcess: true,
    upload: { ...upload(NOVEL, 'literature', 'Le pont inventé'), format: 'epub' } },
  { ...flags, id: 'textbook-inv-a1', segment: 'textbook', source: 'bundled', title: 'Livre inventé A1', author: 'Éditions inventées', info: ['A1'], sort: 'a1', status: 'new' },
  { ...flags, id: TEXT, segment: 'textbook', source: 'imported', title: 'Méthode inventée', author: '', info: ['A1'], sort: 'a1-z', status: 'new', canDelete: true, canProcess: true, upload: upload(TEXT, 'textbook', 'Méthode inventée') },
]
const articles = (prefix: string) => ['Un plan inventé', 'Une salle inventée', 'Un entretien inventé'].map((title, i) => ({ id: `${prefix}-a${i + 1}`, title, author: i ? '' : 'Nom Inventé', pages: [i * 2 + 2, i * 2 + 3], readMinutes: 3, level: 'B1' }))
const contents: Record<string, object> = {
  [MAG]: { kind: 'magazine', sections: [{ name: 'Cinéma', articles: articles(MAG).slice(0, 2) }, { name: 'Entretiens', articles: articles(MAG).slice(2) }] },
  [NOVEL]: { kind: 'literature', chapters: [], paragraphCount: 20 },
  [TEXT]: { kind: 'textbook', units: [{ title: 'Unité 1 · Inventée', pages: [2, 5] }, { title: 'Unité 2 · Inventée', pages: [6, 8] }] },
}
const bundledIssue = { id: 'cahiers-inv0', title: 'Revue inventée · Mars', number: '90', source: 'bundled', articles: [{ id: 'cahiers-inv0-a1', title: 'La fenêtre inventée', author: 'Nom Inventé', pages: [1], readMinutes: 2 }] }
const importedIssue = { id: MAG, title: 'Revue importée', source: 'imported', articles: articles(MAG).map(({ id, title, author, pages, readMinutes }) => ({ id, title, author, pages, readMinutes })) }

async function mock(page: Page) {
  await page.route(/\/api\/library\/(?:catalog|cahiers|books|imported)(?:\/|$|\?)/u, (route) => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/library/catalog') return route.fulfill({ json: { items } })
    if (path.endsWith('/cover')) return route.fulfill({ status: 404, json: { error: '测试没有封面。' } })
    const item = items.find((entry) => path === `/api/library/catalog/${entry.id}`)
    if (item) return route.fulfill({ json: { item, contents: contents[item.id] ?? { kind: 'magazine', sections: [{ name: 'Cinéma', articles: articles(item.id) }] } } })
    if (path === '/api/library/cahiers/issues') return route.fulfill({ json: { issues: [bundledIssue, importedIssue] } })
    if (path === '/api/library/cahiers/daily' || path === '/api/library/cahiers/article') return route.fulfill({ json: {
      issue: { id: 'cahiers-inv0', title: 'Revue inventée', number: '90', documentId: 'cahiers-inv0' },
      article: { id: 'cahiers-inv0-a1', issueId: 'cahiers-inv0', title: 'La fenêtre inventée', author: 'Nom Inventé', level: 'B1', pages: [1], readMinutes: 2, wordCount: 40, cadenceDays: 1, focusZh: '', questionZh: '', section: '',
        spreads: [{ page: 1, text: Array.from({ length: 4 }, () => sentence).join('\n\n'), wordCount: 40 }] }, originalUrl: '', sequence: { index: 1, total: 1 } } })
    if (path === '/api/library/imported/magazines/article') {
      const article = articles(MAG).find((entry) => entry.id === url.searchParams.get('id'))
      if (article) return route.fulfill({ json: { issue: { id: MAG, title: 'Revue importée', number: '', documentId: MAG, textSource: 'text' }, sequence: { index: 1, total: 3 },
        article: { ...article, issueId: MAG, section: 'Cinéma', wordCount: 80, spreads: article.pages.map((p) => ({ page: p, text: `${sentence} ${sentence}`, wordCount: 20 })) } } })
    }
    if (path === `/api/library/books/${MAG}/articles`) return route.fulfill({ json: { book: upload(MAG, 'magazine', 'Revue importée'),
      articles: articles(MAG).map((article) => ({ ...article, issueId: MAG, issueTitle: 'Revue importée', section: 'Cinéma', wordCount: 80, textSource: 'text' })) } })
    if (path === '/api/library/books') return route.fulfill({ json: { books: items.flatMap((entry) => 'upload' in entry && entry.upload ? [entry.upload] : []) } })
    if (path === '/api/library/books/trash') return route.fulfill({ json: { books: [] } })
    if (path === '/api/library/books/state') return route.fulfill({ json: { signature: 'e2e' } })
    if (path === '/api/library/imported/literature') return route.fulfill({ json: { books: [] } })
    return route.fulfill({ status: 404, json: { error: `测试未配置：${path}` } })
  })
}
const readingLinks = 'a[href*="#/library/cahiers"], a[href*="#/library/magazines"], a[href*="#/library/literature"], a[href*="#/library/textbooks"]'
async function noScroll(page: Page) {
  expect(await page.locator('.main3').evaluate((el) => ({ y: el.scrollHeight <= el.clientHeight, x: el.scrollWidth <= el.clientWidth }))).toEqual({ y: true, x: true })
}
async function axe(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
}

test.describe('书库改版', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mock(page)
  })

  test('三段都能切换，列表里没有去阅读的链接，页面不滚动，axe 无严重问题', async ({ page }) => {
    await page.goto('/#/library/books')
    const list = page.getByRole('list', { name: '杂志' })
    await expect(list.getByRole('listitem')).toHaveCount(8)
    await expect(page.getByRole('listitem', { name: 'Revue inventée · N° 89' }).filter({ hasText: '和内置第 89 期重复' })).toHaveCount(1)
    await expect(page.getByRole('listitem', { name: 'Revue inventée · N° 88' })).toContainText('署名不详')
    await expect(page.locator('.main3').locator(readingLinks)).toHaveCount(0)
    await noScroll(page)
    await axe(page)
    await page.getByRole('radio', { name: '文学' }).click()
    await expect(page.getByRole('list', { name: '文学' }).getByRole('listitem')).toHaveCount(2)
    await expect(page.getByRole('listitem', { name: 'Un conte inventé' })).toContainText('读了 30%')
    await expect(page.locator('.main3').locator(readingLinks)).toHaveCount(0)
    await page.getByRole('radio', { name: '课本' }).click()
    await expect(page.getByRole('list', { name: '课本' }).getByRole('listitem')).toHaveCount(2)
    await expect(page.locator('.main3').locator(readingLinks)).toHaveCount(0)
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await page.getByRole('button', { name: '《Méthode inventée》的操作' }).click()
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['重新整理…', '编辑标题和作者…', '删除…'])
    await page.keyboard.press('Escape')
    await axe(page)
    // The segment is remembered.
    await page.reload()
    await expect(page.getByRole('list', { name: '课本' })).toBeVisible()
  })

  test('详情页：目录是纯文本，没有去阅读的链接', async ({ page }) => {
    await page.goto('/#/library/books')
    // 书库 is one page: choosing a row shows its contents in the pane beside the list (redesign 1206).
    await page.getByRole('listitem', { name: 'Revue importée' }).getByRole('link').click()
    await expect(page).toHaveURL(new RegExp(`#/library/books/${MAG}$`, 'u'))
    await expect(page.getByRole('listitem', { name: 'Revue importée' }).getByRole('link')).toHaveAttribute('aria-current', 'true')
    const pane = page.getByRole('region', { name: '目录', exact: true })
    await expect(pane.getByRole('heading', { level: 2 })).toHaveText('Revue importée')
    const toc = pane.getByLabel('目录', { exact: true })
    await expect(toc.getByRole('region', { name: 'Cinéma' }).getByRole('listitem')).toHaveCount(2)
    await expect(toc.getByRole('listitem').first()).toContainText('Nom Inventé · p. 2–3 · 3 分钟 · B1')
    await expect(toc.locator('a, button, li[tabindex]')).toHaveCount(0)
    await expect(page.locator('.main3').locator(readingLinks)).toHaveCount(0)
    const before = page.url()
    await toc.getByRole('listitem').first().click()
    expect(page.url()).toBe(before)
    await noScroll(page)
    await axe(page)
    // An address names the chosen row; the list follows its segment.
    await page.goto(`/#/library/books/${NOVEL}`)
    await expect(page.getByRole('list', { name: '文学' })).toBeVisible()
    await expect(pane.getByRole('heading', { level: 2 })).toHaveText('Le pont inventé')
    await expect(pane.getByText('这本书没有分章 · 共 20 段。')).toBeVisible()
    await expect(page.locator('.main3').locator(readingLinks)).toHaveCount(0)
  })

  test('电影手册的期数下拉能选导入期并打开文章', async ({ page }) => {
    // 电影手册 is a shelf of issues; an article opens in the reader, whose toolbar holds 本期目录.
    await page.goto('/#/library/cahiers/cahiers-inv0-a1')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('La fenêtre inventée')
    await page.getByRole('button', { name: '本期目录' }).click()
    const nav = page.getByRole('navigation', { name: '本期目录' })
    const picker = nav.getByRole('combobox', { name: '选择期数' })
    await expect(picker.locator('option')).toHaveText(['Revue inventée · Mars · N° 90', 'Revue importée · 导入'])
    await picker.selectOption(MAG)
    await nav.getByRole('link', { name: /Une salle inventée/u }).click()
    await expect(page).toHaveURL(new RegExp(`#/library/magazines/${MAG}-a2$`, 'u'))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Une salle inventée')
    // An imported issue is read as an issue of 电影手册: 书架 is current and the way back leads to that shelf.
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '书架' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('banner', { name: '学习工具栏' }).getByRole('link', { name: '返回电影手册' })).toHaveAttribute('href', '#/library/cahiers')
    // ?issue= opens that issue's first article with its contents shown (AI 页 › 做成杂志 › 打开).
    await page.goto(`/#/library/cahiers?issue=${MAG}`)
    await expect(page).toHaveURL(new RegExp(`#/library/magazines/${MAG}-a1\\?issue=${MAG}$`, 'u'))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Un plan inventé')
    await expect(page.getByRole('navigation', { name: '本期目录' }).getByRole('link', { name: /Un plan inventé/u })).toHaveAttribute('aria-current', 'page')
  })
})
