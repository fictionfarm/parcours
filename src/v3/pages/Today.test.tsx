import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CoreTask } from '@/learn/coreSession.mjs'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import { BANK, POINTS_BY_KEY } from '../learn/bank'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { taskDescription } from '../learn/mainline'
import { calculateTodayPlan } from '../learn/useTodayPlan'
import type { useTodayPagePlan } from '../learn/useTodayPagePlan'
import { TodayPage } from './Today'
import { libraryApi, listeningApi } from '../api'
import { importedReadingApi } from '../learn/reading'

const state = vi.hoisted(() => ({ plan: {} as ReturnType<typeof useTodayPagePlan> }))
vi.mock('../examples/DailyExample', () => ({ DailyExample: () => null }))
vi.mock('../learn/useTodayPagePlan', () => ({ useTodayPagePlan: () => state.plan }))
vi.mock('../tasks/hooks', () => ({ useTasksOverview: () => ({ overview: undefined, error: undefined }) }))
beforeEach(() => {
  const records = emptyRecords()
  state.plan = { ...calculateTodayPlan(records, '2026-10-29', [fixtureBook()]), books: [fixtureBook()], busy: false, error: undefined, startExtra: vi.fn(), retry: vi.fn() }
  state.plan.tasks = state.plan.tasks.map((task) => ({ ...task, saved: true }))
  vi.spyOn(listeningApi, 'catalogue').mockResolvedValue([])
  // The rows beside the session are optional context: none of it is there in these tests.
  vi.spyOn(listeningApi, 'next').mockRejectedValue(new Error('offline'))
  vi.spyOn(listeningApi, 'preview').mockRejectedValue(new Error('offline'))
  vi.spyOn(libraryApi, 'cahiersDaily').mockRejectedValue(new Error('offline'))
  vi.spyOn(importedReadingApi, 'magazineDaily').mockRejectedValue(new Error('none'))
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function open() {
  return render(<MemoryRouter><Routes><Route path="/" element={<TodayPage />} /><Route path="*" element={<h1>目标页面</h1>} /></Routes></MemoryRouter>)
}
/** These records hold no day of study, so on today's own round the first day's card stands in front: the four lines
    are one click behind it. An extra round or an older one shows its lines at once. */
async function openLines(user: ReturnType<typeof userEvent.setup>) {
  const view = open()
  if (screen.queryByRole('region', { name: '第一天' })) await user.click(screen.getByRole('button', { name: '看四条线' }))
  return view
}
// The page shows the four lines as tabs down a path; the selected line's details are the one tab panel.
const tab = (name: string) => within(screen.getByRole('tablist', { name: '四条线' })).getAllByRole('tab').find((item) => item.querySelector('.v8-stop-name')?.firstChild?.textContent === name)!
const panel = () => within(screen.getByRole('tabpanel'))
async function pick(user: ReturnType<typeof userEvent.setup>, name: string) { await user.click(tab(name)); return panel() }

it('keeps a retell day completed while retaining its optional due-chunk link in details', async () => {
  const user = userEvent.setup()
  state.plan.tasks[3] = { ...state.plan.tasks[3], kind: 'retell', done: true, dueChunks: 2 }
  await openLines(user)
  expect(tab('流利度')).toHaveTextContent('已完成')
  expect(screen.queryByRole('link', { name: '到期语块 2 个' })).not.toBeInTheDocument()
  const fluency = await pick(user, '流利度')
  expect(fluency.getByRole('link', { name: '到期语块 2 个' })).toHaveAttribute('href', '/fluency?mode=chunks&due=1&from=today')
})

it('only shows the blind-listening link for eligible tracks after catalogue lookup', async () => {
  const user = userEvent.setup()
  const task = state.plan.tasks[0]
  task.media = [{ id: 'short', piste: 1, kind: 'audio', file: 'short.wav', locations: [] }, { id: 'long', piste: 2, kind: 'audio', file: 'long.wav', locations: [] }]
  const source = { id: 'latelier-a1', name: 'Livre inventé', minutes: 0 }
  const episode = { id: 'authored', title: '自编音轨', pageUrl: '', audioUrl: '', publishedAt: '', duration: '' }
  vi.mocked(listeningApi.catalogue).mockResolvedValue([{ id: source.id, title: source.name, units: [{ unit: '0', title: '自编单元', tracks: [
    { source, episode, media: 'short', listenOnly: true }, { source, episode, media: 'long', listenOnly: false },
  ] }] }])
  await openLines(user)
  await pick(user, '输入')
  expect(await screen.findByRole('link', { name: '先盲听' })).toHaveAttribute('href', expect.stringContaining('media=long'))
  expect(screen.getAllByRole('link', { name: '先盲听' })).toHaveLength(1)
  expect(within(screen.getByText('音轨 1').parentElement!).queryByRole('link')).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: '先盲听' }))
  expect(screen.getByRole('heading', { name: '目标页面' })).toBeInTheDocument()
})
it.each([false, true])('puts the unit summary and current-batch count inside the focus details (extra=%s)', async (extra) => {
  const user = userEvent.setup()
  state.plan.model!.extra = extra
  state.plan.model!.current!.exercises = Array.from({ length: 61 }, (_, i) => ({ ...state.plan.model!.current!.exercises[0], id: `authored-${i}`, exerciseKind: 'grammar', source: 'books', sourceRef: { kind: 'book', id: 'authored', label: 'Livre inventé' } }))
  state.plan.tasks[1].description = taskDescription({ kind: 'grammar', itemIds: ['authored-one'], exerciseSources: { 'authored-one': 'books' }, reviewIds: ['due-one', 'due-two'], pages: [] } as unknown as CoreTask)
  await openLines(user)
  // The other lines wait beside the shown one, out of reach until they are pushed in.
  expect(panel().queryByText(/做满 60 题算完成/)).not.toBeInTheDocument()
  const focus = await pick(user, '语言聚焦')
  expect(focus.getByText(/做满 60 题算完成/)).toHaveTextContent('练习书 61 题 · 做满 60 题算完成')
  expect(focus.getByText('这一轮：本单元 1 题 · 到期复习 2 题')).toBeVisible()
  expect(screen.getByRole('heading', { name: extra ? '加练' : '今天' })).toBeInTheDocument()
  expect(screen.queryByText('本局进度')).not.toBeInTheDocument()
})
it('keeps all four statuses, one primary action, and input navigation for the locked row', async () => {
  const user = userEvent.setup()
  state.plan.tasks[0].done = true
  state.plan.model!.primary = state.plan.tasks[1].id
  await openLines(user)
  expect(tab('输入')).toHaveTextContent('已完成')
  expect(tab('语言聚焦')).toHaveTextContent('正在做')
  expect(tab('输出')).toHaveTextContent('锁住')
  expect(tab('流利度')).toHaveTextContent('未做')
  expect(tab('输出')).toHaveTextContent('0 / 5')
  expect(tab('语言聚焦')).toHaveAttribute('aria-selected', 'true')
  expect(document.querySelectorAll('.btn3.primary')).toHaveLength(1)
  const input = await pick(user, '输入')
  expect(input.queryByRole('button', { name: '开始' })).not.toBeInTheDocument()
  const output = await pick(user, '输出')
  expect(output.queryByRole('button', { name: '开始' })).not.toBeInTheDocument()
  expect(screen.getByRole('tabpanel')).toHaveTextContent(state.plan.tasks[2].description.split(' · ')[0])
  expect(screen.getByRole('tabpanel')).not.toHaveTextContent('过半后开放')
  expect(output.getByRole('link', { name: '继续输入' })).toHaveAttribute('href', expect.stringContaining('/library/textbooks/'))
  const focus = await pick(user, '语言聚焦')
  await user.click(focus.getByRole('button', { name: '开始' }))
  expect(screen.getByRole('heading', { name: '目标页面' })).toBeInTheDocument()
})
it('offers the existing saved-writing review only for a matching saved activity', async () => {
  const user = userEvent.setup(), task = state.plan.tasks[2]
  task.done = true; task.locked = false
  state.plan.records!.writing.push({ kind: 'piece', mode: 'daily', at: '2026-10-29T12:00:00Z', sessionId: 'saved-authored', activityId: task.activityId,
    sujetId: task.itemId!, text: 'Bonjour, voici une petite lettre.', words: 6, seconds: 60, provider: 'codex', corrections: [],
    structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
  open()
  const review = (await pick(user, '输出')).getByRole('link', { name: '查看回顾' })
  expect(review).toHaveAttribute('href', '/writing?piece=saved-authored')
  await user.click(review); expect(screen.getByRole('heading', { name: '目标页面' })).toBeInTheDocument()
})
it('uses the focus line as the only review action and keeps due counts in its details', async () => {
  const user = userEvent.setup()
  state.plan.model!.due = 2
  await openLines(user)
  expect(screen.queryByRole('region', { name: '到期复习' })).not.toBeInTheDocument()
  const focus = await pick(user, '语言聚焦')
  expect(screen.getAllByRole('button', { name: '开始复习' })).toHaveLength(1)
  expect(screen.getByRole('tabpanel')).toHaveTextContent('到期复习 2 题')
  await user.click(focus.getByRole('button', { name: '开始复习' }))
  expect(screen.getByRole('heading', { name: '目标页面' })).toBeInTheDocument()
  expect(state.plan.startExtra).not.toHaveBeenCalled()
})
it('starts extra practice through the existing selection write', async () => {
  const user = userEvent.setup()
  state.plan.model!.extra = true; state.plan.tasks[3].saved = false
  vi.mocked(state.plan.startExtra).mockResolvedValue('/fluency?mode=conjugation')
  open()
  const fluency = await pick(user, '流利度')
  await user.click(fluency.getByRole('button', { name: '开始' }))
  expect(state.plan.startExtra).toHaveBeenCalledWith('fluency')
  expect(await screen.findByRole('heading', { name: '目标页面' })).toBeInTheDocument()
})

it('counts saved first answers once and does not turn retries or other activities into progress', () => {
  const task = state.plan.tasks[1]
  task.itemIds = ['authored-one', 'authored-two']; task.reviewIds = ['authored-one']
  const answer = { at: '2026-10-29T12:00:00Z', itemId: 'authored-one', answer: 'ici', correct: true, ms: 1000, kind: 'first' as const, sessionId: 'authored', activityId: task.activityId }
  state.plan.records!.attempts.push(answer, answer, { ...answer, itemId: 'authored-two', kind: 'retry' }, { ...answer, itemId: 'authored-two', activityId: 'other' })
  open()
  expect(tab('语言聚焦').querySelector('.v8-stop-progress')).toHaveTextContent('1 / 2')
})

it('keeps available unit exercises in details when this round contains only cross-level reviews', async () => {
  const user = userEvent.setup()
  state.plan.tasks[1].description = taskDescription({ ...state.plan.tasks[1], to: undefined, kind: 'grammar', itemIds: [], reviewIds: ['due-a2'] }, ['A2'])
  await openLines(user)
  const focus = await pick(user, '语言聚焦')
  expect(screen.getByRole('tabpanel')).toHaveTextContent(/变位 6 题/)
  expect(focus.getByText('这一轮：本单元 0 题 · 到期复习 1 题（含 A2）')).toBeVisible()
  expect(focus.queryByText(/尚无可用练习/)).not.toBeInTheDocument()
})

it('focuses the heading and shows the recorded study streak without a slogan', () => {
  state.plan.records!.reading.push({ at: '2026-10-29T10:00:00Z', sessionId: 'reading', kind: 'section', source: 'literature', lookups: 0, docId: 'invented', from: 0, to: 1, seconds: 60, words: 20 })
  open()
  expect(screen.getByRole('heading', { level: 1, name: '今天' })).toHaveFocus()
  expect(screen.getByRole('region', { name: /本本猪/ })).toHaveTextContent('连续 1 天')
  expect(screen.queryByText('Un petit pas ouvre le chemin.')).not.toBeInTheDocument()
  expect(screen.queryByText(/有新的阶段任务可做/)).not.toBeInTheDocument()
})

it('names an unfinished older core in the heading', () => {
  state.plan.model!.core = { ...state.plan.model!.progress!, day: '2026-10-28' }
  open()
  expect(screen.getByRole('heading', { name: '继续上一局' })).toHaveFocus()
  expect(screen.queryByText('接着完成上次的核心一局。')).not.toBeInTheDocument()
})

it('keeps loading, retry, missing-textbook and completed-mainline states', async () => {
  const user = userEvent.setup()
  state.plan = { ...state.plan, ...calculateTodayPlan(undefined, '2026-10-29') }
  const view = open()
  expect(screen.getByRole('status')).toHaveTextContent('正在读取学习记录')
  view.unmount()
  state.plan = { ...state.plan, ...calculateTodayPlan(emptyRecords(), '2026-10-29'), error: '读取失败' }
  const missing = open()
  expect(screen.getByRole('alert')).toHaveTextContent('读取失败')
  await user.click(screen.getByRole('button', { name: '重试' }))
  expect(state.plan.retry).toHaveBeenCalledOnce()
  expect(screen.getByText(/尚未完整导入/)).toBeVisible()
  expect(screen.getByRole('link', { name: '打开课本' })).toHaveAttribute('href', '/library/textbooks')
  missing.unmount()
  state.plan.error = undefined
  state.plan.position.complete = true
  open()
  // The card turns into the day after the main line: reading and listening, then the ladders, exams and shelf.
  const done = screen.getByRole('region', { name: '主线已学完' })
  expect(within(done).getByText('主线已学完')).toBeVisible()
  expect(within(done).getByRole('link', { name: '开始读' })).toHaveAttribute('href', '/library/cahiers')
  expect(within(done).getByRole('link', { name: '去盲听' })).toHaveAttribute('href', '/listening?mode=practice')
  expect(within(done).getByRole('link', { name: '阶梯任务' })).toHaveAttribute('href', '/tasks')
  expect(within(done).getByRole('link', { name: '考试样题' })).toHaveAttribute('href', '/exams')
  expect(within(done).getByRole('link', { name: '去书架' })).toHaveAttribute('href', '/library')
  expect(within(done).queryByRole('link', { name: '打开课本' })).not.toBeInTheDocument()
  // The same reading and listening are not offered twice on the page.
  expect(screen.queryByRole('navigation', { name: '今天还能做' })).not.toBeInTheDocument()
})

it('shows one line at a time without starting a learning task', async () => {
  const user = userEvent.setup()
  await openLines(user)
  await pick(user, '输入')
  await pick(user, '语言聚焦')
  expect(tab('输入')).toHaveAttribute('aria-selected', 'false')
  expect(tab('语言聚焦')).toHaveAttribute('aria-selected', 'true')
  expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
  await user.keyboard('{ArrowDown}')
  expect(tab('输出')).toHaveFocus()
  expect(tab('输出')).toHaveAttribute('aria-selected', 'true')
  expect(state.plan.startExtra).not.toHaveBeenCalled()
})

it('the finished session says in place how many words joined review from the queue itself, and which the daily limit moved on', () => {
  state.plan.tasks = state.plan.tasks.map((task) => ({ ...task, done: true }))
  const entry = (n: number, availableOn: string) => ({ at: '2026-10-29T08:00:00', wordId: `w${n}`, itemId: `w-w${n}`, availableOn, lemma: `mot${n}`, meaningZh: '', partOfSpeech: '', lookups: 2 })
  // Words looked up twice today in the words list do not count by themselves: only queued entries do.
  state.plan.records!.wordReviews = [entry(1, '2026-10-29'), entry(2, '2026-10-29'), entry(3, '2026-10-30')]
  open()
  expect(screen.getByRole('heading', { name: /今天这一局落印了/ })).toBeInTheDocument()
  expect(screen.getByText('2 个查过两次的词进了复习 · 1 个明天进复习')).toBeInTheDocument()
  // The settlement stands in the card's place; the four lines come back when asked for.
  expect(screen.queryByRole('tablist', { name: '四条线' })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '读一篇电影手册' })).toHaveAttribute('href', '/library/cahiers')
})
it('after a finished core session the settlement comes first and 加练一组 opens the extra lines', async () => {
  const user = userEvent.setup()
  state.plan.model!.extra = true
  state.plan.model!.core = { ...state.plan.model!.progress!, day: '2026-10-29', complete: true }
  open()
  expect(screen.queryByRole('tablist', { name: '四条线' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '加练一组' }))
  expect(screen.getByRole('tablist', { name: '四条线' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '看今天的结算' }))
  expect(screen.getByRole('heading', { name: /今天这一局落印了/ })).toBeInTheDocument()
})
it('three days away offers a warm-up in the existing conjugation drill and the way back to the lines', async () => {
  const user = userEvent.setup()
  state.plan.records!.reading.push({ at: '2026-10-25T10:00:00Z', sessionId: 'reading', kind: 'section', source: 'literature', lookups: 0, docId: 'invented', from: 0, to: 1, seconds: 60, words: 20 })
  open()
  expect(screen.getByRole('region', { name: /本本猪，好几天没来/ })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '先热身' })).toHaveAttribute('href', '/fluency?mode=conjugation&from=today')
  expect(screen.queryByRole('tablist', { name: '四条线' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '看四条线' }))
  expect(screen.getByRole('tablist', { name: '四条线' })).toBeInTheDocument()
})
it('今日复利 lists what the records hold and says so plainly when they hold nothing', async () => {
  const user = userEvent.setup()
  const view = open()
  expect(within(screen.getByRole('region', { name: '今日复利' })).getByText('还没有进入复习的词或改错句')).toBeInTheDocument()
  view.unmount()
  state.plan.records!.wordReviews = [{ at: '2026-10-29T08:00:00', wordId: 'w1', itemId: 'w-w1', availableOn: '2026-10-30', lemma: 'la fenêtre', meaningZh: '窗户', partOfSpeech: '名词', lookups: 2,
    sentence: { form: 'fenêtre', before: 'Elle ouvre la ', after: ' du salon.' } }]
  open()
  const zone = within(screen.getByRole('region', { name: '今日复利' }))
  expect(zone.getByText(/查过 2 次 · 明天进复习/)).toBeInTheDocument()
  // The word opens what is kept about it: its note and the sentence it was met in.
  await user.click(zone.getByRole('button', { name: 'la fenêtre' }))
  const card = within(screen.getByRole('dialog', { name: 'la fenêtre 的释义' }))
  expect(card.getByText('窗户')).toBeInTheDocument()
  expect(card.getByText('Elle ouvre la fenêtre du salon.')).toBeInTheDocument()
})

