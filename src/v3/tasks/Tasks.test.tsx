import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TasksPage } from './Tasks'
import { TasksTodayHint, TasksHistory, TasksPracticeLink } from './TaskLinks'
import { tasksApi } from './api'
import { useTasksOverview } from './hooks'
import { requestMaterialResult } from '../materials/questionsStream'
import type { TaskOverview, TaskView } from './types'

vi.mock('./hooks', () => ({ useTasksOverview: vi.fn() }))
vi.mock('./api', () => ({ tasksApi: { open: vi.fn(), answered: vi.fn(), replace: vi.fn(), switchLine: vi.fn(), listening: vi.fn() } }))
vi.mock('../materials/questionsStream', () => ({ requestMaterialResult: vi.fn() }))
vi.mock('./TaskWriting', () => ({ TaskWriting: () => <textarea aria-label="你的稿子" /> }))
vi.mock('../materials/MaterialPractice', () => ({ MaterialExercises: ({ requestQuestions, onRoundComplete }: {
  requestQuestions: (input: object, cacheOnly: boolean) => Promise<unknown>; onRoundComplete: (attempts: { id: string }[]) => Promise<unknown>
}) => <><button onClick={() => void requestQuestions({}, false)}>开始出题</button><button onClick={() => void onRoundComplete([{ id: 'saved-attempt' }])}>答完自编题组</button></> }))

let overview: TaskOverview, view: TaskView
const refresh = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  overview = { ladders: [{ id: 'latelier-a1:3', bookId: 'latelier-a1', level: 'A1', stage: 3, units: ['6', '7', '8'],
    rungs: [{ rung: 5, name: '综合', days: null }] }, { id: 'c1:1', level: 'C1', stage: 1, units: [], rungs: [{ rung: 1, name: '读懂', days: null }] }],
    current: { bookId: 'latelier-a1', unit: '6' }, unseen: [], unseenSynthesis: ['latelier-a1:3'], mismatches: [] }
  view = { task: { type: 'assigned', at: '2026-11-06T00:00:00Z', taskId: 'synthesis-fixture', ladderId: 'latelier-a1:3', level: 'A1', rung: 5,
    materials: [14, 15].map((page) => ({ kind: 'textbook', id: 'latelier-a1', pages: [page], unit: '6' })), links: ['/first', '/second'],
    requirements: { chunks: [], grammar: 'present' }, hints: [], grammar: { id: 'present', nameZh: '现在时' }, template: { id: 'synthesis', instruction: '用两份材料写给朋友。', length: { unit: 'words', min: 40, max: 60 } } },
    drafts: [], marks: [], choices: [], completed: null, answered: [], criteria: [], writingReady: false,
    reading: [0, 1].map((materialIndex) => ({ materialIndex, complete: false, score: 0, total: 5 })) }
  vi.mocked(useTasksOverview).mockImplementation(() => ({ overview, refresh, error: '' }))
  vi.mocked(tasksApi.open).mockImplementation(() => Promise.resolve(structuredClone(view)))
  vi.mocked(tasksApi.answered).mockImplementation((_taskId, _attemptId, index) => {
    view.reading![index!].complete = true
    view.writingReady = view.reading!.every((r) => r.complete)
    return Promise.resolve({ message: '题组已保存', passed: false })
  })
})
afterEach(cleanup)
it('keeps synthesis writing hidden until both readings are finished and sends the selected index only on request', async () => {
  const user = userEvent.setup()
  render(<MemoryRouter initialEntries={['/tasks?ladder=latelier-a1:3&rung=5']}><TasksPage /></MemoryRouter>)
  await screen.findByRole('button', { name: '材料一 · 出题练习' })
  expect(screen.queryByRole('textbox', { name: '你的稿子' })).toBeNull()
  expect(requestMaterialResult).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '材料一 · 出题练习' }))
  await user.click(screen.getByRole('button', { name: '开始出题' }))
  expect(requestMaterialResult).toHaveBeenCalledWith('/api/learn/tasks/questions', { taskId: 'synthesis-fixture', materialIndex: 0, refresh: undefined }, false, undefined, undefined)
  await user.click(screen.getByRole('button', { name: '答完自编题组' }))
  await waitFor(() => expect(tasksApi.answered).toHaveBeenCalledWith('synthesis-fixture', 'saved-attempt', 0))
  expect(screen.queryByRole('textbox', { name: '你的稿子' })).toBeNull()
  await user.click(screen.getByRole('button', { name: '材料二 · 出题练习' }))
  await user.click(screen.getByRole('button', { name: '答完自编题组' }))
  expect(await screen.findByRole('textbox', { name: '你的稿子' })).toBeVisible()
  expect(tasksApi.answered).toHaveBeenLastCalledWith('synthesis-fixture', 'saved-attempt', 1)
})
it('shows C1 without a fake book or unit range and uses five in stage-three progress', async () => {
  const user = userEvent.setup()
  render(<MemoryRouter initialEntries={['/tasks?ladder=latelier-a1:3&rung=5']}><TasksPage /></MemoryRouter>)
  expect(screen.getByText('A1 · 阶段 3 · 已完成 0 / 5')).toBeVisible()
  view = { ...view, task: { ...view.task, level: 'C1', ladderId: 'c1:1', rung: 1, material: { kind: 'cahiers', id: 'long-fixture' }, link: '/article' } }
  await user.selectOptions(screen.getByRole('combobox', { name: '等级' }), 'C1')
  expect(await screen.findByRole('heading', { name: 'C1 · 阶段 1' })).toBeVisible()
  expect(screen.queryByText(/Uundefined/u)).toBeNull()
})
it('includes new synthesis in the daily hint and fifth-rung/self history, with C1 in practice', () => {
  const complete = { type: 'completed' as const, taskId: 'synthesis-fixture', ladderId: 'latelier-a1:3', rung: 5, at: '2026-11-06T00:00:00Z', method: 'self' as const, score: 9, total: 15 }
  overview.ladders[0].rungs[0] = { ...overview.ladders[0].rungs[0], completed: complete, days: 2 }
  overview.current = null
  render(<MemoryRouter><TasksTodayHint /><TasksHistory /><TasksPracticeLink /></MemoryRouter>)
  expect(screen.getByText('有新的综合任务可做。', { exact: false })).toBeVisible()
  expect(screen.getAllByRole('link', { name: '打开任务' })[0]).toHaveAttribute('href', '/tasks?ladder=latelier-a1:3&rung=5')
  expect(screen.getByText('第 5 级 · 综合：已完成 · 2 天 · 自评')).toBeVisible()
  expect(screen.getByText('C1 · 阶段 1 · 第 1 级')).toBeVisible()
})

