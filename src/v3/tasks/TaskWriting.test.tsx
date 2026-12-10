import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { TaskWriting } from './TaskWriting'
import { tasksApi } from './api'
import type { TaskView, TaskMark } from './types'
vi.mock('./api', () => ({ tasksApi: { draft: vi.fn(), check: vi.fn(), mark: vi.fn(), self: vi.fn(), choice: vi.fn() } }))
const names = ['Réalisation de la tâche', 'Cohérence et cohésion', 'Adéquation sociolinguistique', 'Lexique', 'Morphosyntaxe']
const base = { taskId: 'task-test', ladderId: 'latelier-a1:1', rung: 2, at: '2026-11-06T00:00:00Z' }
const fixture = (): TaskView => ({ task: { ...base, type: 'assigned', level: 'A1', material: { kind: 'textbook', id: 'latelier-a1', pages: [4], unit: '1' },
  template: { id: 'retell', instruction: '写给没读过材料的人。', length: { unit: 'sentences', min: 3, max: 3 } },
  requirements: { chunks: ['chunk-one', 'chunk-two'], grammar: 'present' }, link: '/library/textbooks/latelier-a1/4',
  hints: [{ id: 'chunk-one', zh: '有某种倾向', initials: 'a… t… à' }, { id: 'chunk-two', zh: '带着微笑', initials: 'a… l… s…' }], grammar: { id: 'present', nameZh: '现在时' } },
  drafts: [], marks: [], choices: [], completed: null, answered: [], criteria: names.map((nameFr) => ({ nameFr, maxPoints: 3, values: [0, .5, 2, 3] })) })