it('keeps 节奏, 今日复利 and 今天还能做 when the main line cannot be read, and reports the failure where the main line stands', async () => {
  const user = userEvent.setup()
  const records = emptyRecords()
  // What the provider gives when the catalogue fails: no plan, no records in it, and the reason.
  state.plan = { ...calculateTodayPlan(undefined, '2026-10-29', []), books: [], busy: false, error: '主线教材读取失败。', startExtra: vi.fn(), retry: vi.fn() }
  render(<MemoryRouter><RecordsContext.Provider value={{ records } as RecordsState}><TodayPage /></RecordsContext.Provider></MemoryRouter>)
  const card = within(screen.getByRole('region', { name: '核心一局' }))
  expect(card.getByRole('alert')).toHaveTextContent('主线教材读取失败。')
  await user.click(card.getByRole('button', { name: '重试' }))
  expect(state.plan.retry).toHaveBeenCalled()
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  expect(screen.getByRole('region', { name: '今日复利' })).toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: '今天还能做' })).toBeInTheDocument()
  expect(screen.getByRole('complementary', { name: '节奏与复利' })).toBeInTheDocument()
  expect(screen.queryByText('正在读取学习记录…')).not.toBeInTheDocument()
})

it('今日复利 names the grammar point of an old mistake answered right today when the bank shipped with the app holds the item', () => {
  const item = BANK[0], label = POINTS_BY_KEY.get(item.point)!.label
  const first = { answer: 'x', ms: 1000, kind: 'first' as const, sessionId: 'fixed' }
  state.plan.records!.attempts.push(
    { ...first, at: '2026-10-20T10:00:00', itemId: item.id, correct: false }, { ...first, at: `${state.plan.today}T10:00:00`, itemId: item.id, correct: true },
    // An item the bank does not hold is counted and not named.
    { ...first, at: '2026-10-20T10:00:00', itemId: 'unit-exercise', correct: false }, { ...first, at: `${state.plan.today}T10:00:00`, itemId: 'unit-exercise', correct: true })
  open()
  const row = screen.getByText(/2 道旧错题今天一次改对/)
  expect(within(screen.getByRole('region', { name: '今日复利' })).getByText('已改对')).toBeInTheDocument()
  expect(row).toHaveTextContent(`2 道旧错题今天一次改对 · ${label}`)
})

