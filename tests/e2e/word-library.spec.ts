import { waitForSidebarSettled } from './support/shell'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mergeWord, parseFrhelperCsv, validateWordInput, validateWordRecord, type WordInput, type WordRecord } from '../../src/learn/words.mjs'
import { conjugate, withSubject, type Person, type Tense } from '../../src/learn/conjugation.mjs'

const tenses: unknown = JSON.parse(readFileSync(new URL('../fixtures/step6a-tenses.json', import.meta.url), 'utf8'))
interface ApprovedTense {
  key: string; labelZh: string; level: string; formationZh: string
  uses: { exampleFr: string }[]; pitfalls: { wrongFr: string }[]
}
const approvedTenses = JSON.parse(readFileSync(new URL('../../content/reference/tenses.json', import.meta.url), 'utf8')) as ApprovedTense[]
const at = '2026-10-23T12:00:00.000Z'
const csv = '#,单词,星标,音标,释义\n1,portais,★,[pɔʁtɛ],动词变位提示：portais可能是动词porter的变位形式 v.t. 搬运\n2,lampe,★,[lɑ̃p],n. f. 灯\n3,au bord,,,loc. 在边上\n4,,,,\n'
const article = {
  issue: { id: 'cahiers-000000000000', title: 'Revue de test', number: '1', documentId: 'cahiers-000000000000' },
  article: { id: 'article-00000000000000', issueId: 'cahiers-000000000000', title: 'La lampe du soir', author: 'Exemple', level: 'B1', pages: [1], readMinutes: 1, cadenceDays: 1, wordCount: 20, focusZh: '', questionZh: '',
    spreads: [{ page: 1, text: 'Je portais une lampe. Mon ami regardait les photos dans la salle.', wordCount: 13 }] },
  originalUrl: '', sequence: { index: 1, total: 1 },
}

/** Only the optional bundled reference read reaches the server; learning records and AI stay mocked. */
async function mockLibrary(page: Page, initial: WordRecord[] = [], { bundledTenses = false } = {}) {
  const state = { words: initial, opened: [] as string[], translations: [] as { selection: string; context: string }[], fluency: [] as { verb: string; tense: string; correct: boolean }[], sentence: false, available: true, failSave: false, pendingContent: false }
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()
    const ok = (json: unknown, status = 200) => route.fulfill({ status, json })
    if (path === '/api/learn/records') return ok({ directory: '/tmp/step6a-mock', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] })
    if (path === '/api/library/cahiers/article' || path === '/api/library/cahiers/daily') return ok(article)
    if (path === '/api/external/frhelper/status') return ok({ available: state.available })
    if (path === '/api/external/frhelper') { state.opened.push((req.postDataJSON() as { word: string }).word); return ok({ opened: true }) }
    if (path === '/api/reference/tenses') return bundledTenses ? route.continue() : ok(state.pendingContent ? [] : tenses)
    if (path === '/api/translate/selection') {
      const input = req.postDataJSON() as { selection: string; context: string }
      state.translations.push(input)
      const result = { kind: state.sentence ? 'sentence' : 'lexical', selection: input.selection, lemma: state.sentence ? '' : 'porter', partOfSpeech: '动词', gender: '', meaningZh: '拿着；携带', translationZh: state.sentence ? '我拿着一盏灯。' : '', noteZh: '', cached: false }
      return ok(result)
    }
    if (path === '/api/learn/words/import-frhelper') {
      const { entries, skipped } = parseFrhelperCsv((req.postDataJSON() as { csv: string }).csv, at)
      let added = 0, merged = 0
      for (const fallback of entries) {
        // Explicit mock AI result; the conservative parser intentionally has no meaning.
        const input = { ...fallback, lemma: fallback.lemma === 'portais' ? 'porter' : fallback.lemma, meaningZh: fallback.lemma === 'portais' ? '搬运' : fallback.lemma === 'lampe' ? '灯' : '在边上' }
        const index = state.words.findIndex((word) => word.lemma === input.lemma)
        if (index < 0) { state.words.push(validateWordRecord({ ...input, id: `word-${state.words.length}`, createdAt: at, updatedAt: at })); added++ }
        else { state.words[index] = mergeWord(state.words[index], input, at); merged++ }
      }
      return ok({ added, merged, skipped })
    }
    if (path === '/api/learn/words') {
      if (method === 'GET') return ok(state.words)
      if (state.failSave) return ok({ error: '磁盘暂时不可写。' }, 500)
      const input = validateWordInput(req.postDataJSON() as WordInput)
      const index = state.words.findIndex((word) => word.lemma === input.lemma)
      const word = index < 0 ? validateWordRecord({ ...input, id: `word-${state.words.length}`, createdAt: at, updatedAt: at }) : mergeWord(state.words[index], input, at)
      if (index < 0) state.words.push(word); else state.words[index] = word
      return ok(word, 201)
    }
    // Every 翻译 of a word is recorded as a lookup (查两次进复习); this test does not follow the queue.
    if (path === '/api/learn/words/lookups') return ok({ lookups: 1 }, 201)
    if (path.startsWith('/api/learn/words/')) {
      const id = decodeURIComponent(path.split('/').at(-1)!)
      const index = state.words.findIndex((word) => word.id === id)
      if (method === 'DELETE') { state.words.splice(index, 1); return ok({ deleted: true }) }
      state.words[index] = validateWordRecord({ ...state.words[index], ...req.postDataJSON() as Partial<WordInput> })
      return ok(state.words[index])
    }
    if (path === '/api/learn/fluency') {
      const record = req.postDataJSON() as typeof state.fluency[number]
      state.fluency.push(record)
      return ok({ ...record, at }, 201)
    }
    return ok({ error: '此测试未配置这个接口。' }, 503)
  })
  return state
}

