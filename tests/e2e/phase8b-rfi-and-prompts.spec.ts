import { waitForSidebarSettled } from './support/shell'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { LearnRecords } from '../../src/v3/learn/types'
import type { MaterialPromptItem } from '../../src/v3/materials/types'

test.skip(process.env.PARCOURS_PHASE8B_FIXTURE !== '1', '使用 scripts/phase8b/run-e2e.sh 的自编夹具')
const evidence = process.env.PARCOURS_MATERIAL_EVIDENCE ?? ''
const rfiRoute = '/listening?source=rfi-un-mot'
function modelCalls() {
  const path = join(evidence, 'model-calls.jsonl')
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).length : 0
}
async function records(page: Page) { return page.request.get('/api/learn/records').then((response) => response.json() as Promise<LearnRecords>) }
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('键盘无法到达目标控件')
}
/** Roving-tabindex tabs: Tab reaches the selected tab only, arrows move between tabs. */
async function selectTab(page: Page, name: string) {
  const list = page.getByRole('tablist', { name: '记录分类' })
  await tabTo(page, list.getByRole('tab', { selected: true }))
  const target = list.getByRole('tab', { name, exact: true })
  for (let i = 0; i < 20 && !await target.evaluate((element) => element === document.activeElement); i++) await page.keyboard.press('ArrowRight')
  await expect(target).toBeFocused(); await page.keyboard.press('Enter')
  await expect(target).toHaveAttribute('aria-selected', 'true')
}
async function key(page: Page, name: string, role: 'button' | 'link' = 'button') {
  await tabTo(page, page.getByRole(role, { name, exact: true })); await page.keyboard.press('Enter')
}
async function sidebar(page: Page, collapsed: boolean) {
  const action = collapsed ? '收起左栏' : '展开左栏'
  if (await page.getByRole('button', { name: action, exact: true }).isVisible()) await key(page, action)
  await waitForSidebarSettled(page, collapsed)
  await expect(page.getByRole('button', { name: collapsed ? '展开左栏' : '收起左栏', exact: true })).toBeVisible()
}
async function capture(page: Page, name: string) {
  const initialCollapsed = await page.getByRole('button', { name: '展开左栏', exact: true }).isVisible()
  const initialViewport = page.viewportSize()
  try {
    for (const width of [1440, 1040]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 })
      for (const collapsed of [false, true]) {
        await sidebar(page, collapsed)
        expect(await page.getByRole('main').evaluate((element) => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true)
        const panel = page.locator('.material5-practice')
        if (await panel.isVisible()) expect(await panel.evaluate((element) => {
          const rect = element.getBoundingClientRect()
          return rect.height > 100 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth
        })).toBe(true)
        const audit = await new AxeBuilder({ page }).analyze()
        expect(audit.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))).toEqual([])
        await waitForSidebarSettled(page)
        await page.screenshot({ path: join(evidence, `${name}-${width}-${collapsed ? 'collapsed' : 'expanded'}.png`) })
      }
    }
  } finally {
    if (initialViewport) await page.setViewportSize(initialViewport)
    await sidebar(page, initialCollapsed)
  }
}
function silence() {
  const bytes = 16_000 * 2
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + bytes, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16_000, 24); wav.writeUInt32LE(32_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(bytes, 40)
  return wav
}
test.beforeEach(async ({ page }) => {
  // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/__phase8b-audio.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: silence() }))
  await page.route(/\/api\/(?:ai|codex|transcription|translate|reading\/explain)(?:\/|\?|$)/u,
    (route) => route.fulfill({ status: 503, json: { error: '阶段 8b 只使用自编模型' } }))
})
/** UI v7 盲听 has no 「RFI 节目」 tab: `group=rfi` selects the first programme row in the one index. */
const rfiProgrammes = (page: Page) => page.getByRole('navigation', { name: '节目与单元' }).getByRole('button', { name: '每日盲听', exact: true })
async function rfiResult(page: Page) {
  await page.goto(`/#${rfiRoute}`)
  // Since phase 11c the page first offers a saved question group or a new one (here: none saved).
  await key(page, '出一组新题')
  await expect(page.getByRole('heading', { name: '第一遍', exact: true })).toBeVisible()
  await sidebar(page, false)
  await expect(page.getByRole('button', { name: '对原文出题' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '播放第一遍', exact: true })).toBeEnabled()
  await key(page, '播放第一遍')
  await expect(page.getByRole('button', { name: '听完了，开始复述', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await key(page, '跳过复述')
  await expect(page.getByRole('button', { name: 'Au petit atelier', exact: true })).toBeFocused()
  await page.keyboard.press('1'); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '第 2 题填空' })).toBeFocused()
  await page.keyboard.type('bois'); await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '对原文出题' })).toHaveCount(0)
  await key(page, '跳过，查看结果')
  await expect(page.getByRole('article', { name: '官方文稿正文' })).toBeVisible()
  await expect(page.getByRole('button', { name: '对原文出题' })).toBeVisible()
}
async function openMaterial(page: Page, kind: string, route: string) {
  if (kind === 'rfi') { await rfiResult(page); await key(page, '对原文出题') }
  else { await page.goto(`/#${route}`); await key(page, '出题练习') }
}
test('阶段 8b RFI 键盘交卷、原文出题、判分、自评、定位、小结与缓存', async ({ page }) => {
  test.setTimeout(180_000)
  const before = await records(page), beforeCalls = modelCalls()
  await rfiResult(page)
  expect(modelCalls()).toBe(beforeCalls)
  await key(page, '对原文出题')
  await expect(page.getByRole('button', { name: '开始出题', exact: true })).toBeVisible()
  expect(modelCalls()).toBe(beforeCalls)
  await key(page, '开始出题')
  await expect(page.getByText('AI 出题 · 已核对原文依据')).toBeVisible()
  expect(modelCalls() - beforeCalls).toBe(3)
  for (let i = 0; i < 5; i++) {
    await tabTo(page, page.getByRole('radio').first()); await page.keyboard.press('Space')
    if (i === 1) await page.keyboard.press('ArrowDown')
    await key(page, '确认答案')
    await expect(page.getByText(i === 1 ? '× 这题答错了' : '✓ 答对了', { exact: true })).toBeVisible()
    const locate = page.locator('.material5-practice').getByRole('button', { name: '定位原文依据', exact: true })
    if (i === 0) {
      await tabTo(page, locate); await page.keyboard.press('Enter')
      await expect(page.locator('.material5-rfi-evidence')).toBeVisible()
      await expect(locate).toBeFocused()
      await page.keyboard.press('Tab'); await expect(page.getByRole('button', { name: '下一题', exact: true })).toBeFocused()
      await capture(page, 'rfi-evidence')
    }
    await key(page, '下一题')
  }
  await tabTo(page, page.getByRole('textbox', { name: '你的改写' })); await page.keyboard.type('Paul a beau travailler une heure, il ne termine pas.')
  await key(page, '看参考答案'); await expect(page.getByRole('button', { name: '自评已掌握' })).toBeFocused()
  await capture(page, 'rfi-rewrite')
  await key(page, '自评已掌握'); await key(page, '查看小结')
  await expect(page.getByText('自动判分 4 / 5 题答对。')).toBeVisible()
  await expect(page.getByText('6 条材料练习记录已保存。')).toBeVisible()
  await capture(page, 'rfi-summary')
  const after = await records(page)
  expect((after.materialAttempts?.length ?? 0) - (before.materialAttempts?.length ?? 0)).toBe(6)
  expect(after.materialAttempts?.slice(-6).every((attempt) => attempt.material.kind === 'rfi')).toBe(true)
  expect(after.attempts).toEqual(before.attempts); expect(after.mainline).toEqual(before.mainline)
  const calls = modelCalls()
  await key(page, '收起练习'); await key(page, '对原文出题')
  await expect(page.getByText('已读取本机缓存。')).toBeVisible()
  expect(modelCalls()).toBe(calls)
})
for (const [kind, route] of [['literature', '/library/literature/daudet-chevre'], ['cahiers', '/library/cahiers/article-aaaaaaaaaaaaaa'], ['rfi', rfiRoute]]) {
  test(`阶段 8b ${kind} 主题出题、去写、去说、保存与我的出处`, async ({ page }) => {
    test.setTimeout(240_000)
    const outputRequests: string[] = []
    page.on('request', (request) => { if (/\/api\/(?:writing\/correct|speaking\/debate)$/u.test(request.url())) outputRequests.push(request.url()) })
    const before = await records(page)
    await openMaterial(page, kind, route)
    const calls = modelCalls()
    await key(page, '写作和口语题')
    await expect(page.getByRole('button', { name: '出写作题和口语题', exact: true })).toBeVisible()
    expect(modelCalls()).toBe(calls)
    await key(page, '出写作题和口语题')
    await expect(page.getByRole('link', { name: '去写这题' })).toBeVisible()
    await expect(page.getByRole('link', { name: '去说这题' })).toBeVisible()
    expect(modelCalls() - calls).toBe(1)
    await capture(page, `${kind}-prompts`)
    const speakingHref = await page.getByRole('link', { name: '去说这题' }).getAttribute('href')
    const speakingId = new URLSearchParams(speakingHref!.split('?')[1]).get('prompt')!
    const promptResponse = await page.request.get(`/api/material-prompts/item?id=${encodeURIComponent(speakingId)}`)
    const speakingPrompt = await promptResponse.json() as MaterialPromptItem
    const count = modelCalls()
    // RFI prompts return to the RFI programmes; literature and Cahiers return to the reader.
    const back = kind === 'rfi' ? '/listening?group=rfi' : speakingPrompt.returnTo
    const backLabel = kind === 'rfi' ? '回到 RFI 节目' : '回到材料'
    // UI v7 sidebar: 练习 is now 工具, and 电影手册 has its own entry under 书架.
    const section = kind === 'rfi' ? '工具' : kind === 'literature' ? '文学' : '电影手册'
    await key(page, '去写这题', 'link')
    const writing = page.getByRole('textbox', { name: '你的习作' })
    await expect(writing).toBeFocused()
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('a[aria-current="page"]')).toHaveAccessibleName(section)
    expect(modelCalls()).toBe(count)
    expect(outputRequests).toHaveLength(0)
    await page.keyboard.type('Je travaille avec mes amis dans un petit atelier. Nous aimons fabriquer des objets simples et partager des moments ensemble. Nous apportons du papier et du bois.')
    await capture(page, `${kind}-writing`)
    await key(page, '交给 AI 批改'); await expect(page.getByRole('heading', { name: '批改结果', exact: true })).toBeVisible()
    await key(page, '保存')
    await expect(page.getByRole('heading', { name: '已保存', exact: true })).toBeFocused()
    await expect(page).toHaveURL(/#\/writing\?prompt=/u)
    await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: '接着去说这题', exact: true })).toBeFocused()
    await expect(page.getByRole('link', { name: '接着去说这题', exact: true })).toHaveAttribute('href', speakingHref!)
    await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: backLabel, exact: true })).toBeFocused()
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('a[aria-current="page"]')).toHaveAccessibleName(section)
    await capture(page, `${kind}-writing-saved`)
    const written = (await records(page)).writing.at(-1)!
    expect(written.mode).toBe('material'); expect(written.sourceRef?.kind).toBe(kind === 'cahiers' ? 'magazine' : kind)
    expect(written).not.toHaveProperty('activityId')
    await key(page, '接着去说这题', 'link')
    await expect(page.getByRole('button', { name: '直接输入陈述' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('a[aria-current="page"]')).toHaveAccessibleName(section)
    expect(modelCalls()).toBe(count)
    expect(outputRequests).toHaveLength(1)
    await key(page, '直接输入陈述')
    await expect(page.getByRole('textbox', { name: '陈述文字' })).toBeFocused()
    await page.keyboard.type('Je fabrique des objets avec mes amis parce que nous aimons travailler ensemble.')
    const analysis = page.waitForRequest((request) => request.url().endsWith('/api/speaking/debate'))
    await key(page, '检查结构，开始追问')
    expect((await analysis).postDataJSON() as { document: string }).toMatchObject({ document: speakingPrompt.evidence.join('\n'), question: speakingPrompt.questionFr })
    await expect(page.getByRole('heading', { name: '结构检查', exact: true })).toBeVisible()
    await capture(page, `${kind}-speaking`)
    await key(page, '跳过追问'); await key(page, '完成')
    await expect(page.getByRole('heading', { name: '已保存', exact: true })).toBeFocused()
    await expect(page).toHaveURL(/#\/speaking\?prompt=/u)
    await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: '接着去写这题', exact: true })).toBeFocused()
    await expect(page.getByRole('link', { name: '接着去写这题', exact: true })).toHaveAttribute('href', `#/writing?prompt=${written.sujetId}&back=${encodeURIComponent(back)}`)
    await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: backLabel, exact: true })).toBeFocused()
    await expect(page.getByRole('navigation', { name: '主导航' }).locator('a[aria-current="page"]')).toHaveAccessibleName(section)
    await capture(page, `${kind}-speaking-saved`)
    const after = await records(page)
    expect(after.writing.length - before.writing.length).toBe(1)
    expect(after.speaking.length - before.speaking.length).toBe(1)
    expect(after.speaking.at(-1)).toMatchObject({ documentId: speakingId, sourceRef: speakingPrompt.sourceRef })
    expect(after.speaking.at(-1)).not.toHaveProperty('activityId')
    expect(after.attempts).toEqual(before.attempts); expect(after.mainline).toEqual(before.mainline)
    if (kind === 'rfi') expect(after.listening.length - before.listening.length).toBe(1)
    await key(page, '接着去写这题', 'link')
    await expect(page.getByRole('textbox', { name: '你的习作' })).toBeFocused()
    expect(outputRequests).toHaveLength(2)
    expect(modelCalls()).toBe(count)
    await key(page, backLabel, 'link')
    await expect(page).toHaveURL(kind === 'rfi' ? /#\/listening\?group=rfi$/u : kind === 'cahiers' ? /#\/library\/cahiers\/article-aaaaaaaaaaaaaa$/u : /#\/library\/literature\/daudet-chevre\?paragraph=0$/u)
    if (kind === 'rfi') await expect(rfiProgrammes(page)).toHaveAttribute('aria-pressed', 'true')
    await page.goto('/#/me')
    await selectTab(page, '写')
    await expect(page.getByRole('link', { name: new RegExp(`${written.sourceRef!.label.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}.*写作`, 'u') }).first()).toBeVisible()
    await selectTab(page, '说')
    await expect(page.locator('.speaking3-history').getByText(`${speakingPrompt.sourceRef.label}${speakingPrompt.sourceRef.page !== undefined ? ` · p.${speakingPrompt.sourceRef.page}` : ''} · 口语`, { exact: true }).first()).toBeVisible()
  })
}
test('阶段 8b 本机题目丢失只提示返回，不自动重新出题', async ({ page }) => {
  const calls = modelCalls()
  await page.goto('/#/writing?prompt=prompts-00000000-0000-0000-0000-000000000000-writing&back=%2Flistening')
  await expect(page.getByRole('alert')).toContainText('回到材料重新出题')
  expect(modelCalls()).toBe(calls)
  await key(page, '回到材料重新出题', 'link')
  await expect(page).toHaveURL(/#\/listening\?group=rfi$/u)
  await expect(rfiProgrammes(page)).toHaveAttribute('aria-pressed', 'true')
})