it('says the locked output shows unit input progress and its opening point, apart from this session’s share', async () => {
  const user = userEvent.setup()
  await openLines(user)
  // Authored unit 0: four pages and one track → 5 input items, output opens at 3.
  expect(tab('输出').querySelector('.v8-stop-progress')).toHaveTextContent('单元输入 0 / 5 到 3 开放')
  expect(tab('输入').querySelector('.v8-stop-progress')).toHaveTextContent(/^本局 0 \/ \d+$/)
  const output = await pick(user, '输出')
  expect(output.getByText('单元输入 0 / 5 · 到 3 开放')).toBeVisible()
  expect(output.getByText('输入做过一半后开放')).toBeVisible()
  expect(output.getByRole('link', { name: '继续输入' })).toBeVisible()
})
it('does not repeat the output title under the heading', async () => {
  const user = userEvent.setup()
  Object.assign(state.plan.tasks[2], { title: 'Bienvenue ! · 写作', description: '写 40 词 · Bienvenue ! · 写作' })
  await openLines(user)
  const output = await pick(user, '输出')
  expect(output.getByRole('heading', { name: 'Bienvenue ! · 写作' })).toBeVisible()
  expect(output.getByText('写 40 词', { exact: true })).toBeVisible()
  expect(screen.getByRole('tabpanel').textContent?.split('Bienvenue !').length).toBe(2)
})
it('shows a focus line without exercises as not applicable, not as done or to do', async () => {
  const user = userEvent.setup()
  const current = state.plan.model!.current!
  current.steps = current.steps.map((step) => step.id === 'focus' ? { ...step, status: 'not-applicable' as const } : step)
  Object.assign(state.plan.tasks[1], { kind: 'focus-complete', description: '本单元尚无可用练习，语言聚焦不适用。', available: false })
  await openLines(user)
  expect(tab('语言聚焦')).toHaveTextContent('不适用')
  expect(tab('语言聚焦')).not.toHaveTextContent('已完成')
  expect(tab('语言聚焦')).toHaveAttribute('data-state', 'na')
  const focus = await pick(user, '语言聚焦')
  expect(focus.getByText('本单元尚无可用练习，语言聚焦不适用。')).toBeVisible()
  expect(focus.queryByRole('button', { name: '开始' })).not.toBeInTheDocument()
})