it('shows the persisted listening reason, switches by keyboard once, and never calls reading generation', async () => {
  const user = userEvent.setup()
  overview.ladders[0].rungs = [{ rung: 1, name: '听懂', days: 1 }]
  view.task = { ...view.task, rung: 1, materials: undefined, material: { kind: 'listening-track', id: 'latelier-a1', media: 'audio-1' },
    line: 'listening', lineChosenBy: 'local', lineStats: { reading: { total: 18, correct: 14, accuracy: 14 / 18 }, listening: { total: 20, correct: 11, accuracy: 0.55 } },
    link: '/listening?textbook=latelier-a1&media=audio-1', materialLabel: 'L’atelier A1 · 音轨 audio-1' }
  vi.mocked(tasksApi.switchLine).mockImplementation(() => {
    view.task = { ...view.task, line: 'reading', lineChosenBy: 'learner', lineSwitched: true, material: { kind: 'textbook', id: 'latelier-a1', pages: [2], unit: '0' } }
    return Promise.resolve(structuredClone(view))
  })
  render(<MemoryRouter initialEntries={['/tasks?ladder=latelier-a1:3&rung=1']}><TasksPage /></MemoryRouter>)
  expect(await screen.findByTestId('task-line-reason')).toHaveTextContent('这一级用听：近 14 天听力答对 55%（20 题），阅读 78%（18 题）')
  expect(screen.getByRole('link', { name: '去听这条音轨' })).toHaveAttribute('href', '/listening?textbook=latelier-a1&media=audio-1')
  expect(screen.queryByRole('button', { name: '开始出题' })).toBeNull()
  const button = screen.getByRole('button', { name: '改成读的版本' })
  for (let i = 0; i < 40 && document.activeElement !== button; i++) await user.tab()
  expect(button).toHaveFocus(); await user.keyboard('{Enter}')
  expect(await screen.findByText('已改过版本，每个阶梯只能改一次。')).toBeVisible()
  expect(screen.queryByRole('button', { name: /改成.*的版本/u })).toBeNull()
  expect(tasksApi.switchLine).toHaveBeenCalledWith(view.task.taskId)
  expect(requestMaterialResult).not.toHaveBeenCalled()
})
it('keeps the switch available when listening material is missing and reports sync results', async () => {
  const user = userEvent.setup()
  overview.ladders[0].rungs = [{ rung: 1, name: '听懂', days: 1 }]
  view.task = { ...view.task, rung: 1, line: 'listening', material: null, materialReason: '没有合格音轨。' }
  render(<MemoryRouter initialEntries={['/tasks?ladder=latelier-a1:3&rung=1']}><TasksPage /></MemoryRouter>)
  expect(await screen.findByText('没有合格音轨。可以改成读的版本。')).toBeVisible()
  expect(screen.getByRole('button', { name: '改成读的版本' })).toBeEnabled()
  view.task.material = { kind: 'listening-programme', id: 'rfi-un-mot' }
  view.task.link = '/listening?mode=practice&source=rfi-un-mot'
  vi.mocked(tasksApi.replace).mockResolvedValue(structuredClone(view))
  vi.mocked(tasksApi.listening).mockResolvedValue({ message: '第 1 级已完成。', passed: true })
  await user.click(screen.getByRole('button', { name: '换一份材料' }))
  await user.click(await screen.findByRole('button', { name: '读取听力结果' }))
  expect(await screen.findByText('第 1 级已完成。')).toBeVisible()
  expect(tasksApi.listening).toHaveBeenCalledWith(view.task.taskId)
})

