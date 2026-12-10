import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProductionPractice } from './ProductionPractice'
import { examsApi } from '../api'
import { qa16Exam, qa16Start, qa16Result } from '../../../tests/fixtures/qa16-exam'
vi.mock('../shell/playerContext', () => ({ usePlayer: () => ({ player: {} }) }))
vi.mock('../notes/SupplementalNotes', () => ({ SupplementalNotes: () => null }))
vi.mock('./ProductionReview', () => ({ ProductionReview: () => <p>自编结果</p>, RubricSource: () => null }))
const started = { ...qa16Start, section: 'pe' as const, timed: true, at: '2026-11-07T00:00:00.000Z' }
const exam = { ...qa16Exam, sections: { ...qa16Exam.sections, pe: { ...qa16Exam.sections.pe, practice: true,
  items: [{ ...qa16Exam.sections.co.items[0], itemId: 'pe-authored', exercise: '1' }] } } }
const view = () => render(<MemoryRouter initialEntries={[`/exams/${exam.id}/pe?activity=${started.activityId}`]}><ProductionPractice id={exam.id} code="pe" /></MemoryRouter>)
beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(examsApi, 'exam').mockResolvedValue(exam)
  vi.spyOn(examsApi, 'result').mockResolvedValue({ started, submitted: false })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('11c retains the existing exam activity/item draft and original clock after remounting', async () => {
  // The clock reads elapsed wall time since `started.at`; hold "now" still so both mounts read the same second.
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(started.at) + (12 * 60 + 34) * 1000)
  const first = view()
  fireEvent.change(await screen.findByRole('textbox', { name: '写作 · 练习 1' }), { target: { value: 'Un jardin inventé.' } })
  const clock = screen.getByRole('timer').textContent
  expect(clock).toMatch(/^已用 12:34/)
  expect(JSON.parse(sessionStorage.getItem(`exam6:${started.activityId}`)!)).toEqual({ 'pe-authored': 'Un jardin inventé.' })
  first.unmount(); view()
  expect(await screen.findByRole('textbox', { name: '写作 · 练习 1' })).toHaveValue('Un jardin inventé.')
  expect(screen.getByRole('timer').textContent).toBe(clock)
  expect(screen.getByText(/已暂存在本窗口/)).toBeVisible()
})
it('11c clears an exam draft only after a successful submission', async () => {
  sessionStorage.setItem(`exam6:${started.activityId}`, JSON.stringify({ 'pe-authored': 'Un jardin inventé.' }))
  const submit = vi.spyOn(examsApi, 'submit').mockRejectedValueOnce(new Error('自编保存失败')).mockResolvedValueOnce({ ...qa16Result(), started, complete: false, items: [] })
  view(); fireEvent.click(await screen.findByRole('button', { name: '交卷' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('自编保存失败')
  expect(sessionStorage.getItem(`exam6:${started.activityId}`)).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '交卷' })); await screen.findByText('自编结果')
  expect(submit).toHaveBeenCalledTimes(2)
  expect(sessionStorage.getItem(`exam6:${started.activityId}`)).toBeNull()
})
it('asks once before handing in writing left empty, and hands in at once when everything is written', async () => {
  const submit = vi.spyOn(examsApi, 'submit').mockResolvedValue({ ...qa16Result(), started, complete: false, items: [] })
  view(); fireEvent.click(await screen.findByRole('button', { name: '交卷' }))
  expect(screen.getByRole('group', { name: '交卷确认' })).toHaveTextContent('还有 1 题没答，确定交卷？')
  expect(screen.getByRole('button', { name: '继续作答' })).toHaveFocus()
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '继续作答' }))
  expect(screen.queryByRole('group', { name: '交卷确认' })).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: '写作 · 练习 1' }), { target: { value: 'Un jardin inventé.' } })
  fireEvent.click(screen.getByRole('button', { name: '交卷' }))
  await screen.findByText('自编结果')
  expect(submit).toHaveBeenCalledOnce()
})
it('hands in empty writing only after 仍然交卷', async () => {
  const submit = vi.spyOn(examsApi, 'submit').mockResolvedValue({ ...qa16Result(), started, complete: false, items: [] })
  view(); fireEvent.click(await screen.findByRole('button', { name: '交卷' }))
  fireEvent.click(screen.getByRole('button', { name: '仍然交卷' }))
  await screen.findByText('自编结果')
  expect(submit).toHaveBeenCalledOnce()
})
