import { waitForSidebarSettled } from './support/shell'
import { openPlayerControls } from './support/player'
import type { LearnRecords } from '../../src/v3/learn/types'
import { mockMainline } from './support/mainline'
import { selectTabWithKeyboard } from './support/tabs'
import { mkdirSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'

interface BlindListening {
  source: { id: string; name: string; minutes: number }
  episode: { id: string; title: string; pageUrl: string; audioUrl: string; publishedAt: string; duration: string }
}
interface ListeningGist {
  kind: 'gist'; question: string; options: [string, string, string]; answer: number; evidence: string; explanationZh: string
}
interface ListeningGap {
  kind: 'gap'; sentence: string; answer: string; evidence: string; explanationZh: string
}
interface ListeningInput {
  kind: 'blind'; sourceId: string; episodeId: string; title: string; correct: number; total: number; gaps: number; gapsCorrect: number; seconds: number; replayed: boolean; sessionId: string
}

// Synthetic RFI media and the selected Codex/DeepSeek output; neither AI provider is called here.
// Server tests separately mock both providers and verify the blind-guess request boundary.
const transcript = 'Les habitants préparent une fête. Elle commence samedi. Elle est gratuite. On y trouve des films. Tout le monde est invité.'
const evidence = ['Les habitants préparent une fête.', 'Elle commence samedi.', 'Elle est gratuite.', 'On y trouve des films.', 'Tout le monde est invité.']
const gist: ListeningGist = { kind: 'gist', question: 'Que préparent les habitants ?',
  options: ['Un voyage dans le quartier.', 'Une fête dans le quartier.', 'Un repas dans le quartier.'], answer: 1, evidence: evidence[0], explanationZh: '居民准备的是庆典。' }
const gaps: ListeningGap[] = ['samedi', 'gratuite', 'films', 'invité'].map((answer, index) => ({ kind: 'gap',
  sentence: evidence[index + 1].replace(answer, '___'), answer, evidence: evidence[index + 1], explanationZh: `第 ${index + 2} 题的词义。` }))
const questions = [gist, ...gaps]
const short: BlindListening = {
  source: { id: 'rfi-mots-actualite', name: 'Les mots de l’actualité', minutes: 3 },
  episode: { id: 'test-short-1', title: 'Une fête dans le quartier', pageUrl: 'https://francaisfacile.rfi.fr/fr/test-short', audioUrl: 'https://audio.example.test/short.wav', publishedAt: '2026-10-22', duration: '03:00' },
}
const exam: BlindListening = { source: { id: 'rfi-journal-facile', name: 'Journal en français facile', minutes: 10 }, episode: { ...short.episode, id: 'test-exam-1', audioUrl: 'https://audio.example.test/exam.wav' } }
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })
/** 今天 (UI v7): the four lines are tabs over one panel. */
const session = (page: Page) => page.getByRole('region', { name: '核心一局四条线' })
const lineTab = (page: Page, name: string) => session(page).getByRole('tab', { name: new RegExp(`^${name}`) })
async function openInput(page: Page) {
  await lineTab(page, '输入').click()
  await expect(lineTab(page, '输入')).toHaveAttribute('aria-selected', 'true')
  return session(page).getByRole('tabpanel', { name: /^输入/ })
}
/** The keyboard focus is drawn: an outline, or the v7 focus shadow (listening7.css). */
async function expectFocusRing(target: Locator) {
  expect(await target.evaluate((element) => {
    const style = getComputedStyle(element)
    return element.matches(':focus-visible') && (style.outlineStyle === 'solid' || style.boxShadow !== 'none')
  })).toBe(true)
}