async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 100; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Tab 没有到达目标控件')
}
/** The segmented controls (radiogroup) are one Tab stop; arrow keys move and choose at once. */
async function selectRadioWithKeyboard(page: Page, group: Locator, name: string) {
  const checked = group.getByRole('radio', { checked: true })
  await expect(checked).toHaveAttribute('tabindex', '0')
  await tabTo(page, checked)
  await page.keyboard.press('Home')
  const labels = await group.getByRole('radio').allTextContents()
  const index = labels.indexOf(name)
  expect(index, `必须存在分段 ${name}`).toBeGreaterThanOrEqual(0)
  for (let step = 0; step < index; step++) await page.keyboard.press('ArrowRight')
  const target = group.getByRole('radio', { name, exact: true })
  await expect(target).toBeFocused()
  await expect(target).toHaveAttribute('aria-checked', 'true')
}
/** An index row of 时态 reads as its label followed by its level. */
const tenseLink = (scope: Page | Locator, key: string) => scope.locator(`a.rd-row[href="#/tenses/${encodeURIComponent(key)}"]`)
const wordRows = (page: Page) => page.getByRole('list', { name: '词条列表' }).getByRole('listitem')
async function selectWord(page: Page, text = 'portais') {
  // Words already kept are wrapped in their own span (span.v8-kept), so the text can run over several nodes.
  await page.locator('[data-paragraph="0"] > p').evaluate((paragraph, selected) => {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
    const whole = nodes.map((node) => node.data).join('')
    const start = whole.indexOf(selected)
    if (start < 0) throw new Error('没有找到测试划词')
    const at = (offset: number, end: boolean): [Text, number] => {
      let seen = 0
      for (const node of nodes) {
        if (offset < seen + node.data.length || (end && offset === seen + node.data.length)) return [node, offset - seen]
        seen += node.data.length
      }
      return [nodes.at(-1)!, nodes.at(-1)!.data.length]
    }
    const range = document.createRange()
    range.setStart(...at(start, false)); range.setEnd(...at(start + selected.length, true))
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
    paragraph.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  }, text)
  await page.getByRole('toolbar', { name: '划词工具' }).getByRole('button', { name: '翻译' }).click()
  await expect(page.getByRole('dialog', { name: '划词翻译' })).toBeVisible()
}
async function screenshot(page: Page, name: string) {
  await waitForSidebarSettled(page)
  mkdirSync('artifacts/step6a', { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => {
    const main = document.querySelector('.main3')!
    return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
  })).toBe(true)
  const { width, height } = page.viewportSize()!
  await page.screenshot({ path: `artifacts/step6a/${name}-${width}x${height}.png`, caret: 'hide' })
}
async function audit(page: Page) {
  // The sidebar's tool group fades in (150ms, also under reduced motion); audit the settled page.
  await waitForSidebarSettled(page)
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const result = await new AxeBuilder({ page }).analyze()
  // Soft: a violation fails the test but does not hide the rest of the flow.
  expect.soft(result.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
}

for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
  test(`step6a library workflow and screenshots ${viewport.width}x${viewport.height}`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize(viewport)
    const state = await mockLibrary(page)
    await page.goto('/#/library/cahiers/article-00000000000000')
    await expect(page.getByRole('heading', { name: article.article.title })).toBeVisible()
    await selectWord(page)
    const card = page.getByRole('dialog', { name: '划词翻译' })
    await expect(card).toContainText('原形 porter')
    await expect(card.locator('[role="tooltip"]')).toBeHidden()
    expect(state.translations[0]).toEqual({ selection: 'portais', context: article.article.spreads[0].text })
    await screenshot(page, 'selection-before')
    await tabTo(page, card.getByRole('button', { name: '这是哪个形式？' }))
    await expect(card.getByRole('tooltip')).toContainText('未完成过去时 · je / tu')
    await page.keyboard.press('Escape')
    await expect(card.locator('[role="tooltip"]')).toBeHidden()
    await expect(card).toBeVisible()
    await tabTo(page, card.getByRole('button', { name: '入库', exact: true }))
    await page.keyboard.press('Enter')
    await expect(card.getByRole('button', { name: '已入库' })).toBeDisabled()
    expect(state.words).toHaveLength(1)
    expect(state.words[0]).toMatchObject({ lemma: 'porter', forms: [{ form: 'portais', context: 'Je portais une lampe.', source: 'La lampe du soir' }] })
    await screenshot(page, 'selection-after')
    await audit(page)
    await card.getByRole('button', { name: '在法语助手里查' }).click()
    expect(state.opened).toEqual(['porter'])
    await page.keyboard.press('Escape')
    // 我的 counts the kept words in its toolbar; the word library is its 词汇 tab.
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }).click()
    await expect(page.getByRole('banner', { name: '学习工具栏' })).toContainText('· 1 词')
    const wordsTab = page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '词汇', exact: true })
    await tabTo(page, wordsTab)
    await page.keyboard.press('Enter')
    await expect(page.locator('.word5-row')).toContainText('porter')
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true })).toHaveClass(/active/)
    await expect(wordsTab).toHaveAttribute('aria-current', 'page')
    await screenshot(page, 'words-list')
    await audit(page)
    await tabTo(page, page.locator('.word5-row'))
    await page.keyboard.press('Enter')
    await expect(page.getByText('Je portais une lampe.')).toBeVisible()
    const analysis = page.getByRole('button', { name: '这是哪个形式？' })
    await expect(page.locator('[role="tooltip"]')).toBeHidden()
    const analysisBefore = (await analysis.boundingBox())!
    await analysis.hover()
    await expect(page.getByRole('tooltip')).toContainText('未完成过去时 · je / tu')
    const analysisAfter = (await analysis.boundingBox())!
    expect(analysisAfter.x).toBeCloseTo(analysisBefore.x, 1)
    expect(analysisAfter.y).toBeCloseTo(analysisBefore.y, 1)
    await screenshot(page, 'words-expanded')
    await audit(page)
    await page.getByText('编辑词条', { exact: true }).click()
    await page.getByRole('textbox', { name: '中文意思' }).fill('我自己的意思')
    await page.getByRole('button', { name: '保存意思' }).click()
    await expect(page.getByText('已保存', { exact: true })).toBeVisible()
    await page.locator('.word5-row').click()
    await page.getByRole('button', { name: '导入词汇', exact: true }).click()
    await page.getByLabel('生词本 CSV').setInputFiles({ name: 'invented.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await tabTo(page, page.getByRole('button', { name: '导入', exact: true }))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status', { name: '导入进度' })).toHaveText('新增 2 个、合并 1 个、跳过 1 个')
    expect(state.words.find((word) => word.lemma === 'porter')?.meaningZh).toBe('我自己的意思')
    await screenshot(page, 'import-result')
    await page.reload()
    await expect(wordRows(page)).toHaveCount(3)
    await page.goto('/#/verbs')
    const verbIndex = page.getByRole('navigation', { name: '动词索引' })
    await expect(page.getByRole('searchbox', { name: '搜索动词' })).toHaveAttribute('placeholder', '搜索法语动词')
    await page.getByRole('searchbox', { name: '搜索动词' }).fill('porter')
    await expect(verbIndex.getByRole('listitem')).toHaveCount(1)
    await expect(verbIndex.getByRole('listitem')).toContainText('词汇库')
    await audit(page)
    const porterLink = verbIndex.getByRole('link', { name: /^porter/ })
    await tabTo(page, porterLink)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'porter', level: 2 })).toBeFocused()
    const table = page.getByRole('table')
    await expect(table).toContainText('portons')
    // The five tense groups are a single Tab stop. Arrow keys choose the other groups.
    const groups = page.getByRole('radiogroup', { name: '时态分组', exact: true })
    await selectRadioWithKeyboard(page, groups, '条件')
    await expect(table).toContainText('porterions')
    await selectRadioWithKeyboard(page, groups, '虚拟与命令')
    await expect(table).toContainText('portions')
    const labels = new Set<string>()
    await page.keyboard.press('Home')
    const groupRadios = groups.getByRole('radio')
    await expect(groupRadios).toHaveCount(5)
    for (const radio of await groupRadios.all()) {
      await expect(radio).toBeFocused(); await expect(radio).toHaveAttribute('aria-checked', 'true')
      labels.add((await table.getAttribute('aria-label'))!)
      await page.keyboard.press('ArrowRight')
    }
    expect(labels.size).toBe(5)
    await expect(groupRadios.first()).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(groupRadios.first()).not.toBeFocused()
    // Every form reads itself aloud from the keyboard.
    await expect(table.getByRole('button', { name: '朗读 porte', exact: true }).first()).toBeVisible()
    await tabTo(page, page.getByRole('button', { name: /^读这一列 · 朗读/ }).first())
    await expect(page.getByText('按规则推出')).toBeVisible()
    await screenshot(page, 'verb')
    await audit(page)
    await tabTo(page, page.getByRole('link', { name: '练这个动词' }))
    await page.keyboard.press('Enter')
    await expect(page.locator('.fluency3-question')).toContainText('porter')
    await page.getByRole('button', { name: '结束', exact: true }).click()
    await page.goto('/#/tenses')
    await expect(tenseLink(page, 'imparfait')).toHaveText('未完成过去时A2')
    await audit(page)
    await tenseLink(page, 'imparfait').click()
    await expect(page.getByRole('heading', { name: '未完成过去时', level: 2 })).toBeFocused()
    // The three example verbs share one table.
    await expect(page.getByRole('table')).toHaveCount(1)
    await expect(page.getByRole('table', { name: '未完成过去时 · 变位示例' }).getByRole('columnheader')).toHaveText([/^parler/, /^être/, /^aller/])
    await expect(page.locator('del')).toHaveText('Nous était au café.')
    await screenshot(page, 'tense')
    await audit(page)
    await page.getByRole('link', { name: '练这个时态' }).click()
    await expect(page.locator('.fluency3-question')).toContainText('未完成过去时')
    const [subject, verb] = (await page.locator('.fluency3-question').innerText()).split(' · ')
    const person = (subject === 'elle' ? 'il' : subject === 'elles' ? 'ils' : subject) as Person
    const gender = subject.startsWith('elle') ? 'f' : 'm'
    const tense: Tense = 'imparfait'
    await page.getByRole('textbox', { name: '写出主语＋变位' }).fill(withSubject(person, conjugate(verb, tense, person, { gender })[0], { gender }))
    await page.keyboard.press('Enter')
    await expect.poll(() => state.fluency.length).toBe(1)
    expect(state.fluency[0]).toMatchObject({ tense: 'imparfait', correct: true })
    await page.getByRole('button', { name: '结束', exact: true }).click()
    await page.goto('/#/tenses/imparfait')
    await page.getByRole('link', { name: '未完成过去时的构成' }).click()
    await expect(page.locator('#point-imparfait-formation')).toBeInViewport()
    await expect(page.locator('#point-imparfait-formation')).toBeFocused()
  })
}

