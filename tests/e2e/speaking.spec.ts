import { waitForSidebarSettled } from './support/shell'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mockMainline } from './support/mainline'
import { selectTabWithKeyboard } from './support/tabs'
import { installSpeakingMedia } from './support/speakingMedia'
import type { DebateResult, LearnRecords, SpeakingInput, SpeakingRecord, FluencyInput, FluencyRecord } from '../../src/v3/learn/types'

const transcript = 'Je suis pour cette interdiction. Les écrans gênent les autres. Par exemple, hier au cinéma. Donc, il faut les éteindre.'
const confirmed = transcript.replace('cette interdiction', 'éteindre les téléphones au cinéma')
const feedback: DebateResult = { structure: { position: true, positionFr: 'Je suis pour éteindre les téléphones au cinéma.',
  arguments: [{ summaryZh: '屏幕会打扰其他观众', evidenceFr: 'Les écrans gênent les autres.', hasExample: true }],
  conclusion: true, connecteurs: ['Par exemple', 'Donc'], adviceZh: '可以再展开一个论点。' },
  followUps: [{ questionFr: 'Comment les parents peuvent-ils rester joignables ?', whyZh: '回应家长的顾虑。' }, { questionFr: 'Que faites-vous si un voisin utilise son téléphone ?', whyZh: '展开你的例子。' }] }
const yesterday = () => { const date = new Date(); date.setDate(date.getDate() - 1); return date.toISOString() }
/** v7 今天 (Today.tsx): the four lines are tabs; the output tab's panel holds the task and its 开始. */
const outputTab = (page: Page) => page.getByRole('tablist', { name: '四条线' }).getByRole('tab', { name: /^输出/ })
async function output(page: Page) {
  await outputTab(page).click()
  await expect(outputTab(page)).toHaveAttribute('aria-selected', 'true')
  return page.getByRole('tabpanel')
}
const outputDone = (page: Page) => expect(outputTab(page)).toHaveAccessibleName(/^输出.*，已完成/)

