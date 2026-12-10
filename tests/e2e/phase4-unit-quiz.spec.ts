import { waitForSidebarSettled } from './support/shell'
import { mkdirSync } from 'node:fs'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { unitExerciseSet, type UnitExercise } from '../../src/learn/unitExercises.mjs'
import { adaptAcfle, type AcfleItem } from '../../src/learn/acfle.mjs'
import { adaptBooks, type BookItem } from '../../src/learn/books.mjs'
import { selectQuizItems, type QuizStarted } from '../../src/learn/unitQuiz.mjs'
import type { Textbook } from '../../src/v3/textbook/types'
import type { LearnRecords } from '../../src/v3/learn/types'

test.skip(!process.env.PARCOURS_QUIZ_FIXTURE, '需要阶段 4 自编测验夹具：scripts/phase4/run-unit-quiz-e2e.sh')

async function post(request: APIRequestContext, path: string, data: unknown) {
  const response = await request.post(path, { data })
  expect(response.ok(), await response.text()).toBe(true)
  return response.json() as Promise<unknown>
}
const records = (request: APIRequestContext) => request.get('/api/learn/records').then((r) => r.json() as Promise<LearnRecords>)
async function prepare(request: APIRequestContext) {
  // A fresh learning directory is mandatory; no reset endpoint or real profile is used.
  const empty = await records(request)
  expect(empty.attempts).toHaveLength(0)
  expect(empty.writing).toHaveLength(0)
  const book = await request.get('/api/textbooks/latelier-a1/manifest').then((r) => r.json() as Promise<Textbook>)
  expect(book.title).toBe('Livre inventé A1')
  const raw = await request.get('/api/acfle/exercises?unit=latelier-a1%3A0').then((r) => r.json() as Promise<AcfleItem[]>)
  const rawBooks = await request.get('/api/books/exercises?unit=latelier-a1%3A0').then((r) => r.json() as Promise<BookItem[]>)
  const exercises: UnitExercise[] = [...adaptAcfle(raw, { level: 'A1' }).map((item) => ({ ...item, exerciseKind: 'external' as const })),
    ...unitExerciseSet('latelier-a1', '0', 'A1'), ...adaptBooks(rawBooks, { level: 'A1' }).map((item) => ({ ...item, exerciseKind: 'external' as const }))]
  if (process.env.PARCOURS_QUIZ_FIXTURE === 'small') {
    expect(exercises.length).toBeGreaterThanOrEqual(5)
    expect(exercises.length).toBeLessThan(20)
  } else expect(exercises.length).toBeGreaterThan(60)
  const sourceRef = { ...book.sourceRef, unit: '0' }, at = new Date().toISOString()
  for (const p of book.pages.filter((p) => p.sourceRef.unit === '0')) await post(request, '/api/learn/textbook/events', { type: 'page-view', at, sessionId: 'fixture-read', sourceRef: p.sourceRef })
  await post(request, '/api/learn/mainline/events', { type: 'listened', at, sessionId: 'fixture-audio', sourceRef: { ...sourceRef, media: 'phase4-audio' }, played: 8, duration: 10 })
  for (const [i, item] of exercises.slice(0, 60).entries()) await post(request, '/api/learn/attempts', { itemId: item.id, sourceRef: item.sourceRef, unitRef: sourceRef, sessionId: 'fixture-focus', kind: 'first', answer: i % 3 ? item.answer : 'faux', correct: i % 3 !== 0, ms: 100 })
  await post(request, '/api/learn/writing', { kind: 'piece', sourceRef, mode: 'daily', sujetId: 'fixture-writing', text: 'Bonjour '.repeat(40).trim(), words: 40, seconds: 1, provider: 'codex', corrections: [], structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' }, sessionId: 'fixture-write' })
  await post(request, '/api/learn/speaking', { kind: 'debate', sourceRef, documentId: 'fixture-speaking', seconds: 60, transcript: 'Bonjour.', recognized: null, structure: null, followUps: [], sessionId: 'fixture-speak' })
  for (let i = 0; i < 10; i++) await post(request, '/api/learn/fluency', { kind: 'conjugation', sourceRef, sessionId: 'fixture-fluency', verb: 'être', tense: 'présent', person: 'je', answer: 'je suis', correct: true, ms: 100 })
  await post(request, '/api/learn/fluency', { kind: 'round-complete', sourceRef, sessionId: 'fixture-fluency', count: 10 })
  return { exercises, sourceRef }
}
async function captures(page: Page, name: string) {
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  mkdirSync('tmp/phase4/screenshots', { recursive: true })
  for (const size of [{ width: 1040, height: 700 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(size)
    for (const collapsed of [false, true]) {
      const control = page.getByRole('button', { name: collapsed ? '收起左栏' : '展开左栏' })
      if (await control.isVisible()) { await control.focus(); await page.keyboard.press('Enter') }
      await waitForSidebarSettled(page, collapsed)
      await page.screenshot({ path: `tmp/phase4/screenshots/unit-quiz-${name}-${size.width}-${collapsed ? 'collapsed' : 'open'}.png` })
      expect(await page.getByRole('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      const result = await new AxeBuilder({ page }).analyze()
      expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([])
    }
  }
}
/** v7 今天 (Today.tsx): lines are tabs; opening 语言聚焦 shows its panel with the description and 开始. */
const focusTab = (page: Page) => page.getByRole('tablist', { name: '四条线' }).getByRole('tab', { name: /^语言聚焦/ })
async function focusLine(page: Page) {
  await focusTab(page).click()
  await expect(focusTab(page)).toHaveAttribute('aria-selected', 'true')
  return page.getByRole('tabpanel')
}
/** The current line's panel heading names the unit for the input and focus lines. */
const currentUnit = (page: Page) => page.getByRole('tabpanel').getByRole('heading', { level: 2 })
/** The question number is in the topbar since v7 (「第 n / N 题」). */
const counter = (page: Page) => page.getByRole('banner', { name: '学习工具栏' })
for (const pass of [true, false]) {
  test(`阶段 4 单元测验：${pass ? '通过' : '未通过'}，冻结续做、首次判分和主线结果`, async ({ page }) => {
    test.setTimeout(180_000)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    const { exercises, sourceRef } = await prepare(page.request)
    const total = Math.min(20, exercises.length), correctCount = Math.ceil(total * 4 / 5) - (pass ? 0 : 1), wrongCount = total - correctCount
    const captureName = `${process.env.PARCOURS_QUIZ_FIXTURE ?? 'large'}-${pass ? 'pass' : 'fail'}`
    // Reduced motion covers the accessibility preference; v4-shell tests the real sidebar transition.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/#/')
    await expect(await focusLine(page)).toContainText(`单元测验 · ${total} 题`)
    await captures(page, `${captureName}-ready`)
    await (await focusLine(page)).getByRole('button', { name: '开始', exact: true }).focus(); await page.keyboard.press('Enter')
    await expect(counter(page)).toContainText(`第 1 / ${total} 题`)
    const before = await records(page.request), start = before.mainline!.find((e): e is QuizStarted => e.type === 'quiz-started')!
    expect(start.itemIds).toEqual(selectQuizItems(exercises, before.attempts, { seed: start.activityId }))
    expect(start.itemIds).toHaveLength(total)
    const conjugationLimit = Math.max(4, 20 - exercises.filter((i) => i.exerciseKind !== 'conjugation').length)
    expect(start.itemIds.filter((id) => exercises.find((i) => i.id === id)!.exerciseKind === 'conjugation').length).toBeLessThanOrEqual(conjugationLimit)
    const selected = start.itemIds.map((id) => exercises.find((i) => i.id === id)!)
    for (const [index, item] of selected.entries()) {
      if (index === 5) {
        await page.goto('/#/'); const panel = await focusLine(page); await expect(panel).toContainText(`单元测验 · ${total} 题`)
        await panel.getByRole('button', { name: '开始', exact: true }).click(); await page.reload()
        await expect(counter(page)).toContainText(`第 6 / ${total} 题`)
        expect((await records(page.request)).mainline!.filter((e) => e.type === 'quiz-started')).toEqual([start])
      }
      await expect(page.locator('.is-answer, [data-answer], [data-correct], .feedback3')).toHaveCount(0)
      if (index === 0) await captures(page, `${captureName}-question`)
      const correct = index < correctCount
      const value = correct ? item.answer : item.type === 'choice' ? item.options!.find((v) => v !== item.answer)! : 'réponse fausse'
      if (item.type === 'choice') {
        await page.getByRole('button', { name: value, exact: true }).focus(); await page.keyboard.press('Enter')
      } else {
        const field = page.getByRole('textbox', { name: item.type === 'cloze' ? '填空' : '你的答案' })
        await field.fill(value); await field.press('Enter')
      }
      await expect(page.locator('.feedback3 .verdict')).toHaveText(correct ? '对了' : '不对')
      await expect(page.getByRole('button', { name: index === total - 1 ? '看小结' : '下一题' })).toBeEnabled()
      await page.getByRole('button', { name: index === total - 1 ? '看小结' : '下一题' }).focus(); await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('heading', { name: `单元测验 · ${pass ? '已通过' : '未通过'}` })).toBeVisible()
    await expect(page.locator('.summary3 .score')).toHaveText(`${correctCount} / ${total}`)
    await expect(page.locator('.missed3 li')).toHaveCount(wrongCount)
    for (const item of selected.slice(correctCount)) await expect(page.locator('.missed3')).toContainText(item.answer)
    await captures(page, `${captureName}-summary`)
    const saved = await records(page.request)
    expect(saved.attempts.filter((a) => a.activityId === start.activityId)).toHaveLength(total)
    expect(saved.attempts.filter((a) => a.activityId === start.activityId).every((a) => a.kind === 'first' && a.unitRef?.unit === '0')).toBe(true)
    expect(saved.mainline!.filter((e) => e.type === 'quiz-finished')).toHaveLength(1)
    expect(saved.mainline!.find((e) => e.type === 'quiz-finished')).toMatchObject({ total, correct: correctCount, passed: pass })
    expect(saved.mainline!.filter((e) => e.type === 'unit-cleared')).toHaveLength(pass ? 1 : 0)
    await page.getByRole('link', { name: '回到今天' }).focus(); await page.keyboard.press('Enter')
    if (pass) await expect(currentUnit(page)).toContainText('Suite inventée')
    else {
      const panel = await focusLine(page)
      await expect(panel).toContainText(`复习测验错题 ${wrongCount} 道`)
      const rejected = await page.request.post('/api/learn/mainline/quiz-start', { data: { sourceRef } })
      expect(rejected.status()).toBe(409)
      await panel.getByRole('button', { name: '开始', exact: true }).click()
      const item = selected[correctCount]
      if (item.type === 'choice') await page.getByRole('button', { name: item.answer, exact: true }).click()
      else { const field = page.getByRole('textbox'); await field.fill(item.answer); await field.press('Enter') }
      await expect(page.getByRole('button', { name: '下一题' })).toBeEnabled()
      expect((await records(page.request)).attempts.some((a) => a.activityId === `review-${start.activityId}` && a.itemId === item.id && a.correct)).toBe(true)
      await page.goto('/#/')
    }
    await page.reload()
    await expect(currentUnit(page)).toContainText(pass ? 'Suite inventée' : 'Bonjour inventé')
    await page.goto('/#/library/textbooks/latelier-a1')
    await expect(page.getByText(pass ? `· 已通过（最好成绩 ${correctCount}/${total}）` : `· 未通过（上次 ${correctCount}/${total}，明天可重测）`, { exact: false })).toBeVisible()
    await captures(page, `${captureName}-unit`)
    expect(errors).toEqual([])
  })
}