it('shows the day’s radio episode from the preview, without asking for the pick that records it', async () => {
  vi.mocked(listeningApi.preview).mockResolvedValue({ source: { id: 'radio', name: 'Radio inventée', minutes: 0 }, episode: { id: 'e1', title: 'Une émission inventée', pageUrl: '', audioUrl: '', publishedAt: '', duration: '04:10' } })
  open()
  const row = await screen.findByRole('link', { name: /Une émission inventée/ })
  expect(row).toHaveTextContent('电台')
  expect(row).toHaveTextContent('Radio inventée · 04:10')
  expect(row).toHaveAttribute('href', '/listening?mode=practice')
  expect(listeningApi.next).not.toHaveBeenCalled()
})

it('今日复利 keeps a way in for every due review once 语言聚焦 is done, and names the day a word joins review', async () => {
  const user = userEvent.setup()
  const focus = state.plan.tasks.find((task) => task.line === 'focus')!
  focus.done = true
  state.plan.dueReviews = { grammar: 3, chunks: 2 }
  state.plan.records!.writing.push({ kind: 'piece', mode: 'daily', at: '2026-10-20T12:00:00Z', sessionId: 'w', sujetId: 'authored', text: 'Hier je suis aller au marché.', words: 6, seconds: 60, provider: 'deepseek',
    corrections: [{ original: 'aller', corrected: 'allé', type: 'accord', explanationZh: '', accepted: true }],
    structure: { problematique: false, arguments: 0, exemples: false, connecteurs: [], conclusion: false, adviceZh: '' } })
  state.plan.records!.wordReviews = [{ at: '2026-10-29T08:00:00', wordId: 'w1', itemId: 'w-w1', availableOn: '2026-11-02', lemma: 'la fenêtre', meaningZh: '窗户', partOfSpeech: '名词', lookups: 2 }]
  open()
  const zone = within(screen.getByRole('region', { name: '今日复利' }))
  expect(zone.getByRole('link', { name: '去改' })).toHaveAttribute('href', '/session?mode=today')
  expect(zone.getByText(/到期复习 · 语法 3 题 · 语块 2 个/)).toBeInTheDocument()
  expect(zone.getByRole('link', { name: '复习语法' })).toHaveAttribute('href', '/session?mode=today')
  expect(zone.getByRole('link', { name: '复习语块' })).toHaveAttribute('href', '/fluency?mode=chunks&due=1&from=today')
  await user.click(zone.getByRole('button', { name: 'la fenêtre' }))
  expect(within(screen.getByRole('dialog', { name: 'la fenêtre 的释义' })).getByText(/11 月 2 日进复习/)).toBeInTheDocument()
})