async function mockServices(page: Page, installed = true) {
  const state: LearnRecords = { directory: '/tmp/parcours-step5b-test', settings: { dailyMinutes: 35 }, attempts: [], flags: [], fluency: [], reading: [], listening: [], speaking: [],
    writing: [{ kind: 'piece', mode: 'daily', sujetId: 'w-01', text: 'Je pense que oui.', words: 4, seconds: 60, at: yesterday(), provider: 'deepseek', corrections: [],
      structure: { problematique: false, arguments: 1, exemples: false, connecteurs: [], conclusion: true, adviceZh: '' }, sessionId: 'w-yesterday' }] }
  const calls = { debates: [] as { document: string; question: string; transcript: string }[], transcriptions: 0, speech: [] as string[], recordings: [] as SpeakingInput[], retells: [] as FluencyInput[] }
  await page.addInitScript(installSpeakingMedia)
  await page.route('**/api/**', (route) => route.fulfill({ status: 501, json: { error: '测试未配置此接口。' } }))
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: state }))
  await page.route('**/api/listening/next**', (route) => route.fulfill({ status: 503, json: { error: '测试中使用精读。' } }))
  await page.route('**/api/transcription/status', (route) => route.fulfill({ json: { engine: { available: true }, models: [{ id: 'whisper-large-v3-turbo-q5', label: 'Whisper', installed, recommended: true, expectedBytes: 619628192 }], download: null } }))
  await page.route('**/api/speaking/transcribe', async (route) => {
    calls.transcriptions++
    expect(route.request().headers()['content-type']).toBe('audio/wav')
    expect(route.request().postDataBuffer()?.subarray(0, 4).toString()).toBe('RIFF')
    await route.fulfill(installed ? { json: { text: transcript } } : { status: 409, json: { error: '还没有安装本机转写模型。请到 设置 → 语音转写 下载或导入。' } })
  })
  await page.route('**/api/speaking/debate', async (route) => {
    const body = route.request().postDataJSON() as typeof calls.debates[number]
    expect(Object.keys(body).sort()).toEqual(['document', 'question', 'transcript'])
    calls.debates.push(body)
    await route.fulfill({ json: feedback })
  })
  const wave = readFileSync('tests/fixtures/speech-like-4s.wav')
  await page.route('**/api/speech/french', async (route) => {
    calls.speech.push((route.request().postDataJSON() as { text: string }).text)
    await route.fulfill({ contentType: 'audio/wav', body: wave })
  })
  await page.route('**/api/learn/speaking', async (route) => {
    const body = route.request().postDataJSON() as SpeakingInput
    calls.recordings.push(body)
    const saved: SpeakingRecord = { ...body, at: new Date().toISOString() }
    state.speaking.push(saved)
    await route.fulfill({ status: 201, json: saved })
  })
  await page.route('**/api/learn/fluency', async (route) => {
    const body = route.request().postDataJSON() as FluencyInput
    calls.retells.push(body)
    const saved: FluencyRecord = { ...body, at: new Date().toISOString() }
    state.fluency.push(saved)
    await route.fulfill({ status: 201, json: saved })
  })
  await mockMainline(page, state, { output: 'speaking' })
  return { state, calls }
}
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let index = 0; index < 150; index++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘焦点没有到达指定操作')
}
async function activate(page: Page, target: Locator) { await tabTo(page, target); await page.keyboard.press('Enter') }
async function screenshotsAndAxe(page: Page, name: string, anchor?: Locator) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('artifacts/step5b', { recursive: true })
  for (const viewport of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport)
    await waitForSidebarSettled(page)
    if (anchor) await anchor.scrollIntoViewIfNeeded()
    else await page.getByRole('main').evaluate((element) => element.scrollTo({ top: 0 }))
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    expect(await page.evaluate(() => {
      const main = document.querySelector('.main3')!
      return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth
    })).toBe(true)
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    // Read colours after state transitions settle (e.g. a button just enabled by typing fades in).
    await expect.poll(() => page.evaluate(() => document.getAnimations().every((animation) => animation.playState !== 'running'))).toBe(true)
    await page.screenshot({ path: `artifacts/step5b/${name}-${viewport.width}x${viewport.height}.png` })
    const results = await new AxeBuilder({ page }).analyze()
    // Soft: a violation fails the test but does not hide the rest of the flow.
    expect.soft(results.violations.filter((item) => ['serious', 'critical'].includes(item.impact ?? '')), `${name} ${viewport.width}`).toEqual([])
  }
}
async function take(page: Page, label: string, seconds: number, screenshot = false) {
  await activate(page, page.getByRole('button', { name: '开始录音', exact: true }))
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeFocused()
  await page.clock.fastForward(seconds * 1000)
  if (screenshot) await screenshotsAndAxe(page, 'recording')
  await activate(page, page.getByRole('button', { name: '停止', exact: true }))
  const field = page.getByRole('textbox', { name: `${label}文字` })
  await expect(field).toBeEnabled()
  await expect(field).toBeFocused()
  return field
}

