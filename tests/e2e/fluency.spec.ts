import { mockMainline } from './support/mainline'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { conjugate, withSubject, type Person, type Tense } from '../../src/learn/conjugation.mjs'
const texts = JSON.parse(readFileSync(new URL('../../content/fluency/texts.json', import.meta.url), 'utf8')) as { sentences: string[] }[]

interface SavedRecord { kind: string; at: string; sessionId: string; [key: string]: unknown }
const screenshotDirectory = 'artifacts/step3'
const nav = (page: Page) => page.getByRole('navigation', { name: '主导航' })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: 'RFI 暂时连不上，今天先精读。' } }))
})

async function mockRecords(page: Page, dailyMinutes = 35, fluency: SavedRecord[] = []) {
  const state = { directory: '/tmp/parcours-fluency-test', settings: { dailyMinutes }, attempts: [], flags: [], fluency, reading: [] }
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/learn/fluency', async (route) => {
    const record = { ...route.request().postDataJSON() as Omit<SavedRecord, 'at'>, at: new Date().toISOString() } as SavedRecord
    state.fluency.push(record)
    await route.fulfill({ status: 201, json: record })
  })
  await page.route('**/api/speech/french', (route) => route.fulfill({ contentType: 'audio/wav', body: silentWav() }))
  return state
}

/** Small valid WAV; speech is never sent to the real synthesizer by these tests. */
function silentWav() {
  const samples = 800
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF')
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  return buffer
}

async function shots(page: Page, name: string) {
  mkdirSync(screenshotDirectory, { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    expect(await page.evaluate(() => {
      const main = document.querySelector('.main3')!
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= window.innerWidth
    })).toBe(true)
    await page.screenshot({ path: `${screenshotDirectory}/${name}-${viewport.width}x${viewport.height}.png` })
  }
}

async function answerOnScreen(page: Page) {
  const raw = await page.locator('.fluency3-question').innerText()
  const [subject, verb, tenseLabel] = raw.split(' · ')
  const tenses: Record<string, Tense> = { 现在时: 'présent', 复合过去时: 'passé composé', 未完成过去时: 'imparfait', 简单将来时: 'futur simple', 条件式现在时: 'conditionnel présent', 虚拟式现在时: 'subjonctif présent' }
  const person = (subject === 'elle' ? 'il' : subject === 'elles' ? 'ils' : subject) as Person
  const gender = subject === 'elle' || subject === 'elles' ? 'f' : 'm'
  return withSubject(person, conjugate(verb, tenses[tenseLabel], person, { gender })[0], { gender })
}

async function keyboardAnswer(page: Page, value?: string) {
  const input = page.getByRole('textbox', { name: '写出主语＋变位' })
  await expect(input).toBeFocused()
  await page.keyboard.insertText(value ?? await answerOnScreen(page))
  await page.keyboard.press('Enter')
}

test('conjugation: keyboard answers twice correctly and once incorrectly, then a saved summary', async ({ page }) => {
  const state = await mockRecords(page)
  await page.goto('/#/fluency?mode=conjugation')
  await expect(nav(page).getByRole('link', { name: '练习' })).toHaveClass(/active/)
  await expect(page.getByRole('textbox')).toBeFocused()
  await shots(page, 'conjugation-active')
  for (let index = 0; index < 2; index++) {
    await keyboardAnswer(page)
    await expect.poll(() => state.fluency.length).toBe(index + 1)
    await expect(page.getByRole('textbox')).toBeEnabled()
    await expect(page.getByRole('textbox')).toHaveValue('')
  }
  const correct = await answerOnScreen(page)
  await keyboardAnswer(page, 'mauvaise réponse')
  await expect(page.locator('.feedback3 .key')).toHaveText(correct)
  await expect(page.getByRole('button', { name: '继续', exact: true })).toBeFocused()
  await shots(page, 'conjugation-wrong')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.getByRole('button', { name: '结束', exact: true }).click()
  await expect(page.getByRole('heading', { name: '变位速答小结' })).toBeVisible()
  await expect(page.getByText(/答对 2 \/ 3 · 平均每题/)).toBeVisible()
  await expect(page.locator('.missed3')).toContainText(correct)
  await expect(page.getByRole('button', { name: '再来一轮' })).toBeFocused()
  await expect(page.getByRole('link', { name: '回到练习' })).toHaveAttribute('href', '#/practice/fluency')
  expect(state.fluency.map((r) => r.correct)).toEqual([true, true, false])
  expect(new Set(state.fluency.map((r) => r.sessionId)).size).toBe(1)
  await shots(page, 'conjugation-summary')
})

test('shadow: each sentence autoplays once, with replay, speed, concealed text and Enter', async ({ page }) => {
  const state = await mockRecords(page)
  const requests: { text: string; speed: number }[] = []
  await page.route('**/api/speech/french', async (route) => {
    requests.push(route.request().postDataJSON() as { text: string; speed: number })
    await route.fulfill({ contentType: 'audio/wav', body: silentWav() })
  })
  await page.goto('/#/fluency?mode=shadow')
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[0]).toEqual({ text: texts[0].sentences[0], speed: 1 })
  expect(requests[1]).toEqual({ text: texts[0].sentences[1], speed: 1 })
  await expect(page.getByRole('button', { name: '下一句' })).toBeFocused()
  await shots(page, 'shadow-sentence')
  await page.getByRole('combobox', { name: '朗读速度' }).selectOption('0.85')
  await page.getByRole('button', { name: '重听', exact: true }).click()
  await expect.poll(() => requests.length).toBe(4)
  expect(requests[2]).toEqual({ text: texts[0].sentences[0], speed: 0.85 })
  expect(requests[3]).toEqual({ text: texts[0].sentences[1], speed: 0.85 })
  await page.getByRole('button', { name: '盖住文字' }).click()
  await expect(page.locator('.fluency3-sentence [lang="fr"]')).toBeHidden()
  await page.keyboard.press('Enter')
  // The sentence count is in the toolbar (and repeated in the card's kicker).
  await expect(page.getByRole('banner', { name: '学习工具栏' })).toContainText('2 / 7 句')
  await expect.poll(() => requests.length).toBe(5)
  for (let index = 1; index < texts[0].sentences.length; index++) {
    await page.keyboard.press('Enter')
    if (index + 1 < texts[0].sentences.length) await expect.poll(() => requests.length).toBe(Math.min(index + 5, texts[0].sentences.length + 2))
  }
  await expect(page.getByRole('heading', { name: '流利度小结' })).toBeVisible()
  expect(requests.slice(3)).toEqual(texts[0].sentences.slice(1).map((text) => ({ text, speed: 0.85 })))
  await expect.poll(() => state.fluency.length).toBe(1)
  expect(state.fluency[0]).toMatchObject({ kind: 'shadow', textId: 'f-01', sentences: 7 })
})

