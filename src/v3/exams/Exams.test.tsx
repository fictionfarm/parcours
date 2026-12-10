import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { examsApi } from '../api'
import { ExamsPage } from './Exams'
import type { Exam, ExamSection } from './types'
import { qa16Exam } from '../../../tests/fixtures/qa16-exam'
vi.mock('../learn/useTodayPlan', () => ({ useTodayPlan: () => ({ position: { current: { level: 'A1' } } }) }))
afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('lists every paper without paging, opens the unfinished one and keeps all section links and history', async () => {
  const section = { pages: [], rubricPages: [], practice: true, autoCount: 4, autoPoints: 20, total: 25 } as unknown as ExamSection
  const exams = Array.from({ length: 20 }, (_, i) => ({ id: `delf-a1-sujet-${i + 1}-tp`, title: `自编样题 ${i + 1}`, category: 'paper', level: 'A1', audience: 'tp', sections: { co: section, ce: section, pe: section, po: section } }) as Exam)
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams, results: { [exams[0].id]: { co: { best: { score: 20, total: 25, activityId: 'fixture', complete: true, at: '' }, last: null, active: 'fixture', changed: false }, ce: { best: null, last: null, active: null, changed: false } } } })
  render(<MemoryRouter><ExamsPage /></MemoryRouter>)
  const index = within(await screen.findByRole('navigation', { name: '样题列表' }))
  expect(await index.findAllByRole('button')).toHaveLength(20)
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull()
  expect(index.getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true')
  expect(index.getAllByRole('button')[0]).toHaveTextContent('进行中')
  const detail = within(screen.getByRole('region', { name: '样题详情' }))
  expect(detail.getAllByRole('link', { name: /练习$/ })).toHaveLength(4)
  expect(detail.getByText('最好 20/25')).toBeInTheDocument()
  expect(detail.getByRole('link', { name: '继续' })).toHaveAttribute('href', '/exams/delf-a1-sujet-1-tp/co?activity=fixture')
  // Subject order, and the paper's internal id is never shown.
  expect(index.getAllByRole('button').slice(0, 4).map((button) => button.textContent)).toEqual(['样题 1 · 成人进行中', '样题 2 · 成人', '样题 3 · 成人', '样题 4 · 成人'])
  expect(screen.queryByText(/delf-a1-sujet/u)).toBeNull()
})
it.each([0, 3])('旧记录 %i 次只在该分项提示，不误指当前成绩', async (oldCount) => {
  const score = { score: 20, total: 25, activityId: 'current', complete: true, at: '' }
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams: [qa16Exam], results: { [qa16Exam.id]: { co: { last: score, best: score, active: null, changed: oldCount > 0, oldCount } } } })
  render(<MemoryRouter><ExamsPage /></MemoryRouter>)
  await screen.findByText('上次 20/25')
  if (oldCount) {
    const note = screen.getByText(`另 ${oldCount} 次旧记录`)
    expect(note).toHaveAttribute('title', '样题更新前的记录，没有计入成绩')
    expect(note.closest('tr')).toHaveTextContent('上次 20/25')
  } else expect(screen.queryByText(/旧记录/u)).not.toBeInTheDocument()
  expect(screen.queryByText('样题内容已更新，旧记录保留。')).not.toBeInTheDocument()
})
it('opens on the paper named by ?exam= (the way back from a finished paper), not the first in the list', async () => {
  const section = { pages: [], rubricPages: [], practice: true, autoCount: 4, autoPoints: 20, total: 25 } as unknown as ExamSection
  const exams = Array.from({ length: 3 }, (_, i) => ({ id: `delf-a1-sujet-${i + 1}-tp`, title: `自编样题 ${i + 1}`, category: 'paper', level: 'A1', audience: 'tp', sections: { co: section, ce: section, pe: section, po: section } }) as Exam)
  const done = { score: 21, total: 25, activityId: 'done', complete: true, at: '' }
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams, results: { [exams[2].id]: { co: { best: done, last: done, active: null, changed: false } } } })
  render(<MemoryRouter initialEntries={[`/exams?level=A1&exam=${exams[2].id}`]}><ExamsPage /></MemoryRouter>)
  const index = within(await screen.findByRole('navigation', { name: '样题列表' }))
  expect((await index.findAllByRole('button'))[2]).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText('上次 21/25')).toBeVisible()
})
it('the way back names only the paper: the list opens on that paper’s own level and group', async () => {
  const section = { pages: [], rubricPages: [], practice: true, autoCount: 4, autoPoints: 20, total: 25 } as unknown as ExamSection
  const paper = (id: string, level: string, category: string) => ({ id, title: `自编 ${id}`, category, level, audience: 'tp', sections: { co: section, ce: section, pe: section, po: section } }) as Exam
  const exams = [paper('a1-1', 'A1', 'paper'), paper('b2-1', 'B2', 'paper'), paper('b2-prep-1', 'B2', 'prep-book'), paper('b2-prep-2', 'B2', 'prep-book')]
  vi.spyOn(examsApi, 'catalogue').mockResolvedValue({ exams, results: {} })
  render(<MemoryRouter initialEntries={['/exams?exam=b2-prep-2']}><ExamsPage /></MemoryRouter>)
  const index = within(await screen.findByRole('navigation', { name: '样题列表' }))
  const rows = await index.findAllByRole('button')
  expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining('b2-prep-1'), expect.stringContaining('b2-prep-2')])
  expect(rows[1]).toHaveAttribute('aria-pressed', 'true')
})