it.each(['spoken', 'written'] as const)('shows the retell %s form, switch marker and last recording duration in history', (form) => {
  const assigned = { ...view.task, rung: 2, form, formChosenBy: 'learner' as const, formSwitched: true }
  overview.ladders[0].rungs = [{ rung: 2, name: '转述', assigned, days: 1,
    lastDraft: { source: 'spoken', seconds: 89.5 } }]
  render(<MemoryRouter><TasksHistory /></MemoryRouter>)
  expect(screen.getByText(new RegExp(`第 2 级 · 转述 · ${form === 'spoken' ? '说' : '写'} · 改过`, 'u'))).toBeVisible()
  if (form === 'spoken') expect(screen.getByText(/最后一版录音 90 秒/u)).toBeVisible()
  else expect(screen.queryByText(/最后一版录音/u)).toBeNull()
})


it('11c exposes the available listening switch directly beside a failed replacement', async () => {
  const user = userEvent.setup()
  overview.ladders[0].rungs = [{ rung: 1, name: '读懂', days: 1 }]
  view.task = { ...view.task, rung: 1, line: 'reading', materials: undefined, material: { kind: 'textbook', id: 'latelier-a1', pages: [2], unit: '0' }, link: '/page' }
  vi.mocked(tasksApi.replace).mockResolvedValue({ reason: '没有新的可读材料。', canSwitchToListening: true })
  vi.mocked(tasksApi.switchLine).mockResolvedValue({ ...view, task: { ...view.task, line: 'listening', lineSwitched: true, material: { kind: 'listening-track', id: 'latelier-a1', media: 'audio-1' } } })
  render(<MemoryRouter initialEntries={['/tasks?ladder=latelier-a1:3&rung=1']}><TasksPage /></MemoryRouter>)
  await user.click(await screen.findByRole('button', { name: '换一份材料' }))
  const message = await screen.findByText('没有新的可读材料。')
  await user.click(within(message).getByRole('button', { name: '改成听的版本' }))
  expect(tasksApi.switchLine).toHaveBeenCalledWith(view.task.taskId)
  expect(await screen.findByRole('link', { name: '去听这条音轨' })).toBeVisible()
})
