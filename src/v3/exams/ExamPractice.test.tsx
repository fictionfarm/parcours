import { useContext } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { examsApi } from '../api'
import { ExamPracticePage } from './ExamPractice'
import { ItemFeedback } from './ItemFeedback'
import { readableReference } from './presentation'
import { qa16Exam, qa16Result, qa16Start } from '../../../tests/fixtures/qa16-exam'
import { parentFor } from '../shell/navigation'
import { StepProvider } from '../shell/StepProvider'
import { StepContext } from '../shell/stepContext'

/** The step is in the toolbar (useLearningStep), not on the page; this stands in for it. */
function StepText() { const { step } = useContext(StepContext); return step ? <p data-testid="step">{step.title} · {step.progress}</p> : null }

vi.mock('../shell/playerContext', () => ({ usePlayer: () => ({ player: {} }) }))
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks() })
async function view(submitted = false, response = 'none', exam = qa16Exam) {
  vi.spyOn(examsApi, 'exam').mockResolvedValue(exam)
  vi.spyOn(examsApi, 'result').mockResolvedValue(submitted ? qa16Result(response) : { started: qa16Start, submitted: false })
  const submit = vi.spyOn(examsApi, 'submit').mockResolvedValue(qa16Result(response))
  const rendered = render(<MemoryRouter initialEntries={[`/exams/${qa16Exam.id}/co?activity=${qa16Start.activityId}`]}><Routes><Route path="/exams/:id/:section" element={<ExamPracticePage />} /></Routes></MemoryRouter>)
  await screen.findByRole('heading', { name: submitted ? '听力结果' : '听力作答' })
  return { ...rendered, submit, user: userEvent.setup() }
}
it('答题卡没有隐式提交：submit 事件、下拉回车、选项空格与文本框回车均不能交卷', async () => {
  const { container, submit, user } = await view()
  expect(container.querySelector('form')).toBeNull()
  fireEvent.submit(container.querySelector('#exam5-answers')!)
  const matching = screen.getByLabelText('练习 1 第 1 题')
  await user.selectOptions(matching, '1'); await user.keyboard('{Enter}')
  const choice = within(screen.getByRole('group', { name: '练习 1 第 2 题' })).getByRole('button', { name: 'A' })
  choice.focus(); await user.keyboard(' '); await user.keyboard('{Enter}')
  await user.type(screen.getByLabelText('练习 1 第 4 题'), 'Une lune inventée.{Enter}Deux étoiles.')
  expect(screen.getByLabelText('练习 1 第 4 题')).toHaveValue('Une lune inventée.\nDeux étoiles.')
  expect(submit).not.toHaveBeenCalled()
  expect(screen.queryByRole('group', { name: '交卷确认' })).not.toBeInTheDocument()
})
it('答题时顶栏报分项和已答题数，页内不放返回；交卷后顶栏不再报步骤，页头给出回到考试与参考', async () => {
  vi.spyOn(examsApi, 'exam').mockResolvedValue(qa16Exam)
  vi.spyOn(examsApi, 'result').mockResolvedValue({ started: qa16Start, submitted: false })
  vi.spyOn(examsApi, 'submit').mockResolvedValue(qa16Result('none'))
  const total = qa16Exam.sections.co.items.filter((item) => !['整组', '整项', '未核对部分'].includes(item.number)).length
  render(<MemoryRouter initialEntries={[`/exams/${qa16Exam.id}/co?activity=${qa16Start.activityId}`]}><StepProvider><StepText /><Routes><Route path="/exams/:id/:section" element={<ExamPracticePage />} /></Routes></StepProvider></MemoryRouter>)
  await screen.findByRole('heading', { name: '听力作答' })
  expect(await screen.findByTestId('step')).toHaveTextContent(`听力 · 已答 0 / ${total} 题`)
  expect(screen.queryByRole('link', { name: /考试/u })).not.toBeInTheDocument()
  expect(parentFor(`/exams/${qa16Exam.id}/co`)).toEqual({ to: `/exams?exam=${qa16Exam.id}`, label: '考试与参考' })
  const user = userEvent.setup()
  await user.click(within(screen.getByRole('region', { name: '答题卡' })).getAllByRole('button', { pressed: false })[0])
  await waitFor(() => expect(screen.getByTestId('step')).toHaveTextContent(`听力 · 已答 1 / ${total} 题`))
  await user.click(screen.getByRole('button', { name: '交卷' }))
  await user.click(await screen.findByRole('button', { name: '仍然交卷' }))
  await screen.findByRole('heading', { name: '听力结果' })
  await waitFor(() => expect(screen.queryByTestId('step')).not.toBeInTheDocument())
  // Handed in: the default button leaves, to the list opened on this paper.
  const leave = screen.getByRole('link', { name: '回到考试与参考' })
  expect(leave).toHaveClass('primary'); expect(leave).toHaveAttribute('href', `/exams?exam=${qa16Exam.id}`)
})
it('未答先原地确认，默认继续作答；理由与自评分行不算答案，仍然交卷才提交', async () => {
  sessionStorage.setItem(`exam6:${qa16Start.activityId}`, JSON.stringify({ 'reason-three': '\nRaison inventée.' }))
  const exam = structuredClone(qa16Exam)
  exam.sections.co.items.push({ itemId: 'manual-group', number: '整组', exercise: '2', type: 'open', points: 1, auto: false, options: [] })
  const { user, submit } = await view(false, 'none', exam)
  await user.click(screen.getByRole('button', { name: '交卷' }))
  expect(screen.getByText('还有 4 题没答。')).toBeVisible()
  expect(screen.getByRole('button', { name: '继续作答' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(submit).not.toHaveBeenCalled()
  expect(screen.queryByRole('group', { name: '交卷确认' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '交卷' }))
  await user.click(screen.getByRole('button', { name: '仍然交卷' }))
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
})
it.each(['{Enter}', ' '])('全部答完可在交卷按钮按 %s 直接提交，理由可空白', async (key) => {
  sessionStorage.setItem(`exam6:${qa16Start.activityId}`, JSON.stringify({ 'match-one': 'none', 'choice-two': 'B', 'reason-three': 'true\n', 'open-four': 'Un nuage inventé.' }))
  const { user, submit } = await view()
  screen.getByRole('button', { name: '交卷' }).focus()
  await user.keyboard(key)
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  expect(screen.queryByRole('group', { name: '交卷确认' })).not.toBeInTheDocument()
})
it.each(['none', '2'])('分项结果解释干扰项 %s，隐藏原占位串与所有零分自动题的分数比', async (response) => {
  const { container } = await view(true, response)
  expect(screen.getByText('这一项不对应任何情境 · 不计分')).toBeVisible()
  expect(screen.getByText(response === 'none' ? '判断正确' : '你选了情境 2，这一项不对应任何情境')).toBeVisible()
  expect(screen.getByText('官方答案：不对应任何情境')).toBeVisible()
  expect(screen.getByRole('tab', { name: '官方答案页' })).toBeVisible()
  expect(container).not.toHaveTextContent(/0\s*\/\s*0|xxx/u)
})
it('整组自评的干扰项也能说明选对，不改变评分状态', () => {
  const item = { ...qa16Result().items[0], auto: false, referenceOnly: true, points: null, correct: null }
  const { container } = render(<ItemFeedback item={item} />)
  expect(screen.getByText('判断正确')).toBeVisible()
  expect(screen.getByText('官方答案：不对应任何情境')).toBeVisible()
  expect(container).not.toHaveTextContent(/xxx|0\s*\/\s*0/u)
  expect(item.correct).toBeNull()
})
it('整组参考答案里的叉线改写成不对应任何情境，普通文字不动', () => {
  expect(readableReference('Image A : situation 2\nImage C : xxxxxxxxx xxx')).toBe('Image A : situation 2\nImage C : 不对应任何情境')
  expect(readableReference('Taxi, xxxx et luxe')).toBe('Taxi, 不对应任何情境 et luxe')
  expect(readableReference('Le taxi Xavier.')).toBe('Le taxi Xavier.')
})

it.each(['prep-book', 'paper'] as const)('答题卡、结果与自评标签按 %s 使用活动或练习', async (category) => {
  const exam = { ...structuredClone(qa16Exam), category }
  const unit = category === 'prep-book' ? '活动' : '练习'
  await view(false, 'none', exam)
  expect(screen.getByLabelText(`${unit} 1 第 1 题`)).toBeVisible()
  expect(screen.getByRole('region', { name: `${unit} 1` })).toBeVisible()
  cleanup()
  const saved = qa16Result()
  saved.items.push({ ...exam.sections.co.items[3], points: 1, answer: null, reference: 'Authored reference', response: '', correct: null, awarded: null })
  vi.spyOn(examsApi, 'exam').mockResolvedValue(exam)
  vi.spyOn(examsApi, 'result').mockResolvedValue(saved)
  render(<MemoryRouter initialEntries={[`/exams/${exam.id}/co?activity=${qa16Start.activityId}`]}><Routes><Route path="/exams/:id/:section" element={<ExamPracticePage />} /></Routes></MemoryRouter>)
  await screen.findByRole('heading', { name: '听力结果' })
  expect(screen.getByRole('heading', { name: category === 'prep-book' ? '活动 1 第 4 题 · 1 分' : '练习 1 · 第 4 题 · 1 分' })).toBeVisible()
  expect(screen.getByRole('combobox', { name: `${unit} 1 第 4 题自评分` })).toBeVisible()
})
