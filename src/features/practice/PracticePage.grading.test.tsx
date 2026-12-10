import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import type { ExerciseSet } from '@/types/domain'
const review = vi.hoisted(() => vi.fn())
const status = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api: { aiStatus: status, reviewExerciseAnswer: review } }))
import { db } from '@/db/db'
import { PracticePage } from './PracticePage'
import { flushPracticeDraftWrites } from '@/lib/practicePersistence'
import { buildPracticeLearnerContext } from '@/lib/adaptivePractice'
import { generateLocalExercise } from '@/lib/localPractice'
import { studyUnitById } from '@/legacy/studyCatalog'
import * as practicePersistence from '@/lib/practicePersistence'
import { practiceGenerationManager } from '@/lib/practiceGeneration'
import longReadingQuestions from '../../../tests/fixtures/longPracticeReading.json'

const mount = () => render(<MemoryRouter initialEntries={['/practice/grammar-week-3?week=3&task=task-w3-grammar']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
const fixture = async () => {
  status.mockResolvedValue({ configured: true, reachable: true, answerReviewEnabled: true })
  await db.tasks.add({ id: 'task-w3-grammar', weekId: 3, category: 'grammar', title: '任务', required: true, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-05', status: 'planned', updatedAt: new Date().toISOString() })
  const unit = studyUnitById('grammar-week-3')!
  const context = await buildPracticeLearnerContext(unit, 15, db, { questionCount: 6 })
  const generated = generateLocalExercise(unit, context)
  const set: ExerciseSet = { ...generated, id: 'grade-set', unitId: unit.id, taskId: 'task-w3-grammar', level: 'A1', generator: 'local', reviewModel: 'deepseek-v4-pro', createdAt: new Date().toISOString() }
  set.questions[0] = { ...set.questions[0], type: 'rewrite', prompt: 'Présentez votre profession.', answer: 'Je suis professeur.', acceptableAnswers: [], options: [] }
  await db.exerciseSets.add(set)
  return set
}
const submit = async (answer: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: answer } })
  const button = await screen.findByRole('button', { name: '提交答案' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}
const pending = async () => { await submit('Je suis enseignante.'); await screen.findByText('这份答案尚未核对') }
afterEach(async () => {
  vi.useRealTimers(); cleanup(); await flushPracticeDraftWrites().catch(() => undefined); vi.restoreAllMocks(); review.mockReset(); status.mockReset(); sessionStorage.clear()
  await Promise.all([db.exerciseSets.clear(), db.exerciseAttempts.clear(), db.tasks.clear(), db.sessions.clear(), db.errors.clear(), db.errorRetests.clear(), db.settings.clear(), db.preferences.clear(), db.skillStates.clear(), db.evidenceEvents.clear()])
})

it.each(longReadingQuestions)('keeps the complete real long prompt and submitted answer together for $id without changing grading data', async (sample) => {
  const set = await fixture()
  set.questions[0] = sample as ExerciseSet['questions'][number]
  await db.exerciseSets.put(set)
  mount()
  await screen.findByText('题目 1 / 6')
  const prompt = screen.getByRole('region', { name: '完整题目' })
  expect(prompt.querySelector('h2')?.textContent).toBe(sample.prompt)
  expect(screen.queryByRole('button', { name: '题目下一段' })).not.toBeInTheDocument()
  await submit(sample.answer)
  await screen.findByText('正确', { exact: true })
  expect(prompt.querySelector('h2')?.textContent).toBe(sample.prompt)
  expect(document.querySelector('.practice-submitted-answer p')?.textContent).toBe(sample.answer)
  expect(screen.queryByRole('button', { name: '你的答案下一段' })).not.toBeInTheDocument()
  expect((await db.exerciseSets.get(set.id))?.questions[0]).toEqual(sample)
  expect(review).not.toHaveBeenCalled()
})

it('requires explicit confirmation to end a group, while cancel and Escape preserve submitted records and the current draft', async () => {
  const set = await fixture()
  set.questions[1] = { ...set.questions[0], id: 'another-rewrite' }
  await db.exerciseSets.put(set)
  mount(); await screen.findByText('题目 1 / 6')
  await submit(set.questions[0].answer); await screen.findByText('正确', { exact: true })
  fireEvent.click(screen.getByRole('button', { name: '下一题' }))
  await screen.findByText('题目 2 / 6')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mon brouillon non soumis.' } })
  await waitFor(async () => expect((await db.exerciseSets.get(set.id))?.draft?.answer).toBe('Mon brouillon non soumis.'))
  fireEvent.click(screen.getByRole('button', { name: '结束本组并重新选题' }))
  const dialog = await screen.findByRole('dialog', { name: '结束本组练习？' })
  expect(dialog).toHaveTextContent('已提交的作答记录会保留')
  expect(dialog).toHaveTextContent('未提交草稿将清除')
  const cancel = screen.getByRole('button', { name: '取消，继续本组' })
  expect(cancel).toHaveFocus()
  expect((await db.exerciseSets.get(set.id))?.practiceState).toBe('active')
  fireEvent.click(cancel)
  expect(screen.getByRole('textbox')).toHaveValue('Mon brouillon non soumis.')
  fireEvent.click(screen.getByRole('button', { name: '结束本组并重新选题' }))
  fireEvent.keyDown(screen.getByRole('button', { name: '取消，继续本组' }), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect((await db.exerciseSets.get(set.id))?.draft?.answer).toBe('Mon brouillon non soumis.')
  const submitted = await db.exerciseAttempts.toArray()
  expect(submitted).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '结束本组并重新选题' }))
  fireEvent.click(screen.getByRole('button', { name: '确认结束并重新选题' }))
  await waitFor(async () => expect((await db.exerciseSets.get(set.id))?.practiceState).toBe('dismissed'))
  expect((await db.exerciseSets.get(set.id))?.draft).toBeUndefined()
  expect(await db.exerciseAttempts.toArray()).toEqual(submitted)
})

it('saves and returns to the course without ending the group, then resumes the unsubmitted answer', async () => {
  const set = await fixture()
  const practiceRoute = '/practice/grammar-week-3?week=3&task=task-w3-grammar'
  render(<MemoryRouter initialEntries={[practiceRoute]}><Routes>
    <Route path="/practice/:unitId" element={<PracticePage />} />
    <Route path="/units/grammar-week-3" element={<Link to={practiceRoute}>继续本组</Link>} />
  </Routes></MemoryRouter>)
  await screen.findByText('题目 1 / 6')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Je garde cette réponse.' } })
  fireEvent.click(screen.getByRole('button', { name: '保存并返回本课' }))
  fireEvent.click(await screen.findByRole('link', { name: '继续本组' }))
  await screen.findByText('题目 1 / 6')
  expect(screen.getByRole('textbox')).toHaveValue('Je garde cette réponse.')
  expect((await db.exerciseSets.get(set.id))?.practiceState).toBe('active')
  expect(await db.exerciseAttempts.count()).toBe(0)
})

it.each(['generation', 'draft'] as const)('provides an in-place retry after %s recovery fails without replacing the saved set', async (stage) => {
  const set = await fixture()
  const load = stage === 'generation'
    ? vi.spyOn(practiceGenerationManager(), 'load').mockRejectedValueOnce(new Error('temporary read failure'))
    : vi.spyOn(practicePersistence, 'restorePracticeProgress').mockRejectedValueOnce(new Error('temporary read failure'))
  mount()
  expect(await screen.findByRole('heading', { name: '未能恢复本课练习' })).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('保留')
  expect(screen.getByRole('link', { name: '返回本课' })).toHaveAttribute('href', '/units/grammar-week-3')
  fireEvent.click(screen.getByRole('button', { name: '重新读取续练进度' }))
  expect(await screen.findByText('题目 1 / 6')).toBeVisible()
  expect(load).toHaveBeenCalledTimes(2)
  expect(await db.exerciseSets.count()).toBe(1)
  expect((await db.exerciseSets.get(set.id))?.questions).toEqual(set.questions)
  expect(review).not.toHaveBeenCalled()
})
it('keeps a variant pending, continues all other questions, restores without sessionStorage and completes only after explicit review', async () => {
  const set = await fixture()
  const currentTask = (await db.tasks.get('task-w3-grammar'))!
  await db.tasks.bulkAdd([
    { ...currentTask, id: 'task-w3-input', category: 'input', title: '本课听读' },
    { ...currentTask, id: 'task-w1-grammar', weekId: 1, title: '其他课程的未完成任务' },
  ])
  const view = mount(); await screen.findByText('题目 1 / 6'); await pending()
  expect(review).not.toHaveBeenCalled(); expect(await db.exerciseAttempts.count()).toBe(0); expect(await db.errors.count()).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: '暂存，继续答题' }))
  for (const [index, question] of set.questions.entries()) {
    if (!index) continue
    await screen.findByText(`题目 ${index + 1} / 6`)
    if (question.type === 'multiple-choice') {
      fireEvent.click(screen.getByRole('radio', { name: question.answer }))
      fireEvent.click(screen.getByRole('button', { name: '提交答案' }))
    } else await submit(question.answer)
    await screen.findByText('正确', { exact: true })
    fireEvent.click(screen.getByRole('button', { name: index === 5 ? '查看结果' : '下一题' }))
  }
  await screen.findByRole('heading', { name: '作答已暂存，还有 1 题待核对' })
  expect(screen.queryByRole('link', { name: '开始本课听读' })).not.toBeInTheDocument()
  expect(await db.exerciseAttempts.count()).toBe(5)
  expect((await db.tasks.get('task-w3-grammar'))?.status).not.toBe('completed')
  view.unmount(); await flushPracticeDraftWrites(); sessionStorage.clear(); db.close(); await db.open()
  mount(); await screen.findByRole('heading', { name: '作答已暂存，还有 1 题待核对' })
  fireEvent.click(screen.getByRole('button', { name: '回到待核对题' })); await screen.findByText('这份答案尚未核对')
  expect(screen.getByText('Je suis enseignante.')).toBeVisible()
  expect(screen.getByRole('button', { name: '查看暂存结果' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '暂存，继续答题' })).not.toBeInTheDocument()
  expect(review).not.toHaveBeenCalled()
  review.mockResolvedValue({ model: 'deepseek-v4-pro', data: { verdict: 'correct', explanation: '这份答案符合本题要求。', correction: null } })
  const reviewButton = screen.getByRole('button', { name: '用 Codex 核对' }); await waitFor(() => expect(reviewButton).toBeEnabled()); fireEvent.click(reviewButton)
  await screen.findByText('正确', { exact: true })
  expect(review.mock.calls[0][0]).toMatchObject({ questionId: set.questions[0].id, userAnswer: 'Je suis enseignante.' })
  expect(review.mock.calls[0][1]).toBe('deepseek-v4-pro')
  const attempt = await db.exerciseAttempts.where('questionId').equals(set.questions[0].id).first()
  expect(attempt).toMatchObject({ correct: true, grading: { method: 'codex', userAnswer: 'Je suis enseignante.', model: 'deepseek-v4-pro' } })
  fireEvent.click(screen.getByRole('button', { name: '查看结果' }))
  await screen.findByRole('heading', { name: '本次课程任务已完成' })
  expect(await db.exerciseAttempts.count()).toBe(6); expect(await db.errors.count()).toBe(0)
  expect((await db.exerciseSets.get(set.id))?.practiceState).toBe('completed')
  expect(await screen.findByRole('link', { name: '开始本课听读' })).toHaveAttribute('href', '/listening/lesson/3?week=3&task=task-w3-input')
  expect(screen.getByRole('link', { name: '开始本课听读' })).toHaveClass('primary')
  expect(screen.getByRole('button', { name: '再练一组' })).toHaveClass('ghost')
  expect((await db.tasks.get('task-w3-input'))?.status).toBe('planned')
  await act(async () => { await db.tasks.update('task-w3-input', { status: 'completed' }) })
  expect(await screen.findByRole('link', { name: '查看本课完成记录' })).toHaveAttribute('href', '/curriculum/3')
  expect(screen.queryByRole('link', { name: '开始本课听读' })).not.toBeInTheDocument()
})
it('offers the next course activity after unbound extra practice without rewriting the completed task', async () => {
  const set = await fixture()
  const completedTask = { ...(await db.tasks.get('task-w3-grammar'))!, status: 'completed' as const, actualMinutes: 11 }
  await db.tasks.put(completedTask)
  await db.tasks.add({ ...completedTask, id: 'task-w3-input', category: 'input', status: 'planned', actualMinutes: 0 })
  await db.exerciseSets.put({ ...set, taskId: undefined })
  mount()
  for (const [index, question] of set.questions.entries()) {
    await screen.findByText(`题目 ${index + 1} / 6`)
    if (question.type === 'multiple-choice') {
      fireEvent.click(screen.getByRole('radio', { name: question.answer }))
      const button = screen.getByRole('button', { name: '提交答案' })
      await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button)
    } else await submit(question.answer)
    await screen.findByText('正确', { exact: true })
    fireEvent.click(screen.getByRole('button', { name: index === 5 ? '查看结果' : '下一题' }))
  }
  await screen.findByRole('heading', { name: '本次练习已完成' })
  expect(await screen.findByRole('link', { name: '开始本课听读' })).toHaveAttribute('href', '/listening/lesson/3?week=3&task=task-w3-input')
  expect(await db.tasks.get(completedTask.id)).toEqual(completedTask)
  expect(review).not.toHaveBeenCalled()
})