function silentWav() {
  const samples = 1600
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  return buffer
}
async function mockServices(page: Page) {
  const state = { directory: '/tmp/parcours-step4b-test', settings: { dailyMinutes: 35, reasoningEffort: 'medium' }, attempts: [], flags: [],
    fluency: [] as object[], reading: [], listening: [] as (ListeningInput & { at: string })[] }
  const calls = { selections: [] as string[], questions: [] as object[], transcripts: 0, translations: 0 }
  await page.route('**/api/**', (route) => route.fulfill({ status: 501, json: { error: '测试未配置此接口。' } }))
  const selected = await mockMainline(page, state, { input: { kind: 'listening', sourceId: short.source.id, title: short.source.name } })
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/listening/next**', async (route) => {
    const source = new URL(route.request().url()).searchParams.get('source') ?? 'daily'
    calls.selections.push(source)
    if (new URL(route.request().url()).searchParams.has('activity')) {
      const material = source === 'rfi-journal-facile' ? exam : short
      const records = state as unknown as LearnRecords
      records.mainline!.push({ type: 'material-selected', sessionId: selected.sessionId, activityId: selected.tasks[0].activityId, at: selected.at, sourceRef: { kind: 'rfi', id: material.source.id, label: material.source.name }, itemId: material.episode.id, material })
    }
    await route.fulfill({ json: source === 'rfi-journal-facile' ? exam : short })
  })
  await page.route('**/api/listening/options**', (route) => route.fulfill({ json: { estimatedSeconds: 120 } }))
  await page.route('**/api/listening/questions', async (route) => {
    calls.questions.push(route.request().postDataJSON() as object)
    await route.fulfill({ json: { questions, filtered: true } })
  })
  await page.route('**/api/listening/transcript', async (route) => { calls.transcripts++; await route.fulfill({ json: { transcript } }) })
  await page.route('**/api/learn/listening', async (route) => {
    const record = { ...route.request().postDataJSON() as ListeningInput, at: new Date().toISOString() }
    state.listening.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  await page.route('https://audio.example.test/**', (route) => route.fulfill({ contentType: 'audio/wav', body: silentWav() }))
  await page.route('**/api/translate/selection', async (route) => {
    calls.translations++
    await route.fulfill({ json: { kind: 'lexical', selection: 'habitants', lemma: 'habitant', partOfSpeech: '名词', gender: 'm', meaningZh: '居民', translationZh: '', noteZh: '' } })
  })
  return { state, calls }
}
async function tabTo(page: Page, target: Locator) {
  for (let index = 0; index < 120; index++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘焦点没有到达指定操作')
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }

async function shotsAndAxe(page: Page, name: string, anchor?: Locator) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('artifacts/step4b', { recursive: true })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    await waitForSidebarSettled(page)
    if (anchor) await anchor.scrollIntoViewIfNeeded()
    else await page.getByRole('main').evaluate((element) => element.scrollTo({ top: 0 }))
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    expect(await page.evaluate(() => {
      const main = document.querySelector('.main3')!
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
    })).toBe(true)
    await page.screenshot({ path: `artifacts/step4b/${name}-${viewport.width}x${viewport.height}.png`, fullPage: false })
    const results = await new AxeBuilder({ page }).analyze()
    // Soft: a violation fails the test but does not hide the rest of the flow.
    expect.soft(results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? '')), `${name} ${viewport.width}`).toEqual([])
  }
}

async function firstListen(page: Page) {
  // The topbar play button; the audio-control popover, when open, repeats it.
  const play = page.locator('#global-play')
  await expect(play).toHaveAccessibleName('播放第一遍')
  await activate(page, play)
  // A real, tiny WAV ends through the browser media element, not a synthetic ended event.
  const finish = page.getByRole('button', { name: '听完了，开始复述' })
  await expect(finish).toBeFocused()
  await page.keyboard.press('Enter')
  await activate(page, page.getByRole('button', { name: '跳过复述' }))
  await expect(page.getByRole('button', { name: gist.options[0], exact: true })).toBeFocused()
}
async function answerGist(page: Page) {
  await expect(page.getByRole('button', { name: gist.options[0], exact: true })).toBeFocused()
  await page.keyboard.press(String(gist.answer + 1))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '第 2 题填空' })).toBeFocused()
}
async function answerGaps(page: Page, wrongLast = false) {
  for (const [index, gap] of gaps.entries()) {
    await expect(page.getByRole('textbox', { name: `第 ${index + 2} 题填空` })).toBeFocused()
    await expectFocusRing(page.getByRole('textbox', { name: `第 ${index + 2} 题填空` }))
    await page.keyboard.insertText(wrongLast && index === 3 ? 'invite' : gap.answer)
    await page.keyboard.press('Enter')
    await expect(page.locator('.feedback3')).toHaveCount(0)
    await expect(page.getByRole('article', { name: '官方文稿正文' })).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: '第二遍' })).toBeFocused()
}
async function answerAll(page: Page) { await answerGist(page); await answerGaps(page) }