test('step6a approved tense content loads from the real endpoint and opens explanations', async ({ page }) => {
  await mockLibrary(page, [], { bundledTenses: true })
  const responsePromise = page.waitForResponse('**/api/reference/tenses')
  await page.goto('/#/tenses')
  const response = await responsePromise
  expect(response.ok()).toBe(true)
  const returned: unknown = await response.json()
  expect(returned).toEqual(approvedTenses)
  expect(approvedTenses).toHaveLength(18)
  const main = page.getByRole('main')
  // One index you scroll: all eighteen entries, no pager.
  const index = main.getByRole('navigation', { name: '时态索引', exact: true })
  await expect(index.getByRole('link')).toHaveCount(18)
  await expect(main.getByRole('navigation', { name: /分页/ })).toHaveCount(0)
  for (const entry of approvedTenses) {
    const link = tenseLink(index, entry.key)
    await expect(link).toHaveText(entry.labelZh + entry.level)
    await expect(link).toHaveAccessibleName(new RegExp(`^${entry.labelZh.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*${entry.level}$`))
    await tabTo(page, link)
    await expect(link).toBeInViewport()
  }
  await expect(main.getByText('暂时没有内容')).toHaveCount(0)
  await tenseLink(index, 'present').click()
  const present = approvedTenses.find((entry) => entry.key === 'present')!
  await expect(main.getByRole('heading', { name: present.labelZh, level: 2, exact: true })).toBeFocused()
  await expect(main.getByText(present.formationZh, { exact: true })).toBeVisible()
  await expect(main.getByText(present.uses[0].exampleFr, { exact: true })).toHaveAttribute('lang', 'fr')
  await expect(main.locator('del')).toHaveText(present.pitfalls.map((item) => item.wrongFr))
  // parler, être and aller share one example table, each column with its own read-aloud button.
  const examples = main.getByRole('table', { name: `${present.labelZh} · 变位示例`, exact: true })
  await expect(examples.getByRole('columnheader')).toHaveText([/^parler/, /^être/, /^aller/])
  await expect(examples.getByRole('columnheader').first().getByRole('button', { name: /^读这一列 · 朗读/ })).toBeVisible()
  await expect(examples).toContainText('parlons')
  await expect(main.getByRole('table')).toHaveCount(1)
  await expect(main.getByRole('link', { name: '练这个时态' })).toHaveAttribute('href', '#/fluency?mode=conjugation&tense=pr%C3%A9sent')
  await audit(page)

  await page.goto('/#/tenses/passif')
  const passive = approvedTenses.find((entry) => entry.key === 'passif')!
  await expect(main.getByRole('heading', { name: passive.labelZh, level: 2 })).toBeVisible()
  await expect(main.getByText(passive.formationZh, { exact: true })).toBeVisible()
  await expect(main.getByRole('table')).toHaveCount(0)
  await expect(main.getByRole('link', { name: '练这个时态' })).toHaveCount(0)
  await expect(main.locator('a[href="#/practice?point=passif"]')).toBeVisible()
})