it('keeps uncertain and failed reviews pending, aborts on edit, and ignores a late old-answer verdict', async () => {
  await fixture(); mount(); await screen.findByText('题目 1 / 6'); await pending()
  review.mockResolvedValueOnce({ model: 'deepseek-v4-pro', data: { verdict: 'uncertain', explanation: '不能确定', correction: null } })
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' })); await screen.findByText(/暂时无法确定这份答案/)
  review.mockRejectedValueOnce(Object.assign(new Error('核对超时，答案保留。'), { name: 'TimeoutError' }))
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' })); await screen.findByText('核对超时，答案保留。')
  let resolve!: (value: unknown) => void
  review.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' }))
  await waitFor(() => expect(review).toHaveBeenCalledTimes(3))
  const signal = (review.mock.calls[2][2] as { signal: AbortSignal }).signal
  fireEvent.click(screen.getByRole('button', { name: '修改这份答案' }))
  expect(signal.aborted).toBe(true)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Je suis avocate.' } })
  await act(async () => { resolve({ model: 'deepseek-v4-pro', data: { verdict: 'incorrect', explanation: '这份答案需要修正。', correction: 'Je suis professeur.' } }); await Promise.resolve() })
  expect(screen.getByRole('textbox')).toHaveValue('Je suis avocate.')
  expect(screen.queryByText('需要修正', { exact: true })).not.toBeInTheDocument()
  expect(await db.exerciseAttempts.count()).toBe(0); expect(await db.errors.count()).toBe(0)
})
it('keeps local unmatched fill answers ungraded when the service lacks the capability', async () => {
  const set = await fixture(); set.questions[0].type = 'fill-blank'; await db.exerciseSets.put(set)
  status.mockResolvedValue({ configured: true, reachable: true }); mount(); await screen.findByText('题目 1 / 6'); await pending()
  expect(screen.queryByRole('button', { name: '用 Codex 核对' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '暂存，继续答题' })); await screen.findByText('题目 2 / 6')
  expect(await db.exerciseAttempts.count()).toBe(0); expect(review).not.toHaveBeenCalled()
})
it('records a confirmed error once and offers its correction as one reference expression', async () => {
  await fixture(); mount(); await screen.findByText('题目 1 / 6'); await pending()
  review.mockResolvedValue({ model: 'deepseek-v4-pro', data: { verdict: 'incorrect', explanation: '这份答案需要修正。', correction: 'Je suis professeur.' } })
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' })); fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' }))
  await screen.findByText('需要修正', { exact: true }); expect(screen.getByText(/一种参考表达/)).toBeVisible()
  expect(review).toHaveBeenCalledTimes(1); expect(await db.exerciseAttempts.count()).toBe(1); expect(await db.errors.count()).toBe(1)
  expect((await db.errors.toArray())[0]).toMatchObject({ correction: 'Je suis professeur.', rule: '这份答案需要修正。' })
})
it('retains a received review on transaction failure and retries saving without another external request', async () => {
  await fixture(); mount(); await screen.findByText('题目 1 / 6'); await pending()
  review.mockResolvedValue({ model: 'deepseek-v4-pro', data: { verdict: 'correct', explanation: '这份答案符合本题要求。', correction: null } })
  vi.spyOn(db.exerciseAttempts, 'add').mockRejectedValueOnce(new Error('存储暂时不可用'))
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' }))
  const retry = await screen.findByRole('button', { name: '重试保存核对结果' })
  await waitFor(() => expect(retry).toBeEnabled())
  expect(await db.exerciseAttempts.count()).toBe(0)
  expect((await db.tasks.get('task-w3-grammar'))?.status).not.toBe('completed')
  fireEvent.click(retry); await screen.findByText('正确', { exact: true })
  expect(review).toHaveBeenCalledTimes(1); expect(await db.exerciseAttempts.count()).toBe(1)
})
it('locks repeated Enter submits and rapid advance clicks before asynchronous evidence commits', async () => {
  const set = await fixture(); set.questions[0] = { ...set.questions[0], type: 'fill-blank', answer: 'suis' }; await db.exerciseSets.put(set)
  mount(); await screen.findByText('题目 1 / 6')
  const editor = screen.getByRole('textbox'); fireEvent.change(editor, { target: { value: 'suis' } })
  await screen.findByRole('button', { name: '提交答案' })
  fireEvent.keyDown(editor, { key: 'Enter' }); fireEvent.keyDown(editor, { key: 'Enter' })
  const next = await screen.findByRole('button', { name: '下一题' }); fireEvent.click(next); fireEvent.click(next)
  await screen.findByText('题目 2 / 6'); expect(await db.exerciseAttempts.count()).toBe(1)
  expect(review).not.toHaveBeenCalled()
})
it('does not leave a pending summary until its explicit save succeeds', async () => {
  const set = await fixture()
  await db.exerciseSets.update(set.id, { questions: [set.questions[0]] })
  mount(); await screen.findByText('题目 1 / 1'); await pending()
  fireEvent.click(screen.getByRole('button', { name: '查看暂存结果' }))
  await screen.findByRole('heading', { name: '作答已暂存，还有 1 题待核对' })
  await flushPracticeDraftWrites()
  const update = vi.spyOn(db.exerciseSets, 'update').mockRejectedValueOnce(new Error('本机保存失败'))
  fireEvent.click(screen.getByRole('button', { name: '保存并返回单元' }))
  await screen.findByText('本机保存失败')
  expect(screen.getByRole('heading', { name: '作答已暂存，还有 1 题待核对' })).toBeVisible()
  update.mockRestore(); fireEvent.click(screen.getByRole('button', { name: '保存并返回单元' }))
  await waitFor(() => expect(screen.queryByRole('heading', { name: '作答已暂存，还有 1 题待核对' })).not.toBeInTheDocument())
  expect((await db.exerciseSets.get(set.id))?.draft).toMatchObject({ version: 2, summary: true, responses: { [set.questions[0].id]: { status: 'pending', answer: 'Je suis enseignante.' } } })
})
it('materializes a reviewed fill correction once using only the corrected blank', async () => {
  const set = await fixture(); set.questions[0] = { ...set.questions[0], type: 'fill-blank', prompt: 'Elle ___ partie hier.', answer: 'est' }; await db.exerciseSets.put(set)
  mount(); await screen.findByText('题目 1 / 6'); await submit('a'); await screen.findByText('这份答案尚未核对')
  review.mockResolvedValue({ model: 'deepseek-v4-pro', data: { verdict: 'incorrect', explanation: '这份答案需要修正。', correction: 'est' } })
  fireEvent.click(screen.getByRole('button', { name: '用 Codex 核对' })); await screen.findByText('需要修正', { exact: true })
  expect((await db.errors.toArray())[0]).toMatchObject({ original: 'Elle a partie hier.', correction: 'Elle est partie hier.' })
})
it('does not write diagnostic placement when any answer remains pending', async () => {
  status.mockResolvedValue({ configured: false, reachable: false })
  const unit = studyUnitById('grammar-week-1')!
  const generated = generateLocalExercise(unit, await buildPracticeLearnerContext(unit, 15, db, { questionCount: 8 }))
  const set: ExerciseSet = { ...generated, id: 'diagnostic-pending', unitId: unit.id, taskId: 'task-w1-grammar', level: 'A1', generator: 'local', createdAt: new Date().toISOString() }
  set.questions[0] = { ...set.questions[0], type: 'rewrite', prompt: 'Présentez votre profession.', answer: 'Je suis professeur.', acceptableAnswers: [], options: [] }
  await db.exerciseSets.add(set)
  await db.tasks.add({ id: 'task-w1-grammar', weekId: 1, category: 'grammar', title: '起点提示', required: false, plannedMinutes: 20, actualMinutes: 0, scheduledDate: '2026-09-05', status: 'planned', updatedAt: new Date().toISOString() })
  render(<MemoryRouter initialEntries={['/practice/grammar-week-1?week=1&task=task-w1-grammar']}><Routes><Route path="/practice/:unitId" element={<PracticePage />} /></Routes></MemoryRouter>)
  await screen.findByText('题目 1 / 8'); await pending(); fireEvent.click(screen.getByRole('button', { name: '暂存，继续答题' }))
  for (const [index, question] of set.questions.entries()) {
    if (!index) continue
    await screen.findByText(`题目 ${index + 1} / 8`)
    if (question.type === 'multiple-choice') {
      fireEvent.click(screen.getByRole('radio', { name: question.answer })); fireEvent.click(screen.getByRole('button', { name: '提交答案' }))
    } else await submit(question.answer)
    await screen.findByText('正确', { exact: true }); fireEvent.click(screen.getByRole('button', { name: index === 7 ? '查看结果' : '下一题' }))
  }
  await screen.findByRole('heading', { name: '作答已暂存，还有 1 题待核对' })
  expect(await db.settings.count()).toBe(0)
  expect((await db.tasks.get('task-w1-grammar'))?.status).not.toBe('completed')
  expect(await db.errors.count()).toBe(0); expect(await db.exerciseAttempts.count()).toBe(7)
})
it('keeps elapsed practice time across the pending summary, returning to its answer and reopening', async () => {
  const set = await fixture(); await db.exerciseSets.update(set.id, { questions: [set.questions[0]] })
  const view = mount(); await screen.findByText('题目 1 / 1'); await pending()
  // Advance a real activity tick before entering the pending summary.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1100)) })
  fireEvent.click(screen.getByRole('button', { name: '查看暂存结果' })); await screen.findByRole('heading', { name: '作答已暂存，还有 1 题待核对' })
  await flushPracticeDraftWrites()
  const before = (await db.exerciseSets.get(set.id))!.draft!.elapsedSeconds
  expect(before).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: '回到待核对题' })); await screen.findByText('这份答案尚未核对')
  await flushPracticeDraftWrites(); expect((await db.exerciseSets.get(set.id))!.draft!.elapsedSeconds).toBeGreaterThanOrEqual(before)
  view.unmount(); await flushPracticeDraftWrites(); sessionStorage.clear(); mount(); await screen.findByText('这份答案尚未核对')
  await flushPracticeDraftWrites(); expect((await db.exerciseSets.get(set.id))!.draft!.elapsedSeconds).toBeGreaterThanOrEqual(before)
})
