import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AnswerField } from './ExamPractice'
import { ExamsPage } from './Exams'
import { examEntries } from './presentation'
import { qa16Exam } from '../../../tests/fixtures/qa16-exam'
import { examsApi } from '../api'
import type { Exam, ExamItem } from './types'
vi.mock('../learn/useTodayPlan', () => ({ useTodayPlan: () => ({ position: { current: { level: 'B2' } } }) }))
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function Answer({ item, category }: { item: ExamItem; category?: Exam['category'] }) {
  const [value, setValue] = useState('')
  return <><AnswerField item={item} category={category} value={value} onChange={setValue} /><output aria-label="答案">{value}</output></>
}
const item: ExamItem = { itemId: 'fixture-multi', exercise: '8', number: '1', points: 1, type: 'multi', auto: true, options: ['A', 'B', 'C'] }
it('多选支持 Tab、空格、Enter；切换可取消，答案始终是排序字母', async () => {
  const user = userEvent.setup(); render(<Answer item={item} />)
  await user.tab(); expect(screen.getByRole('button', { name: 'A' })).toHaveFocus()
  await user.tab(); await user.keyboard(' '); expect(screen.getByLabelText('答案')).toHaveTextContent('B')
  await user.tab({ shift: true }); await user.keyboard('{Enter}')
  expect(screen.getByLabelText('答案')).toHaveTextContent('A,B')
  expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('aria-pressed', 'true')
  await user.tab(); await user.keyboard(' '); expect(screen.getByLabelText('答案')).toHaveTextContent(/^A$/u)
})
it('judgement 只显示原题的法语选项；不补第三项', () => {
  render(<Answer item={{ ...item, type: 'judgement', options: ['Vrai', 'Faux'] }} />)
  expect(screen.getByRole('button', { name: 'Vrai' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Faux' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'On ne sait pas' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: '理由' })).not.toBeInTheDocument()
})
it('备考书判断理由框由 requiresJustification 控制，切换判断保留理由', async () => {
  const user = userEvent.setup()
  render(<Answer category="prep-book" item={{ ...item, type: 'judgement', options: ['Vrai', 'Faux'], requiresJustification: true, auto: false }} />)
  await user.click(screen.getByRole('button', { name: 'Vrai' }))
  await user.type(screen.getByRole('textbox', { name: '理由' }), 'Une raison inventée.')
  await user.click(screen.getByRole('button', { name: 'Faux' }))
  expect(screen.getByLabelText('答案').textContent).toBe('Faux\nUne raison inventée.')
})
it('备考书整组输入使用活动 n · 整组', () => {
  render(<Answer category="prep-book" item={{ ...item, number: '整组', type: 'open', options: [], auto: false }} />)
  expect(screen.getByRole('textbox', { name: '活动 8 · 整组' })).toBeVisible()
  expect(screen.queryByText(/第 整组 题/u)).not.toBeInTheDocument()
})
it('B2 备考书分组独立，只有听读练习入口和活动范围，没有模拟考与成绩详情', async () => {
  const prep: Exam = { ...structuredClone(qa16Exam), id: 'abc-delf-b2-co-part-1', title: '自编备考练习', level: 'B2', category: 'prep-book', activityRange: '活动 8–9', mock: { eligible: false, reasons: ['备考书'], durations: null } }
  for (const code of ['ce', 'pe', 'po'] as const) prep.sections[code].practice = false
  const official = { ...structuredClone(qa16Exam), level: 'B2' }
  expect(examEntries([prep, official], 'B2', 'all', 'paper')).toEqual([official])
  expect(examEntries([prep, official], 'B2', 'all', 'prep-book')).toEqual([prep])
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams: [prep, official], results: {} })
  render(<MemoryRouter initialEntries={['/exams?level=B2&group=prep-book']}><ExamsPage /></MemoryRouter>)
  const index = within(await screen.findByRole('navigation', { name: '样题列表' }))
  expect(await index.findAllByRole('button')).toHaveLength(1)
  expect(index.getByRole('button')).toHaveTextContent('活动 8–9')
  expect(within(screen.getByRole('radiogroup', { name: '分类' })).getByRole('radio', { name: '备考书' })).toHaveAttribute('aria-checked', 'true')
  const detail = within(screen.getByRole('region', { name: '样题详情' }))
  expect(detail.getAllByRole('link')).toHaveLength(1)
  expect(screen.queryByRole('link', { name: /模拟考/u })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /成绩/u })).not.toBeInTheDocument()
  expect(detail.getByText(/不计入成绩/u)).toBeVisible()
})
