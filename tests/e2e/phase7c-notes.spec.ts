import { waitForSidebarSettled } from './support/shell'
import { waitForAnimationsSettled } from './support/motion'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { emptyRecords } from '../../src/learn/mainlineFixture'
import { qa16Exam } from '../fixtures/qa16-exam'
import { mockMainline } from './support/mainline'
import type { Exam, ExamResult, SectionCode } from '../../src/v3/exams/types'

test.skip(process.env.PARCOURS_NOTES_FIXTURE !== '1', '使用自编讲解专用构建 playwright.notes.config.ts。')

function wave() {
  const samples = 8000 * 10, buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  return buffer
}
function examFixture(id: string): Exam {
  const exam = structuredClone(qa16Exam)
  exam.id = id; exam.level = id.includes('b1') ? 'B1' : 'B2'; exam.title = '自编考试 · 小行星社区'
  exam.category = id.includes('prep') ? 'prep-book' : 'paper'
  exam.sourceRef = { kind: 'exam', id, label: exam.title }
  exam.candidatePages = [{ file: 'invented.pdf', number: 1, image: 'page.svg' }]
  for (const code of ['po', 'pe'] as const) {
    exam.sections[code].pages = exam.candidatePages
    exam.sections[code].rubricPages = exam.candidatePages
    exam.sections[code].items = [{ itemId: 'invented-production', type: 'open', exercise: '1', number: '1', points: 25, auto: false, options: [] }]
  }
  return exam
}
async function setup(page: Page) {
  const records = emptyRecords(), writes: string[] = [], speech: string[] = [], releases: (() => Promise<void>)[] = []
  const results = new Map<string, ExamResult>()
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/learn/') && request.method() !== 'GET' && path !== '/api/learn/mainline/sync') writes.push(path)
  })
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ status: 501, json: { error: `自编夹具未配置：${path}` } })
  })
  await mockMainline(page, records, { level: 'A2' })
  await page.route('**/api/learn/records', (route) => route.fulfill({ json: records }))
  await page.route('**/api/learn/words', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/learn/examples', (route) => route.fulfill({ json: { examples: [], events: [] } }))
  await page.route('**/api/reference/tenses', (route) => route.fulfill({ json: [
    { key: 'present', labelZh: '自编现在时', level: 'A1', formationZh: '自编构成提示。', formationExamples: ['La capsule avance.'], uses: [], contrastZh: '自编对比。', pitfalls: [], engineTense: null, points: [] },
    { key: 'passe-simple', labelZh: '自编简单过去时', level: 'B2', formationZh: '阅读时识别即可。', formationExamples: ['Le robot arriva.'], uses: [], contrastZh: '自编对比。', pitfalls: [], engineTense: null, points: [] },
  ] }))
  await page.route('**/api/speech/french', (route) => {
    speech.push((route.request().postDataJSON() as { text: string }).text)
    releases.push(() => route.fulfill({ contentType: 'audio/wav', body: wave() }))
  })
  await page.route('**/api/exams/notes-*', (route) => route.fulfill({ json: examFixture(new URL(route.request().url()).pathname.split('/').at(-1)!) }))
  await page.route('**/api/exams/notes-*/page.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="white"/><text x="40" y="80" font-size="24">Un village sur un astéroïde</text><text x="40" y="120" font-size="18">Inventez une rencontre entre deux robots.</text></svg>' }))
  await page.route('**/api/learn/exams/start', (route) => {
    const input = route.request().postDataJSON() as { activityId: string; sourceRef: Exam['sourceRef']; section: SectionCode; sessionId: string; timed: boolean }
    const result: ExamResult = { started: { ...input, at: new Date().toISOString() }, submitted: false }
    results.set(input.activityId, result); return route.fulfill({ json: result })
  })
  await page.route('**/api/learn/exams/result?*', (route) => route.fulfill({ json: results.get(new URL(route.request().url()).searchParams.get('activity')!) }))
  return { writes, speech, releaseSpeech: async () => { await expect.poll(() => releases.length).toBeGreaterThan(0); await releases.shift()!() } }
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('补充讲解控件无法由 Tab 到达')
}
async function noScroll(page: Page) {
  await waitForSidebarSettled(page)
  for (const selector of ['.main3', '.main3 > .page5-fixed']) {
    const region = page.locator(selector)
    expect(await region.evaluate((el) => ({ x: el.scrollWidth <= el.clientWidth, y: el.scrollHeight <= el.clientHeight })), selector).toEqual({ x: true, y: true })
  }
  const main = (await page.locator('.main3').boundingBox())!
  for (const element of await page.locator('.notes7c, .notes7c-body, .page5-head, .page5-columns, .session5-card').all()) {
    const box = (await element.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(main.x); expect(box.y).toBeGreaterThanOrEqual(main.y)
    expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width + 1)
    expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height + 1)
    if (await element.evaluate((el) => el.matches('.page5-columns, .session5-card'))) expect(box.height, '原工作区仍有可操作空间').toBeGreaterThan(100)
  }
}