test('step4b: today → blind listening → keyboard answers → replay → exact transcript → persisted result, with screenshots and axe', async ({ page }) => {
  test.setTimeout(120_000)
  const { state, calls } = await mockServices(page)
  // Daily fluency is complete after its reading phase; standalone practice does not complete this strand.
  state.fluency.push({ kind: 'shadow', textId: 'f-01', sentences: 7, seconds: 90, sessionId: 'f-today-done', at: new Date().toISOString() })
  await page.goto('/#/')
  await expect(lineTab(page, '流利度')).not.toHaveAccessibleName(/已完成/)
  const inputPanel = await openInput(page)
  // 今天 (qa #22): the line's kind and its title are separate, not joined by « · ».
  await expect(inputPanel).toContainText('RFI 1 段')
  await expect(inputPanel).toContainText('Les mots de l’actualité')
  await expect(inputPanel.getByRole('button', { name: '开始' })).toHaveClass(/primary/)
  await expect(session(page).locator('.btn3.primary')).toHaveCount(1)
  expect(calls.questions).toHaveLength(0)
  await shotsAndAxe(page, 'today-listening-ready')
  await activate(page, inputPanel.getByRole('button', { name: '开始' }))
  await activate(page, page.getByRole('button', { name: '出一组新题' }))
  await expect(page.getByRole('heading', { name: '第一遍' })).toBeFocused()
  await expect(nav(page).getByRole('link', { name: '今天', exact: true })).toHaveClass(/active/)
  await expect(page.getByText(short.episode.title, { exact: true })).toHaveCount(0)
  await expect(page.getByText(transcript)).toHaveCount(0)
  await expect.poll(() => calls.questions.length).toBe(1)
  expect(calls.transcripts).toBe(0)
  await expect(page.locator('audio')).not.toHaveAttribute('controls')
  await expect(page.getByRole('region', { name: '音频播放' }).getByRole('button', { name: '播放第一遍' })).toHaveCount(1)
  await shotsAndAxe(page, 'first-listen')
  await firstListen(page)
  expect(calls.questions).toEqual([{ sourceId: short.source.id, episodeId: short.episode.id, pageUrl: short.episode.pageUrl, title: short.episode.title, reasoningEffort: 'medium', refresh: true }])
  await shotsAndAxe(page, 'questions')
  await answerGist(page)
  await shotsAndAxe(page, 'dictation-gap')
  await answerGaps(page, true)
  expect(calls.transcripts).toBe(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await page.locator('audio').evaluate((element: HTMLAudioElement) => element.currentTime)).toBe(0)
  await activate(page, page.getByRole('button', { name: '再听一遍' }))
  await expect(page.getByRole('button', { name: '查看结果与原文' })).toBeFocused()
  await expect(page.getByRole('button', { name: '再播放一次' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.getByText('5 题，答对 4 题。')).toBeVisible()
  await expect(page.locator('.listening3-results li')).toHaveCount(5)
  const article = page.getByRole('article', { name: '官方文稿正文' })
  await expect(article).toBeAttached()
  expect(await article.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.listening3-evidence-number').forEach((number) => number.remove())
    return copy.textContent
  })).toBe(transcript)
  await expect(article).toHaveAttribute('lang', 'fr')
  await expect(article.locator('mark')).toHaveText(evidence)
  await expect(article.locator('.listening3-evidence-number')).toHaveText(['1', '2', '3', '4', '5'])
  await expect(page.locator('.listening3-results mark')).toHaveText(gaps.map((gap) => gap.answer))
  await expect(page.getByText('第 5 题 · 字母对了，重音或撇号不对')).toBeVisible()
  await shotsAndAxe(page, 'results')
  await shotsAndAxe(page, 'official-transcript', article)
  await article.locator('mark').first().evaluate((element) => {
    const node = element.firstChild!
    const start = node.textContent!.indexOf('habitants')
    const range = document.createRange()
    range.setStart(node, start); range.setEnd(node, start + 'habitants'.length)
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range)
    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  })
  await page.getByRole('toolbar', { name: '划词工具' }).getByRole('button', { name: '翻译', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '划词翻译' }).getByText('居民')).toBeVisible()
  expect(calls.translations).toBe(1)
  await page.keyboard.press('Escape')
  // Started from 今天, the result's button says where it goes.
  await activate(page, page.getByRole('button', { name: '完成，回到今天', exact: true }))
  await expect(lineTab(page, '输入')).toHaveAccessibleName(/^输入\s*，已完成/)
  await expect((await openInput(page)).getByRole('button', { name: '开始', exact: true })).toHaveCount(0)
  expect(state.listening).toMatchObject([{ kind: 'blind', sourceId: short.source.id, episodeId: short.episode.id, correct: 4, total: 5, gaps: 4, gapsCorrect: 3, replayed: true }])
  expect(state.listening[0].seconds).toBeGreaterThan(0)
  expect(calls.questions).toHaveLength(1)
  await page.reload()
  await expect(lineTab(page, '输入')).toHaveAccessibleName(/^输入\s*，已完成/)
  await activate(page, nav(page).getByRole('link', { name: '我的', exact: true }))
  // The records are in 我的 › 档案.
  await activate(page, page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }))
  await selectTabWithKeyboard(page, page.getByRole('tablist', { name: '记录分类' }), '听')
  await expect(page.getByText('5 题 · 正确率 80%')).toBeVisible()
  await expect(page.getByText(short.episode.title, { exact: true })).toBeVisible()
})

