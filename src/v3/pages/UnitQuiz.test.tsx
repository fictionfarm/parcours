import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionPage } from './Session'
import { RecordsContext } from '../learn/recordsContext'
import { TodayPlanContext, calculateTodayPlan } from '../learn/useTodayPlan'
import { quizAnswers, quizAt, quizFixture, quizItems, quizStart } from '../../learn/unitQuizFixture'
import { registerUnitExerciseSource, unitExerciseSet } from '../../learn/unitExercises.mjs'
import { quizProgress } from '../../learn/unitQuiz.mjs'
import { mainlineApi } from '../api'
import type { Attempt } from '../learn/types'
import { UnitSteps } from '../textbook/UnitSteps'
import { StepProvider } from '../shell/StepProvider'
import { StepContext } from '../shell/stepContext'

/** The question counter is in the toolbar (useLearningStep), not on the page; this stands in for it. */
const stepText = <StepContext.Consumer>{({ step }) => step ? <p data-testid="step">{step.title} · {step.progress}</p> : null}</StepContext.Consumer>

const removes: (() => void)[] = []
afterEach(() => { cleanup(); removes.splice(0).forEach((remove) => remove()); vi.restoreAllMocks() })
function open({ answered = 0, correct = 0, failAnswer = false, failFinish = false, total = 20, showSteps = false, at = '/session?source=quiz&book=latelier-a1&unit=0' } = {}) {
  const items = quizItems(72)
  removes.push(registerUnitExerciseSource('ui-quiz', () => items))
  const fixture = quizFixture(unitExerciseSet('latelier-a1', '0', 'A1')), start = quizStart(items.slice(0, total))
  if (total >= 5) fixture.records.mainline!.push(start)
  else fixture.records.flags = fixture.items.slice(total).map((i) => ({ itemId: i.id, at: quizAt, answer: 'faux' }))
  fixture.records.attempts.push(...quizAnswers(start, correct).slice(0, answered))
  let latest = fixture.records
  const startCall = vi.spyOn(mainlineApi, 'quizStart').mockResolvedValue(start)
  const finishCall = vi.spyOn(mainlineApi, 'quizFinish').mockImplementation(() => {
    if (failFinish) { failFinish = false; return Promise.reject(new Error('结果暂时不能保存')) }
    const result = quizProgress(start, latest)
    if (!result.complete) return Promise.reject(new Error('作答尚未保存完整'))
    return Promise.resolve({ type: 'quiz-finished' as const, activityId: start.activityId, sessionId: start.sessionId, sourceRef: start.sourceRef, at: quizAt, correct: result.correct, total: result.total, passed: result.passed })
  })
  const attemptCall = vi.fn<(attempt: Omit<Attempt, 'at'>) => Promise<void>>()
  function Wrapper() {
    const [records, setRecords] = useState(fixture.records)
    latest = records
    attemptCall.mockImplementation((attempt) => {
      if (failAnswer) { failAnswer = false; return Promise.reject(new Error('作答暂时不能保存')) }
      setRecords((records) => ({ ...records, attempts: [...records.attempts, { ...attempt, at: quizAt }] }))
      return Promise.resolve()
    })
    return <RecordsContext.Provider value={{ records, recordMaterialAttempt: vi.fn(), recordAttempt: attemptCall, reload: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn() }}>
      <TodayPlanContext.Provider value={{ ...calculateTodayPlan(records, '2026-10-29', [fixture.book]), books: [fixture.book] }}>
        {showSteps ? <UnitSteps book={fixture.book} unit={fixture.book.units[0]} /> : <StepProvider>{stepText}<SessionPage /></StepProvider>}
      </TodayPlanContext.Provider>
    </RecordsContext.Provider>
  }
  render(<MemoryRouter initialEntries={[at]}><Wrapper /></MemoryRouter>)
  return { start, startCall, finishCall, attemptCall }
}
it('resumes at the next frozen question, hides the key, and saves quiz attribution without a retry queue', async () => {
  const { start, startCall, attemptCall } = open({ answered: 5, correct: 3 })
  expect(await screen.findByTestId('step')).toHaveTextContent('单元测验 · 第 6 / 20 题')
  expect(startCall).not.toHaveBeenCalled()
  expect(document.querySelector('.feedback3')).toBeNull()
  expect(document.body.textContent).not.toContain('calme')
  fireEvent.change(screen.getByRole('textbox', { name: '填空' }), { target: { value: 'faux' } })
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toBeEnabled())
  expect(attemptCall).toHaveBeenCalledWith(expect.objectContaining({ activityId: start.activityId, unitRef: start.sourceRef, itemId: start.itemIds[5], kind: 'first', correct: false }))
  expect(screen.queryByText('这题会在这一组最后再出现一次。')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '下一题' }))
  expect(screen.getByTestId('step')).toHaveTextContent('第 7 / 20 题')
})
it('uses the frozen six-item total in the question counter and result', async () => {
  open({ total: 6, answered: 5, correct: 4 })
  expect(await screen.findByTestId('step')).toHaveTextContent('第 6 / 6 题')
  const field = screen.getByRole('textbox', { name: '填空' })
  fireEvent.change(field, { target: { value: 'calme' } }); fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('button', { name: '看小结' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '看小结' }))
  expect(await screen.findByRole('heading', { name: '单元测验 · 已通过' })).toBeVisible()
  expect(screen.getByText('5 / 6')).toBeVisible()
  expect(document.querySelectorAll('.missed3 li')).toHaveLength(1)
})
it('a step opened from 书架 › 课本 is marked so, and the quiz goes back to the book’s contents', async () => {
  open({ showSteps: true })
  const steps = screen.getAllByRole('link').filter((element) => !element.classList.contains('btn3'))
  expect(steps.map((link) => link.textContent)).toContain('单元测验')
  for (const link of steps) {
    const params = new URLSearchParams(link.getAttribute('href')!.split('?')[1])
    expect(params.get('from')).toBe('shelf')
    expect(params.get('back')).toBe('/library/textbooks/latelier-a1')
  }
  cleanup(); removes.splice(0).forEach((remove) => remove())
  open({ total: 6, answered: 5, correct: 4, at: '/session?source=quiz&book=latelier-a1&unit=0&from=shelf&back=%2Flibrary%2Ftextbooks%2Flatelier-a1' })
  const field = await screen.findByRole('textbox', { name: '填空' })
  fireEvent.change(field, { target: { value: 'calme' } }); fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('button', { name: '看小结' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '看小结' }))
  expect(await screen.findByRole('link', { name: '回到目录' })).toHaveAttribute('href', '/library/textbooks/latelier-a1')
})
it('labels the three-item unit not applicable without an enabled quiz link', () => {
  open({ total: 3, showSteps: true })
  expect(screen.getByText('本单元题目不足 5 道，不设测验')).toBeVisible()
  expect(screen.getByText('单元测验').closest('li')).toHaveTextContent('不适用')
  expect(screen.queryByRole('link', { name: '单元测验' })).toBeNull()
})
it('does not request quiz-start when directly visiting a not-applicable unit', async () => {
  const { startCall } = open({ total: 3 })
  expect(await screen.findByRole('heading', { name: '单元测验 · 不适用' })).toBeVisible()
  expect(screen.getByText('本单元题目不足 5 道，不设测验')).toBeVisible()
  expect(startCall).not.toHaveBeenCalled()
})
it('does not finish before the final answer persists; retries save and result errors without changing the first answer', async () => {
  const { attemptCall, finishCall } = open({ answered: 19, correct: 15, failAnswer: true, failFinish: true })
  const field = await screen.findByRole('textbox', { name: '填空' })
  fireEvent.change(field, { target: { value: 'faux' } }); fireEvent.keyDown(field, { key: 'Enter' })
  expect(await screen.findByRole('alert')).toHaveTextContent('作答暂时不能保存')
  expect(screen.getByRole('button', { name: '看小结' })).toBeDisabled()
  expect(finishCall).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '看小结' })).toBeEnabled())
  expect(attemptCall.mock.calls[0][0]).toEqual(attemptCall.mock.calls[1][0])
  fireEvent.click(screen.getByRole('button', { name: '看小结' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('结果暂时不能保存')
  expect(screen.queryByText('15 / 20')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  expect(await screen.findByRole('heading', { name: '单元测验 · 未通过' })).toBeVisible()
  expect(screen.getByText('15 / 20')).toBeVisible()
  expect(document.querySelectorAll('.missed3 li')).toHaveLength(5)
  expect(screen.getByText(/第二天起可以重测/)).toBeVisible()
})
it('recovers a closed tab after all twenty persisted answers and saves the score', async () => {
  const { finishCall } = open({ answered: 20, correct: 16 })
  expect(await screen.findByRole('heading', { name: '单元测验 · 已通过' })).toBeVisible()
  expect(screen.getByText('16 / 20')).toBeVisible()
  expect(finishCall).toHaveBeenCalledOnce()
  expect(screen.queryByRole('textbox')).toBeNull()
})