/** Back on 练习 › 写与说 after saving a practice debate. */
async function expectOutputTab(page: Page) {
  await expect(page).toHaveURL(/#\/practice\/output$/)
  await expect(page.getByRole('heading', { name: '写与说', exact: true, level: 1 })).toBeAttached()
}

// Unmount the React flow before Playwright destroys the document, including on assertion failure.
// Assert normal cleanup first; emergency disposal in finally must not turn a leak into a pass.
test.afterEach(async ({ page }) => {
  if (page.isClosed() || !await page.evaluate(() => Boolean(window.__speakingMedia))) return
  try {
    await page.evaluate(() => { window.location.hash = '/practice' })
    await expect(page.getByRole('heading', { name: '语法与错题', exact: true })).toBeAttached()
    await expect.poll(() => page.evaluate(() => window.__speakingMedia.snapshot()), { timeout: 3000 }).toEqual({ contexts: 0, tracks: 0, urls: 0 })
  } finally {
    await page.evaluate(() => window.__speakingMedia.dispose())
  }
})

test('step5b: today → keyboard debate → confirmed text → two spoken follow-ups → saved result and history, screenshots and axe', async ({ page }) => {
  test.setTimeout(120_000)
  const { state, calls } = await mockServices(page)
  await page.clock.install()
  await page.goto('/#/')
  const panel = await output(page)
  await expect(panel).toContainText('说 180 秒')
  await expect(panel).toContainText('Téléphones interdits en salle')
  await screenshotsAndAxe(page, 'today-output-debate', panel)
  await activate(page, panel.getByRole('button', { name: '开始', exact: true }))
  await expect(page.getByRole('heading', { name: '读材料，准备陈述' })).toBeFocused()
  await screenshotsAndAxe(page, 'material')
  await activate(page, page.getByText('看中文', { exact: true }))
  await expect(page.getByText('你认为电影院禁止使用手机是个好主意吗？请说明理由。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('看中文', { exact: true })).toBeFocused()
  await activate(page, page.getByRole('button', { name: '显示 1 分钟准备计时' }))
  await activate(page, page.getByRole('button', { name: '开始准备', exact: true }))
  await page.clock.fastForward(60_000)
  await expect(page.getByRole('timer', { name: '准备倒计时' })).toHaveText('0:00')
  await activate(page, page.getByRole('button', { name: '隐藏准备计时' }))
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  const field = await take(page, '陈述', 120, true)
  await field.press('ControlOrMeta+A'); await page.keyboard.insertText(confirmed)
  expect(calls.debates).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '基本对' }))
  await screenshotsAndAxe(page, 'transcript-confirmation', page.getByRole('group', { name: '识别得怎么样？' }))
  await activate(page, page.getByRole('button', { name: '检查结构，开始追问' }))
  await expect(page.getByRole('heading', { name: '结构检查' })).toBeFocused()
  expect(calls.debates[0].transcript).toBe(confirmed)
  await screenshotsAndAxe(page, 'structure')
  await activate(page, page.getByRole('button', { name: '开始第一个追问' }))
  await expect.poll(() => calls.speech.length).toBe(1)
  await screenshotsAndAxe(page, 'follow-up')
  const first = await take(page, '追问 1 的回答', 20)
  await first.press('ControlOrMeta+A'); await page.keyboard.insertText('Ils peuvent sortir de la salle.')
  await activate(page, page.getByRole('button', { name: '确认回答，下一问' }))
  await expect.poll(() => calls.speech.length).toBe(2)
  const second = await take(page, '追问 2 的回答', 15)
  await second.press('ControlOrMeta+A'); await page.keyboard.insertText('Je lui demande de sortir.')
  await activate(page, page.getByRole('button', { name: '确认回答，看小结' }))
  await expect(page.getByRole('heading', { name: '答辩小结' })).toBeFocused()
  await expect(page.locator('audio:not([aria-hidden])')).toHaveCount(3)
  await screenshotsAndAxe(page, 'summary')
  await activate(page, page.getByRole('button', { name: '完成', exact: true }))
  await outputDone(page)
  expect(calls.debates).toHaveLength(1)
  expect(calls.transcriptions).toBe(3)
  expect(calls.speech).toEqual(feedback.followUps.map((item) => item.questionFr))
  expect(state.speaking[0]).toMatchObject({ recognized: 'ok', transcript: confirmed, followUps: [
    { questionFr: feedback.followUps[0].questionFr, answerTranscript: 'Ils peuvent sortir de la salle.' },
    { questionFr: feedback.followUps[1].questionFr, answerTranscript: 'Je lui demande de sortir.' },
  ] })
  expect(JSON.stringify(calls.recordings)).not.toContain('audio')
  await page.reload()
  await outputDone(page)
  await activate(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的', exact: true }))
  // The records are in 我的 › 档案.
  await activate(page, page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '档案', exact: true }))
  await selectTabWithKeyboard(page, page.getByRole('tablist', { name: '记录分类' }), '说')
  await expect(page.getByText('「基本对」的比例：100%（1 次已评价）')).toBeVisible()
})