const scenes = [
  ['unit', '/session?source=point&point=present-irreguliers&book=latelier-a1&unit=2', 'unit:latelier-a1:2'],
  ['tense', '/tenses/present', 'tense:present'],
  ['exam', '/exams/notes-b2-paper/po', 'exam:B2:po'],
  ['writing', '/writing?book=latelier-a2&unit=0', 'writing:A2'],
] as const
for (const viewport of [{ width: 1440, height: 900 }, { width: 1040, height: 700 }]) for (const collapsed of [false, true]) {
  for (const [name, path, placement] of scenes) test(`${name} ${viewport.width}×${viewport.height} 左栏${collapsed ? '收起' : '展开'}：键盘、发音、不滚动、截图`, async ({ page }, info) => {
    // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
    await page.setViewportSize(viewport); await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript((value) => localStorage.setItem('parcours.v4.sidebar.collapsed', String(value)), collapsed)
    const fixture = await setup(page); await page.goto(`/#${path}`)
    const notes = page.locator(`[data-note-placement="${placement}"]`)
    const trigger = notes.getByRole('button', { name: /补充讲解/ }).first()
    await tabTo(page, trigger); await page.keyboard.press('Enter'); await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const body = notes.getByRole('region', { name: /补充讲解 ·/ })
    await page.keyboard.press('Tab'); await expect(body).toBeFocused()
    if (name === 'writing') {
      expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
      await page.keyboard.press('End'); await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      await page.keyboard.press('Home')
    }
    const speak = body.getByRole('button', { name: /朗读/ }).first()
    await page.keyboard.press('Tab'); await expect(speak).toBeFocused(); await page.keyboard.press('Enter')
    await expect(speak).toHaveAttribute('aria-busy', 'true'); await fixture.releaseSpeech()
    await expect(speak).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-global-audio] audio')).toHaveCount(1)
    await expect.poll(() => page.locator('[data-global-audio] audio').evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(0)
    await page.keyboard.press('Space'); await expect(speak).toHaveAttribute('aria-pressed', 'false')
    await page.evaluate(() => document.fonts.ready); await noScroll(page)
    // The note opened a moment ago: under reduced motion it still fades in for 150ms.
    await waitForAnimationsSettled(page)
    expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
    await page.screenshot({ path: info.outputPath(`${name}-${viewport.width}-${collapsed ? 'collapsed' : 'expanded'}.png`) })
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused(); await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(fixture.speech).toHaveLength(1); expect(fixture.writes).toEqual([])
  })
}

test('其余位置与精确匹配：单元、动词、文学、口语、考试分项和等级', async ({ page }) => {
  await setup(page)
  for (const [path, placement, count] of [
    ['/session?source=point&point=present-irreguliers&book=latelier-b1&unit=0', 'unit:latelier-b1:0', 1],
    ['/session?source=point&point=present-irreguliers&book=latelier-b1&unit=2', 'unit:latelier-b1:2', 1],
    ['/session?source=point&point=present-irreguliers&book=latelier-b1&unit=3', 'unit:latelier-b1:3', 1],
    ['/verbs/parler', 'verbs', 1], ['/tenses/passe-simple', 'tense:passe-simple', 1],
    ['/library/literature/daudet-chevre', 'literature', 1], ['/speaking?book=latelier-a1&unit=8', 'speaking:mainline-latelier-a1-8-speak', 1],
    ['/exams/notes-b2-prep/po', 'exam:B2:po', 2], ['/exams/notes-b2-paper/pe', 'exam:B2:pe', 1], ['/exams/notes-b2-prep/pe', 'exam:B2:pe', 1],
  ] as const) {
    await page.goto(`/#${path}`)
    const notes = page.locator(`[data-note-placement="${placement}"]`)
    await expect(notes.getByRole('button', { name: /补充讲解/ })).toHaveCount(count)
    await tabTo(page, notes.getByRole('button', { name: /补充讲解/ }).last()); await page.keyboard.press('Enter')
    await expect(notes.getByRole('region', { name: /补充讲解 ·/ })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  for (const path of ['/speaking?mode=practice', '/writing?book=latelier-a1&unit=0', '/exams/notes-b1-paper/po', '/exams/notes-b2-paper/ce', '/session?source=point&point=present-irreguliers&book=latelier-b1&unit=1']) {
    await page.goto(`/#${path}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: /补充讲解/ })).toHaveCount(0)
  }
})

for (const category of ['paper', 'prep']) test(`B2 ${category} 开始口语练习后仍能打开两条补充讲解`, async ({ page }) => {
  await setup(page); await page.goto(`/#/exams/notes-b2-${category}/po`)
  const start = page.getByRole('button', { name: '开始口语练习' })
  await tabTo(page, start); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '口语准备', exact: true })).toBeVisible()
  const triggers = page.getByRole('button', { name: /补充讲解/ })
  await expect(triggers).toHaveCount(2)
  for (let i = 0; i < 2; i++) {
    await tabTo(page, triggers.nth(i)); await page.keyboard.press('Enter')
    await expect(triggers.nth(i)).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape'); await expect(triggers.nth(i)).toBeFocused()
  }
})