function renderWriting(data = fixture(), records?: RecordsState['records']) {
  const refresh = vi.fn(), callbacks: (() => Promise<void>)[] = []
  const context: RecordsState = { recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordReading: vi.fn(), recordFluency: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn(), registerBeforeFlush: (fn) => { callbacks.push(fn); return () => {} }, ...(records ? { records } : {}) }
  const view = render(<RecordsContext.Provider value={context}><TaskWriting data={data} refresh={refresh} /></RecordsContext.Provider>)
  return { ...view, user: userEvent.setup(), refresh, callbacks }
}
beforeEach(() => {
  sessionStorage.clear(); vi.clearAllMocks()
  vi.mocked(tasksApi.draft).mockImplementation((_id, text) => Promise.resolve({ ...base, type: 'draft', version: 1, text }))
  vi.mocked(tasksApi.check).mockResolvedValue({ words: 5, sentences: 1, lengthOk: false, chunks: [{ id: 'chunk-one', used: false }, { id: 'chunk-two', used: true }], overlaps: [{ start: 0, end: 8 }] })
  vi.mocked(tasksApi.mark).mockResolvedValue({ ...base, markId: 'mark', version: 1 } as TaskMark)
  vi.mocked(tasksApi.self).mockResolvedValue({ ...base, markId: 'self', version: 1 } as TaskMark)
})
afterEach(cleanup)
it('only checks locally until clicked, does not block a short draft, and marks by task ID after saving', async () => {
  const { user } = renderWriting()
  fireEvent.change(screen.getByRole('textbox', { name: '你的稿子' }), { target: { value: 'Texte de mon jardin.' } })
  // Under the draft: one line, with only what is not met yet; the full list is behind 检查详情.
  const line = (await screen.findByText('长度还不符合要求')).closest('p')!
  expect(line).toHaveTextContent(/现在 5 词 · 1 句/u)
  expect(line.querySelectorAll('.v8-tag')).toHaveLength(3)
  expect(within(line).getByText(/^还没用上：/u)).toBeVisible()
  expect(within(line).getByText('1 处连续 8 词与材料重合')).toBeVisible()
  expect(screen.getByText('带着微笑：已找到')).not.toBeVisible()
  await user.click(screen.getByText('检查详情'))
  expect(screen.getByText('带着微笑：已找到')).toBeVisible()
  expect(screen.getByText(/连续 8 词与材料重合，可试着换成自己的话/u)).toBeVisible()
  expect(screen.getByText('检查只作提醒，可以继续交稿。')).toBeVisible()
  // What a marking sends is said on request, beside the buttons.
  expect(screen.getByText(/点击批改后会发送稿子、任务要求和评分表/u)).not.toBeVisible()
  expect(tasksApi.mark).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '请 AI 批改' }))
  await waitFor(() => expect(tasksApi.mark).toHaveBeenCalledWith('task-test', false, expect.any(AbortSignal)))
  expect(tasksApi.draft).toHaveBeenCalledWith('task-test', 'Texte de mon jardin.')
  // No saved choice: a new archive redoes with DeepSeek.
  await user.click(screen.getByRole('button', { name: '请 DeepSeek 再批改一遍' }))
  await waitFor(() => expect(tasksApi.mark).toHaveBeenLastCalledWith('task-test', true, expect.any(AbortSignal)))
  await user.click(screen.getByText('会发送什么'))
  expect(screen.getByText(/首次批改用 DeepSeek，再批改用设置里选的服务。/)).toBeVisible()
  expect(screen.queryByText(/推理强度/)).not.toBeInTheDocument()
})
it('names the redo after the chosen service, shows its progress, and lists each mark by its real source', async () => {
  const data = fixture()
  data.drafts = [{ ...base, type: 'draft', version: 1, text: 'Je regarde le jardin.' }]
  const mark = (markId: string, provider: TaskMark['provider'], model: string | null): TaskMark => ({ ...base, type: 'marked', markId, version: 1, provider, model, reasoningEffort: 'high', score: 10, total: 15,
    criteria: names.map((nameFr) => ({ nameFr, maxPoints: 3, points: 2, reasonZh: '自编理由。' })), corrections: [], requirements: [], adviceZh: '继续写。' })
  data.marks = [mark('flash', 'deepseek', 'deepseek-flash'), mark('old-codex', 'codex', 'gpt-6-astra'), mark('redo', 'deepseek', 'deepseek-v4-pro')]
  let finish!: (value: TaskMark) => void
  vi.mocked(tasksApi.mark).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const { user } = renderWriting(data, { settings: { dailyMinutes: 35, generationService: 'deepseek' } } as RecordsState['records'])
  expect(screen.queryByRole('button', { name: '请 Codex 再批改一遍' })).not.toBeInTheDocument()
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['第 1 版 · DeepSeek · 10/15', '第 1 版 · Codex · 10/15', '第 1 版 · DeepSeek · 10/15'])
  await user.click(screen.getByRole('button', { name: '请 DeepSeek 再批改一遍' }))
  expect(await screen.findByRole('button', { name: 'DeepSeek 正在批改…' })).toBeDisabled()
  expect(tasksApi.mark).toHaveBeenLastCalledWith('task-test', true, expect.any(AbortSignal))
  act(() => { finish({ ...base, markId: 'redo', version: 1 } as TaskMark) })
  expect(await screen.findByRole('button', { name: '请 AI 批改' })).toBeEnabled()
})
it('with Claude chosen, the redo button stays clickable and shows the missing-key error', async () => {
  vi.mocked(tasksApi.mark).mockRejectedValueOnce(new Error('还没有 Claude 密钥，请在「设置 › AI 服务」粘贴密钥后再试。'))
  const { user } = renderWriting(fixture(), { settings: { dailyMinutes: 35, generationService: 'claude' } } as RecordsState['records'])
  fireEvent.change(screen.getByRole('textbox', { name: '你的稿子' }), { target: { value: 'Texte.' } })
  await user.click(screen.getByRole('button', { name: '请 Claude 再批改一遍' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('还没有 Claude 密钥')
  expect(tasksApi.mark).toHaveBeenCalledWith('task-test', true, expect.any(AbortSignal))
})
it('uses the same discrete self grid, saves a draft first and never asks AI', async () => {
  const { user, refresh } = renderWriting()
  await user.click(screen.getByRole('button', { name: '按评分表自评' }))
  for (const select of screen.getAllByRole('combobox')) await user.selectOptions(select, '2')
  await user.click(screen.getByRole('button', { name: '保存自评' }))
  await waitFor(() => expect(tasksApi.self).toHaveBeenCalledWith('task-test', 1, [2, 2, 2, 2, 2]))
  expect(tasksApi.mark).not.toHaveBeenCalled(); expect(refresh).toHaveBeenCalled()
})
it('shows every criterion and requirement, persists independent accept/reject decisions', async () => {
  const data = fixture()
  data.drafts = [{ ...base, type: 'draft', version: 1, text: 'Je regarde le jardin.' }]
  data.marks = [{ ...base, type: 'marked', markId: 'marked', version: 1, provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high', score: 10, total: 15,
    criteria: names.map((nameFr) => ({ nameFr, maxPoints: 3, points: 2, reasonZh: '自编理由。' })),
    corrections: [{ original: 'regarde', corrected: 'vois', type: 'vocabulaire', explanationZh: '自编测试改法。' }], requirements: [{ id: 'chunk-one', used: true, noteZh: '已用上。' }], adviceZh: '继续写。' }]
  const { user } = renderWriting(data)
  const result = screen.getByRole('region', { name: '任务批改结果' })
  expect(result).toHaveTextContent('10 / 15'); expect(result).toHaveTextContent('有某种倾向：用了')
  expect(within(result).getAllByText('自编理由。')).toHaveLength(5)
  const group = within(result).getByRole('group', { name: '第 1 处修改' })
  await user.click(within(group).getByRole('button', { name: '接受' }))
  expect(tasksApi.choice).toHaveBeenCalledWith('task-test', 'marked', 0, true)
  await user.click(within(group).getByRole('button', { name: '不接受' }))
  expect(tasksApi.choice).toHaveBeenLastCalledWith('task-test', 'marked', 0, false)
})
it('flushes the most recent draft before native quit and keeps draft storage on a save failure', async () => {
  const { callbacks, user } = renderWriting()
  fireEvent.change(screen.getByRole('textbox', { name: '你的稿子' }), { target: { value: 'Dernière version.' } })
  await act(async () => { await callbacks.at(-1)!() })
  expect(tasksApi.draft).toHaveBeenLastCalledWith('task-test', 'Dernière version.')
  vi.mocked(tasksApi.draft).mockRejectedValue(new Error('磁盘暂不可写'))
  fireEvent.change(screen.getByRole('textbox', { name: '你的稿子' }), { target: { value: 'Version à garder.' } })
  await user.click(screen.getByRole('button', { name: '保存稿子' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('磁盘暂不可写')
  expect(sessionStorage.getItem('tasks10:task-test')).toBe('Version à garder.')
})
it('keeps separate local drafts for a synthesis material replacement', () => {
  const data = fixture()
  data.task.rung = 5
  sessionStorage.setItem(`tasks10:task-test:${data.task.at}`, 'Ancienne paire.')
  const rendered = renderWriting(data)
  expect(screen.getByRole('textbox', { name: '你的稿子' })).toHaveValue('Ancienne paire.')
  rendered.unmount()
  data.task.at = '2026-11-06T01:00:00Z'
  renderWriting(data)
  expect(screen.getByRole('textbox', { name: '你的稿子' })).toHaveValue('')
  expect(sessionStorage.getItem('tasks10:task-test:2026-11-06T00:00:00Z')).toBe('Ancienne paire.')
})

it('explains missing listening comparison text without blocking marking or claiming no copying', async () => {
  vi.mocked(tasksApi.check).mockResolvedValue({ words: 5, sentences: 1, lengthOk: false, chunks: [], overlaps: [], comparisonAvailable: false })
  const data = fixture(); data.task.material = { kind: 'listening-track', id: 'latelier-a1', media: 'audio-1' }
  const { user } = renderWriting(data)
  fireEvent.change(screen.getByRole('textbox', { name: '你的稿子' }), { target: { value: 'Mon propre texte.' } })
  await user.click(await screen.findByText('检查详情'))
  expect(screen.getByText('这份材料没有可比对的文字')).toBeVisible()
  expect(screen.queryByText('没有发现连续 8 词与材料重合。')).toBeNull()
  expect(screen.queryByText(/处连续 8 词与材料重合$/u)).toBeNull()
  await user.click(screen.getByRole('button', { name: '请 AI 批改' }))
  await waitFor(() => expect(tasksApi.mark).toHaveBeenCalledWith('task-test', false, expect.any(AbortSignal)))
})