test('step5b: missing transcription model permits recording-only completion and points to settings', async ({ page }) => {
  const { state, calls } = await mockServices(page, false)
  await page.clock.install()
  await page.goto('/#/speaking?mode=practice')
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  await take(page, '陈述', 10)
  await expect(page.getByRole('alert')).toContainText('还没有安装本机转写模型')
  await expect(page.getByRole('link', { name: '到设置安装转写模型' })).toHaveAttribute('href', '#/settings')
  await activate(page, page.getByRole('button', { name: '跳过分析和追问' }))
  await activate(page, page.getByRole('button', { name: '完成', exact: true }))
  await expectOutputTab(page)
  expect(state.speaking[0]).toMatchObject({ recognized: null, transcript: '', structure: null, followUps: [] })
  expect(calls.debates).toHaveLength(0)
})

for (const mode of ['pending', 'denied'] as const) {
  test(`step5b: ${mode} microphone permits a typed statement, structure check and two typed follow-ups`, async ({ page }) => {
    test.setTimeout(90_000)
    const { state, calls } = await mockServices(page)
    await page.clock.install()
    await page.goto('/#/speaking?mode=practice')
    await page.evaluate((mode) => { window.__speakingMedia[mode] = true }, mode)
    await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
    await activate(page, page.getByRole('button', { name: '开始录音', exact: true }))
    await expect(page.getByRole('button', { name: '直接输入陈述' })).toBeEnabled()
    if (mode === 'pending') {
      await expect(page.getByRole('button', { name: '正在打开麦克风…' })).toBeDisabled()
      await page.clock.fastForward(15000)
      await expect(page.getByRole('alert')).toHaveText('麦克风还没打开。请看看屏幕上有没有权限窗口；也可以不录音，直接输入你的陈述。')
    } else {
      await expect(page.getByRole('alert')).toContainText('麦克风权限被拒绝')
      expect(await page.evaluate(() => window.__speakingMedia.deniedRequests)).toBe(1)
    }
    await expect(page.getByRole('timer', { name: '陈述录音用时' })).toHaveCount(0)
    if (mode === 'pending') await screenshotsAndAxe(page, 'microphone-timeout', page.getByRole('alert'))
    await activate(page, page.getByRole('button', { name: '直接输入陈述' }))
    const field = page.getByRole('textbox', { name: '陈述文字' })
    await expect(field).toBeFocused()
    await expect(page.getByRole('button', { name: '检查结构，开始追问' })).toBeDisabled()
    await field.fill(confirmed)
    await expect(page.getByRole('group', { name: '识别得怎么样？' })).toHaveCount(0)
    expect(calls.debates).toHaveLength(0)
    if (mode === 'pending') await screenshotsAndAxe(page, 'typed-statement', field)
    await activate(page, page.getByRole('button', { name: '检查结构，开始追问' }))
    await expect(page.getByRole('heading', { name: '结构检查' })).toBeFocused()
    await activate(page, page.getByRole('button', { name: '开始第一个追问' }))
    const answers = ['Ils peuvent sortir de la salle.', 'Je lui demande de sortir.']
    for (const [index, answer] of answers.entries()) {
      await expect.poll(() => calls.speech.length).toBe(index + 1)
      await activate(page, page.getByRole('button', { name: '直接输入回答' }))
      const answerField = page.getByRole('textbox', { name: `追问 ${index + 1} 的回答文字` })
      await expect(answerField).toBeFocused()
      await answerField.fill(answer)
      await activate(page, page.getByRole('button', { name: index === 0 ? '确认回答，下一问' : '确认回答，看小结' }))
    }
    await expect(page.getByRole('heading', { name: '答辩小结' })).toBeFocused()
    await expect(page.locator('audio:not([aria-hidden])')).toHaveCount(0)
    await activate(page, page.getByRole('button', { name: '完成', exact: true }))
    await expectOutputTab(page)
    expect(calls.debates).toHaveLength(1)
    expect(calls.debates[0].transcript).toBe(confirmed)
    expect(calls.transcriptions).toBe(0)
    expect(calls.speech).toEqual(feedback.followUps.map((item) => item.questionFr))
    expect(await page.evaluate(() => window.__speakingMedia.requests)).toBe(1)
    expect(state.speaking).toHaveLength(1)
    expect(state.speaking[0]).toMatchObject({ seconds: 0, recognized: null, transcript: confirmed, structure: feedback.structure,
      followUps: feedback.followUps.map((item, index) => ({ questionFr: item.questionFr, answerTranscript: answers[index] })),
    })
    expect(JSON.stringify(calls.recordings)).not.toContain('audio')
    await page.goto('/#/me/archive'); await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
    await expect(page.getByText(/0 分 00 秒 · 未评价识别/)).toBeVisible()
    await expect(page.getByText('还没有识别评价。')).toBeVisible()
  })
}