test('step6a existing entry merges, failed writes retry, sentences stay out, absent reference is harmless', async ({ page }) => {
  const existing = validateWordRecord({ ...validateWordInput({ lemma: 'porter', meaningZh: '旧释义' }), id: 'existing', createdAt: at, updatedAt: at })
  const state = await mockLibrary(page, [existing])
  state.available = false
  await page.goto('/#/library/cahiers/article-00000000000000')
  await expect(page.getByRole('heading', { name: article.article.title })).toBeVisible()
  await selectWord(page)
  const card = page.getByRole('dialog', { name: '划词翻译' })
  await expect(card.getByRole('button', { name: '在法语助手里查' })).toHaveCount(0)
  state.failSave = true
  await expect(card.getByText('已在词库', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: '记下这一处' }).click()
  await expect(card.getByRole('alert')).toContainText('磁盘暂时不可写')
  state.failSave = false
  await card.getByRole('button', { name: '记下这一处' }).click()
  await expect(card.getByRole('button', { name: '已记下' })).toBeVisible()
  expect(state.words).toHaveLength(1)
  expect(state.words[0].meaningZh).toBe('旧释义')
  expect(state.words[0].forms).toHaveLength(1)
  await card.getByRole('button', { name: '关闭', exact: true }).click()
  state.sentence = true
  await selectWord(page, 'Je portais une lampe.')
  await expect(card.getByText('我拿着一盏灯。')).toBeVisible()
  await expect(card.getByRole('button', { name: /入库|记下这一处/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/#/words?word=existing')
  await page.getByText('编辑词条', { exact: true }).click()
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: '删除词条' }).click()
  expect(state.words).toHaveLength(1)
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除词条' }).click()
  await expect(page.getByText('portais', { exact: false })).toHaveCount(0)
  await expect(wordRows(page)).toHaveCount(0)
  expect(state.words).toHaveLength(0)
  state.pendingContent = true
  await page.goto('/#/tenses')
  await expect(page.getByRole('article', { name: '时态详情' })).toHaveText('暂时没有内容')
  await audit(page)
})