it('the first day, with nothing studied yet, shows where the main line starts and the steps of its first round; the four lines are one click behind', async () => {
  const user = userEvent.setup()
  open()
  const card = within(screen.getByRole('region', { name: '第一天' }))
  const unit = state.plan.model!.current!
  expect(card.getByRole('heading', { name: `从 ${unit.level} 第一单元开始` })).toBeInTheDocument()
  expect(card.getByText(`Unité ${unit.unit} · ${unit.title}`)).toBeInTheDocument()
  // The steps are the round's own lines, each with what the round holds of it; 流利度 is not one of the three.
  const steps = within(card.getByRole('list', { name: '第一局的步骤' })).getAllByRole('listitem')
  const lines = state.plan.tasks.filter((task) => ['input', 'focus', 'output'].includes(task.line))
  expect(steps).toHaveLength(lines.length)
  expect(steps[0]).toHaveTextContent(lines[0].media.length > 0 ? '先听一段' : '先读几页')
  expect(steps[1]).toHaveTextContent(`练几道本单元 ${lines[1].itemIds.length} 题`)
  expect(card.getAllByRole('button', { name: '开始' })).toHaveLength(1)
  expect(card.getByRole('button', { name: '开始' })).toHaveClass('primary')
  expect(screen.queryByRole('tablist', { name: '四条线' })).not.toBeInTheDocument()
  // 本本猪 waits, and 今日复利 says it holds nothing yet.
  expect(screen.getByRole('region', { name: /本本猪/ })).toHaveAttribute('data-mood', 'waiting')
  expect(within(screen.getByRole('region', { name: '今日复利' })).getByText('还没有进入复习的词或改错句')).toBeInTheDocument()
  await user.click(card.getByRole('button', { name: '看四条线' }))
  expect(screen.getByRole('tablist', { name: '四条线' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: '第一天' })).not.toBeInTheDocument()
})
it('the first day’s 开始 opens the round’s first line, and one record of study ends the first day', async () => {
  const user = userEvent.setup()
  const first = open()
  await user.click(within(screen.getByRole('region', { name: '第一天' })).getByRole('button', { name: '开始' }))
  expect(screen.getByRole('heading', { name: '目标页面' })).toBeInTheDocument()
  first.unmount()
  state.plan.records!.reading.push({ at: '2026-10-29T08:00:00Z', sessionId: 'reading', kind: 'section', source: 'literature', lookups: 0, docId: 'invented', from: 0, to: 1, seconds: 60, words: 20 })
  open()
  expect(screen.queryByRole('region', { name: '第一天' })).not.toBeInTheDocument()
  expect(screen.getByRole('tablist', { name: '四条线' })).toBeInTheDocument()
})