test('step5b: 4/3/2 has three rounds with early finish and automatic deadlines, screenshots and axe', async ({ page }) => {
  test.setTimeout(90_000)
  const { state, calls } = await mockServices(page)
  await page.clock.install()
  await page.goto('/#/practice/fluency')
  // 练习 › 流利度: drills are whole-row links named by their text, what the records say, and a tag.
  await activate(page, page.getByRole('region', { name: '流利度练习' }).getByRole('link', { name: /^4 \/ 3 \/ 2 限时复述 / }))
  await expect(page.getByRole('checkbox', { name: '录音，方便本次回放' })).not.toBeChecked()
  await screenshotsAndAxe(page, 'retell-source')
  await activate(page, page.getByRole('button', { name: '开始三轮复述' }))
  for (let round = 0; round < 3; round++) {
    await expect(page.getByRole('timer', { name: '复述倒计时' })).toHaveText(`${4 - round}:00`)
    await activate(page, page.getByRole('button', { name: '开始', exact: true }))
    await page.clock.fastForward(round === 0 ? 10000 : (4 - round) * 60000)
    if (round === 0) {
      await screenshotsAndAxe(page, 'retell-countdown')
      await activate(page, page.getByRole('button', { name: '提前结束' }))
    }
  }
  await expect(page.getByRole('heading', { name: '4/3/2 复述小结' })).toBeFocused()
  await expect(page.getByText(/^这一次三轮的用时：.*目标是同样的内容一轮比一轮讲得短。$/)).toBeVisible()
  await expect(page.getByText('同样的内容讲得越来越短，就是在练流利度。')).toHaveCount(0)
  await screenshotsAndAxe(page, 'retell-summary')
  await activate(page, page.getByRole('button', { name: '完成', exact: true }))
  // 4/3/2 belongs to 练习 › 流利度 and returns there.
  await expect(page).toHaveURL(/#\/practice\/fluency$/)
  await expect(page.getByRole('heading', { name: '流利度', exact: true, level: 1 })).toBeAttached()
  expect(calls.transcriptions).toBe(0); expect(calls.debates).toHaveLength(0)
  expect(calls.retells).toHaveLength(1)
  expect(calls.retells[0]).toMatchObject({ kind: 'retell', source: 'speaking', sourceId: 's-01' })
  const retell = state.fluency[0]
  if (retell.kind !== 'retell') throw new Error('记录类型不对')
  expect(retell.rounds[0]).toBeGreaterThanOrEqual(10)
  expect(retell.rounds.slice(1)).toEqual([180, 120])
  await page.goto('/#/me/archive'); await page.getByRole('tablist', { name: '记录分类' }).getByRole('tab', { name: '说', exact: true }).click()
  await expect(page.getByRole('heading', { name: '最近的 4/3/2 复述' })).toBeVisible()
  await expect(page.locator('.speaking3-history').last()).toContainText('3 分 00 秒 / 2 分 00 秒')
})

test('step5b: model and save failures can be retried, microphone permission failures stay actionable', async ({ page }) => {
  const { state } = await mockServices(page)
  let fail = true
  await page.route('**/api/speaking/debate', async (route) => {
    if (fail) { fail = false; await route.fulfill({ status: 502, json: { error: 'DeepSeek 额度已经用完，请充值后重试。' } }) }
    else await route.fallback()
  })
  let saveFails = true
  await page.route('**/api/learn/speaking', async (route) => {
    if (saveFails) { saveFails = false; await route.fulfill({ status: 500, json: { error: '磁盘暂时不可写。' } }) }
    else await route.fallback()
  })
  await page.clock.install()
  // Start from today's output line so the record belongs to the core session.
  await page.goto('/#/')
  await activate(page, (await output(page)).getByRole('button', { name: '开始', exact: true }))
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  await take(page, '陈述', 5)
  await activate(page, page.getByRole('button', { name: '有不少不对' }))
  await activate(page, page.getByRole('button', { name: '检查结构，开始追问' }))
  await expect(page.getByRole('alert')).toContainText('额度已经用完')
  await activate(page, page.getByRole('button', { name: '重试结构检查' }))
  await expect(page.getByRole('heading', { name: '结构检查' })).toBeVisible()
  await activate(page, page.getByRole('button', { name: '跳过追问' }))
  await activate(page, page.getByRole('button', { name: '完成', exact: true }))
  await expect(page.getByRole('alert')).toContainText('磁盘暂时不可写')
  expect(state.speaking).toHaveLength(0)
  await activate(page, page.getByRole('button', { name: '重试保存' }))
  await outputDone(page)
  expect(state.speaking).toHaveLength(1)
  await page.goto('/#/speaking?mode=practice')
  await page.evaluate(() => { window.__speakingMedia.denied = true })
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  await activate(page, page.getByRole('button', { name: '开始录音', exact: true }))
  await expect(page.getByRole('alert')).toContainText('麦克风权限被拒绝')
  expect(await page.evaluate(() => window.__speakingMedia.deniedRequests)).toBe(1)
  await expect(page.getByRole('timer', { name: '陈述录音用时' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '开始录音', exact: true })).toBeEnabled()
})


test('step5b: leaving during capture releases both microphone contexts and permits a fresh recording', async ({ page }) => {
  await mockServices(page)
  await page.goto('/#/speaking?mode=practice')
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  await activate(page, page.getByRole('button', { name: '开始录音', exact: true }))
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeFocused()
  expect(await page.evaluate(() => window.__speakingMedia.snapshot())).toMatchObject({ contexts: 2, tracks: 1 })
  await activate(page, page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '练习', exact: true }))
  await expect.poll(() => page.evaluate(() => window.__speakingMedia.snapshot())).toEqual({ contexts: 0, tracks: 0, urls: 0 })
  await activate(page, page.getByRole('navigation', { name: '本区页签' }).getByRole('link', { name: '写与说', exact: true }))
  await activate(page, page.getByRole('region', { name: '写与说的练习' }).getByRole('link', { name: /^口语答辩 / }))
  await activate(page, page.getByRole('button', { name: '准备好了，开始陈述' }))
  await activate(page, page.getByRole('button', { name: '开始录音', exact: true }))
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeFocused()
  // Leave this take active: afterEach must exercise cleanup without pressing Stop.
})