test('step4b: an unavailable selected RFI keeps the same task and offers a retry', async ({ page }) => {
  const { calls } = await mockServices(page)
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: 'RFI 暂时连不上，今天先精读。' } }))
  await page.goto('/#/')
  const inputPanel = await openInput(page)
  await expect(inputPanel).toContainText('RFI 1 段')
  await activate(page, inputPanel.getByRole('button', { name: '开始' }))
  await expect(page.getByRole('alert')).toContainText('RFI 暂时连不上')
  await expect(page.getByRole('button', { name: '重新读取节目' })).toBeVisible()
  expect(calls.questions).toHaveLength(0)
})

test('step4b: 盲听 has the daily and timed-news entries, and completion returns to the catalogue', async ({ page }) => {
  const { state, calls } = await mockServices(page)
  // Redesign 1206: blind listening is its own sidebar entry; the RFI programmes are a source of its catalogue,
  // and each one starts from the 就绪 drawer beside the list.
  await page.goto('/#/listening?tab=rfi')
  await expect(nav(page).getByRole('link', { name: '盲听', exact: true })).toHaveAttribute('aria-current', 'page')
  const programmes = page.getByRole('navigation', { name: 'RFI 节目' })
  const ready = page.getByRole('complementary', { name: '就绪' })
  await expect(ready.getByRole('link', { name: '开始每日盲听', exact: true })).toHaveAttribute('href', '#/listening?mode=practice&questions=auto')
  await expect(page.getByRole('region', { name: '学习任务' })).toHaveCount(0)
  expect(calls.selections).toEqual([])
  expect(calls.questions).toEqual([])
  await programmes.getByRole('button', { name: /^Journal en français facile/ }).click()
  const examLink = ready.getByRole('link', { name: '开始Journal en français facile', exact: true })
  await expect(examLink).toHaveAttribute('href', '#/listening?mode=practice&source=rfi-journal-facile&questions=auto')
  await activate(page, examLink)
  await expect(page).toHaveURL(/#\/listening\?mode=practice&source=rfi-journal-facile&questions=auto$/)
  // With no earlier question group, questions=auto skips the choice and starts on a new group.
  // The first-listen heading appears only once selection has returned and the session is mounted.
  await expect(page.getByRole('heading', { level: 1, name: '第一遍', exact: true })).toBeFocused()
  await expect(page.getByRole('heading', { level: 2, name: 'Journal en français facile', exact: true })).toBeVisible()
  await expect(nav(page).getByRole('link', { name: '盲听', exact: true })).toHaveAttribute('aria-current', 'page')
  expect(calls.selections).toEqual(['rfi-journal-facile'])
  await firstListen(page)
  await expect(page.locator('.page5-head .page5-info')).toContainText(/全真计时 · 已用时 \d+:\d{2}/)
  await answerAll(page)
  await activate(page, page.getByRole('button', { name: '跳过，查看结果' }))
  await expect(page.getByText('5 题，答对 5 题。')).toBeVisible()
  await activate(page, page.getByRole('button', { name: '完成，回盲听目录', exact: true }))
  await expect(page).toHaveURL(/#\/listening\?tab=rfi$/)
  await expect(page.getByRole('heading', { name: '盲听', exact: true, level: 1 })).toBeAttached()
  expect(state.listening).toMatchObject([{ sourceId: exam.source.id, gaps: 4, gapsCorrect: 4, replayed: false }])
})

test('step4b: preparation and save failures stay retryable and do not reveal answers early', async ({ page }) => {
  const { state } = await mockServices(page)
  let finishPreparation!: () => void
  const pending = new Promise<void>((resolve) => { finishPreparation = resolve })
  let first = true
  await page.route('**/api/listening/questions', async (route) => {
    if (first) { first = false; await pending; await route.fulfill({ status: 502, json: { error: '这次准备的题目不足，请重试出题。' } }) }
    else await route.fallback()
  })
  let failSave = true
  await page.route('**/api/learn/listening', async (route) => {
    if (failSave) { failSave = false; await route.fulfill({ status: 500, json: { error: '磁盘暂时不可写。' } }) }
    else await route.fallback()
  })
  await page.goto('/#/listening?mode=practice')
  await activate(page, page.getByRole('button', { name: '出一组新题' }))
  await activate(page, page.getByRole('button', { name: '播放第一遍' }))
  await expect(page.getByRole('button', { name: '听完了，开始复述' })).toBeFocused()
  await page.keyboard.press('Enter')
  await activate(page, page.getByRole('button', { name: '跳过复述' }))
  await expect(page.getByRole('main').getByRole('status')).toContainText('预计约 2 分钟')
  await expect(page.getByRole('timer', { name: '出题已等待时间' })).toBeVisible()
  finishPreparation()
  await expect(page.getByRole('alert')).toContainText('题目不足')
  await activate(page, page.getByRole('button', { name: '重试出题' }))
  await answerAll(page)
  await activate(page, page.getByRole('button', { name: '跳过，查看结果' }))
  await expect(page.getByRole('alert')).toContainText('磁盘暂时不可写')
  expect(state.listening).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '重试保存听力记录' }))
  // Saved, the daily RFI practice returns to the catalogue's RFI source.
  await expect(page).toHaveURL(/#\/listening\?tab=rfi$/)
  await expect(page.getByRole('heading', { name: '盲听', exact: true, level: 1 })).toBeAttached()
  expect(state.listening).toHaveLength(1)
})

test('step4b: the global player disables seeking before metadata while questions prepare independently', async ({ page }) => {
  const { calls } = await mockServices(page)
  let finishAudio!: () => void
  const audioReady = new Promise<void>((resolve) => { finishAudio = resolve })
  await page.route('https://audio.example.test/**', async (route) => { await audioReady; await route.fallback() })
  await page.goto('/#/listening?mode=practice', { waitUntil: 'domcontentloaded' })
  await activate(page, page.getByRole('button', { name: '出一组新题' }))
  const player = page.getByRole('region', { name: '音频播放' })
  await expect(player.getByRole('status')).toHaveText('正在加载音频…')
  await expect(player.getByRole('button', { name: '播放第一遍' })).toHaveCount(1)
  await openPlayerControls(page)
  await expect(player.getByRole('button', { name: '后退 10 秒' })).toBeDisabled()
  await expect(player.getByLabel('播放进度')).toBeDisabled()
  await expect(player.getByLabel('播放进度')).toHaveAttribute('aria-valuetext', '正在读取音频时长')
  await expect.poll(() => calls.questions.length).toBe(1)
  finishAudio()
  await expect(player.getByRole('status')).toHaveText('音频已就绪')
  await firstListen(page)
  await answerAll(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
