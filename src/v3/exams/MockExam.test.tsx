import { useContext } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { examsApi } from '../api'
import { MockExamPage } from './MockExam'
import type { Exam, MockState } from './types'
import { qa16Exam, qa16Mock } from '../../../tests/fixtures/qa16-exam'
import { parentFor } from '../shell/navigation'
import { StepProvider } from '../shell/StepProvider'
import { StepContext } from '../shell/stepContext'

/** The step is in the toolbar (useLearningStep), not on the page; this stands in for it. */
function StepText() { const { step } = useContext(StepContext); return step ? <p data-testid="step">{step.title} · {step.progress}</p> : null }
const { player } = vi.hoisted(() => ({ player: { pause: vi.fn(), load: vi.fn(), release: vi.fn(), suspend: vi.fn() } }))
vi.mock('../shell/playerContext', () => ({ usePlayer: () => ({ player }) }))
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const id = 'delf-a1-local-fixture'
const exam = {
  id, title: '自编模拟考', level: 'A1', sourceRef: { kind: 'exam', id },
  mock: { eligible: true, reasons: [], durations: { co: 20, ce: 30, pe: 30, po: { preparation: 10, exam: 7 } } },
  sections: Object.fromEntries(['co', 'ce', 'pe', 'po'].map((code) => [code, { code, pages: [], rubricPages: [], audio: [], exercises: [{ number: '1', total: 25 }], items: [{ itemId: `${code}-one`, exercise: '1', number: '1', type: 'open', points: 25, auto: false, options: [] }] }])),
} as unknown as Exam
function writingState(): MockState {
  return { mockId: 'mock-fixture', sourceRef: exam.sourceRef, level: 'A1', at: '2026-10-30T00:00:00Z', serverNow: '2026-10-30T00:00:00Z', durations: exam.mock!.durations!,
    current: { activityId: 'mock-fixture-pe', sessionId: 'mock-fixture', section: 'pe', at: '2026-10-30T00:00:00Z', sourceRef: exam.sourceRef, timed: true, phase: 'exam', remainingSeconds: 1800, elapsedSeconds: 0, paused: false, answers: {}, recordings: [] },
    nextSection: null, submittedSections: ['co', 'ce'], allSubmitted: false, complete: false, sections: {}, scores: { co: null, ce: null, pe: null, po: null }, total: 0, passed: null, deficit: null, belowMinimum: [], pause: { count: 0, seconds: 0 }, elapsedSeconds: 0, completedAt: null }
}
const view = () => render(<MemoryRouter initialEntries={[`/exams/${id}/mock?mock=mock-fixture`]}><Routes><Route path="/exams/:id/mock" element={<MockExamPage />} /></Routes></MemoryRouter>)
it('写作输入保存稳定题号草稿，暂停盖住题目，重新进入恢复草稿', async () => {
  let state = writingState()
  vi.spyOn(examsApi, 'exam').mockResolvedValue(exam)
  vi.spyOn(examsApi, 'mock').mockImplementation(() => Promise.resolve(state))
  const action = vi.spyOn(examsApi, 'mockAction').mockImplementation((_id, name, _activity, answers) => {
    if (name === 'draft') state = { ...state, current: { ...state.current!, answers: answers! } }
    if (name === 'pause' || name === 'resume') state = { ...state, current: { ...state.current!, paused: name === 'pause' }, pause: { count: 1, seconds: 0 } }
    return Promise.resolve(state)
  })
  const user = userEvent.setup(), first = view()
  const field = await screen.findByRole('textbox', { name: '写作 · 练习 1' })
  await user.type(field, 'Un souvenir inventé.')
  await waitFor(() => expect(action).toHaveBeenCalledWith('mock-fixture', 'draft', 'mock-fixture-pe', { 'pe-one': 'Un souvenir inventé.' }))
  await user.click(screen.getByRole('button', { name: '暂停' }))
  expect(await screen.findByRole('heading', { name: '已暂停' })).toBeVisible()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '继续模拟考' }))
  expect(await screen.findByRole('textbox', { name: '写作 · 练习 1' })).toHaveValue('Un souvenir inventé.')
  first.unmount()
  await act(async () => { await Promise.resolve() })
  view()
  expect(await screen.findByRole('textbox', { name: '写作 · 练习 1' })).toHaveValue('Un souvenir inventé.')
})
it('顶栏报模拟考的分项和剩余时间，暂停时报已暂停，页内不再放返回', async () => {
  let state = writingState()
  vi.spyOn(examsApi, 'exam').mockResolvedValue(exam)
  vi.spyOn(examsApi, 'mock').mockImplementation(() => Promise.resolve(state))
  vi.spyOn(examsApi, 'mockAction').mockImplementation((_id, name) => {
    if (name === 'pause' || name === 'resume') state = { ...state, current: { ...state.current!, paused: name === 'pause' }, pause: { count: 1, seconds: 0 } }
    return Promise.resolve(state)
  })
  render(<MemoryRouter initialEntries={[`/exams/${id}/mock?mock=mock-fixture`]}><StepProvider><StepText /><Routes><Route path="/exams/:id/mock" element={<MockExamPage />} /></Routes></StepProvider></MemoryRouter>)
  await screen.findByRole('textbox', { name: '写作 · 练习 1' })
  expect(await screen.findByTestId('step')).toHaveTextContent('模拟考 · 写作 · 剩余 30:00')
  expect(screen.queryByRole('link', { name: '返回考试样题' })).not.toBeInTheDocument()
  expect(parentFor(`/exams/${id}/mock`, '?mock=mock-fixture')).toEqual({ to: `/exams?exam=${id}`, label: '考试与参考' })
  await userEvent.setup().click(screen.getByRole('button', { name: '暂停' }))
  await screen.findByRole('heading', { name: '已暂停' })
  await waitFor(() => expect(screen.getByTestId('step')).toHaveTextContent('模拟考 · 写作 · 已暂停'))
})
it('说明页使用服务端资格和时长，没有资格时没有开始按钮', async () => {
  vi.spyOn(examsApi, 'exam').mockResolvedValue({ ...exam, mock: { ...exam.mock!, eligible: false, reasons: ['听力缺少音频。'] } })
  render(<MemoryRouter initialEntries={[`/exams/${id}/mock`]}><Routes><Route path="/exams/:id/mock" element={<MockExamPage />} /></Routes></MemoryRouter>)
  expect(await screen.findByText('听力缺少音频。')).toBeVisible()
  expect(screen.queryByRole('button', { name: '开始模拟考' })).not.toBeInTheDocument()
})
it.each(['none', '2'])('模拟考结果说明干扰项 %s，不显示零分比或原占位串', async (response) => {
  vi.spyOn(examsApi, 'exam').mockResolvedValue(qa16Exam)
  vi.spyOn(examsApi, 'mock').mockResolvedValue(qa16Mock(response))
  const { container } = render(<MemoryRouter initialEntries={[`/exams/${qa16Exam.id}/mock?mock=qa16-authored`]}><Routes><Route path="/exams/:id/mock" element={<MockExamPage />} /></Routes></MemoryRouter>)
  expect(await screen.findByText('这一项不对应任何情境 · 不计分')).toBeVisible()
  expect(screen.getByText(response === 'none' ? '判断正确' : '你选了情境 2，这一项不对应任何情境')).toBeVisible()
  expect(screen.getByText('官方答案：不对应任何情境')).toBeVisible()
  expect(container).not.toHaveTextContent(/0\s*\/\s*0|xxx/u)
})