test('shadow: a speech error explains the reason and permits continuing and retrying', async ({ page }) => {
  await mockRecords(page)
  let requests = 0
  await page.route('**/api/speech/french', (route) => {
    requests++
    return route.fulfill({ status: 503, json: { error: '本机语音模型尚未安装。' } })
  })
  await page.goto('/#/fluency?mode=shadow')
  await expect.poll(() => requests).toBe(1)
  await expect(page.getByRole('alert')).toContainText('本机语音模型尚未安装')
  await page.getByRole('button', { name: '重听', exact: true }).click()
  await expect.poll(() => requests).toBe(2)
  await expect(page.getByRole('alert')).toContainText('本机语音模型尚未安装')
  await expect(page.getByRole('button', { name: '重听', exact: true })).toBeEnabled()
  await page.keyboard.press('Enter')
  // The sentence count is in the toolbar (and repeated in the card's kicker).
  await expect(page.getByRole('banner', { name: '学习工具栏' })).toContainText('2 / 7 句')
  await expect.poll(() => requests).toBe(3)
})

test('reread: two timed repetitions, comparisons, persisted results, and a third-repetition limit', async ({ page }) => {
  const state = await mockRecords(page, 35, [{ kind: 'reread', at: '2026-10-18T10:00:00.000Z', sessionId: 'old', textId: 'f-08', seconds: 60, words: 84, rep: 1 }])
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.goto('/#/fluency?mode=reread')
  await expect(page.getByRole('button', { name: '开始计时' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.clock.runFor(40000)
  await page.keyboard.press('Enter')
  await expect(page.getByText('第 1 遍：40.0 秒 · 每分钟 107 词')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.clock.runFor(30000)
  await page.keyboard.press('Enter')
  await expect(page.getByText('第 2 遍：30.0 秒 · 每分钟 142 词')).toBeVisible()
  await expect(page.getByText('与第 1 遍相比：10.0 秒更快')).toBeVisible()
  await shots(page, 'reread-two')
  await page.keyboard.press('Enter')
  await page.clock.runFor(25000)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '开始计时' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '完成朗读，看小结' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '流利度小结' })).toBeVisible()
  await expect.poll(() => state.fluency.length).toBe(4)
  expect(state.fluency.slice(1).map((r) => r.rep)).toEqual([1, 2, 3])
})

test('today fluency: legacy minutes do not shorten ten questions, completion persists', async ({ page }) => {
  const state = await mockRecords(page, 15)
  await mockMainline(page, state)
  await page.clock.install()
  await page.goto('/#/')
  // v7 今天: the four lines are tabs; the 流利度 tab's panel carries its description and 开始.
  const tab = page.getByRole('tablist', { name: '四条线' }).getByRole('tab', { name: /^流利度/ })
  const strand = page.getByRole('tabpanel')
  await tab.click(); await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(strand).toContainText('变位速答 10 题 · 1 轮')
  await strand.getByRole('button', { name: '开始', exact: true }).click()
  await expect(page.getByRole('timer')).toHaveCount(0)
  await page.clock.runFor(60000)
  await expect(page.getByRole('heading', { name: '变位速答', exact: true })).toBeVisible()
  for (let index = 0; index < 10; index++) {
    await keyboardAnswer(page)
    await page.clock.runFor(301)
    if (index < 9) { await expect(page.getByRole('textbox')).toBeEnabled(); await expect(page.getByRole('textbox')).toHaveValue('') }
  }
  await expect(page.getByRole('heading', { name: '变位速答小结' })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续跟读' })).toHaveCount(0)
  await page.getByRole('link', { name: '回到今天' }).click()
  await expect(tab).toHaveAccessibleName(/^流利度.*，已完成/)
  await tab.click(); await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(strand.getByRole('button', { name: '开始', exact: true })).toHaveCount(0)
  expect(state.fluency.filter((record) => record.kind === 'conjugation')).toHaveLength(10)
  expect(state.fluency.filter((record) => record.kind === 'round-complete')).toHaveLength(1)
  await shots(page, 'today')
  await page.reload()
  await expect(tab).toHaveAccessibleName(/^流利度.*，已完成/)
  await tab.click(); await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(strand.getByRole('button', { name: '开始', exact: true })).toHaveCount(0)
})

test('save failure remains visible on the summary and can be retried before leaving', async ({ page }) => {
  const state = await mockRecords(page)
  let fail = true
  await page.route('**/api/learn/fluency', async (route) => {
    if (!fail) { await route.fallback(); return }
    await route.fulfill({ status: 500, json: { error: '磁盘暂时不可写。' } })
  })
  await page.goto('/#/fluency?mode=conjugation')
  await keyboardAnswer(page)
  await expect(page.getByRole('alert')).toContainText('磁盘暂时不可写')
  await page.getByRole('button', { name: '结束', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存后回到练习' })).toBeDisabled()
  fail = false
  await page.getByRole('button', { name: '重试保存' }).click()
  await expect(page.getByRole('link', { name: '回到练习' })).toBeVisible()
  expect(state.fluency).toHaveLength(1)
})

test('practice entries, recent daily statistics and best reading speed', async ({ page }) => {
  await mockRecords(page, 35, [
    { kind: 'conjugation', verb: 'aller', tense: 'présent', person: 'nous', answer: 'nous allons', correct: true, ms: 2000, at: new Date().toISOString(), sessionId: 's' },
    { kind: 'reread', textId: 'f-01', seconds: 30, words: 71, rep: 1, at: new Date().toISOString(), sessionId: 's' },
  ])
  await page.goto('/#/practice/fluency')
  // 练习 › 流利度: the drills are whole-row links named by their text, what the records say, and a tag.
  const drills = page.getByRole('region', { name: '流利度练习' })
  for (const [name, href] of [['变位速答', '#/fluency?mode=conjugation'], ['跟读', '#/fluency?mode=shadow'], ['重复朗读', '#/fluency?mode=reread']]) {
    await expect(drills.getByRole('link', { name: new RegExp(`^${name} `) })).toHaveAttribute('href', href)
  }
  await expect(drills.getByRole('link', { name: /^变位速答 / })).toContainText('近 14 天 1 题 · 正确率 100%')
  await expect(drills.getByRole('link', { name: /^重复朗读 / })).toContainText('最好每分钟 142 词')
  // The daily records are in 我的 › 档案 › 说.
  await nav(page).getByRole('link', { name: '我的', exact: true }).click()
  await page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }).click()
  await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
  await expect(page.getByText('1 题 · 100% · 平均 2.0 秒')).toBeVisible()
  await expect(page.getByText('每分钟 142 词')).toBeVisible()
})

test('fluency pages and feedback have no serious accessibility problems', async ({ page }) => {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  await mockRecords(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const audit = async () => {
    const result = await new AxeBuilder({ page }).analyze()
    expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
  }
  for (const mode of ['shadow', 'reread', 'conjugation']) {
    await page.goto(`/#/fluency?mode=${mode}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // 重听 is disabled while the sentence loads and plays: audited mid-change, axe reads its dimmed colour as an enabled button's.
    if (mode === 'shadow') await expect(page.getByRole('button', { name: '重听', exact: true })).toBeEnabled()
    await audit()
  }
  await keyboardAnswer(page, 'erreur')
  await expect(page.getByText('不对', { exact: true })).toBeVisible()
  await audit()
  await page.getByRole('button', { name: '结束', exact: true }).click()
  await audit()
})
