import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { PruningDecision, PruningOverview } from '../../learn/pruning.mjs'
import { pruningApi } from '../api'
import { RecordsContext, type RecordsState } from './recordsContext'
import { PruningPanel } from './PruningPanel'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const decision: PruningDecision = { id: 'authored-decision', listId: '2026-11-06', candidateId: 'authored', object: { kind: 'chunk', id: 'authored-chunk', source: { kind: 'connecteur', group: 'authored' } }, action: 'retire', reason: '自编理由', at: '2026-11-06T00:00:00Z', executor: 'claude' }
const data: PruningOverview = { latest: { version: 1, id: '2026-11-06', generatedAt: decision.at, candidates: [], sources: [
  { key: 'authored', source: { kind: 'connecteur', group: 'authored' }, items: 1, firsts: 4, correct: 4, accuracy: 1 },
] }, decisions: [decision], display: { objects: { '["chunk","authored-chunk"]': 'En silence · 安静地' }, sources: { '["connecteur","authored"]': '自编语块' } } }
function setup() {
  const reload = vi.fn()
  const context: RecordsState = { reload, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), flush: vi.fn() }
  render(<RecordsContext.Provider value={context}><PruningPanel /></RecordsContext.Provider>)
  return reload
}
it('shows local status/source totals and restores with the keyboard, readback and focus recovery', async () => {
  const undo: PruningDecision = { ...decision, id: 'authored-undo', action: 'undo', undoOf: decision.id, executor: 'learner' }
  vi.spyOn(pruningApi, 'overview').mockResolvedValueOnce(data).mockResolvedValue({ ...data, decisions: [decision, undo] })
  const save = vi.spyOn(pruningApi, 'undo').mockResolvedValue(undo), reload = setup(), user = userEvent.setup()
  expect(await screen.findByText(/已执行 1 条/)).toBeVisible()
  expect(screen.getByRole('table')).toHaveTextContent('100%')
  await user.tab()
  expect(screen.getByRole('button', { name: '恢复En silence · 安静地' })).toHaveFocus()
  expect(screen.getByRole('table')).toHaveTextContent('自编语块')
  expect(screen.queryByText(/authored-chunk/)).toBeNull()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('目前没有生效的决定。')).toBeVisible()
  expect(save).toHaveBeenCalledWith(decision.id)
  expect(reload).toHaveBeenCalledOnce()
  expect(screen.getByRole('heading', { name: '修剪' })).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('已恢复')
})
it('keeps the decision and announces a failed save; an empty old profile stays usable', async () => {
  vi.spyOn(pruningApi, 'overview').mockResolvedValue(data)
  vi.spyOn(pruningApi, 'undo').mockRejectedValue(new Error('自编失败'))
  const reload = setup(), user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '恢复En silence · 安静地' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('自编失败')
  expect(screen.getByText('已会，不再复习')).toBeVisible()
  expect(reload).not.toHaveBeenCalled()
  cleanup()
  vi.mocked(pruningApi.overview).mockResolvedValue({ latest: null, decisions: [] })
  setup()
  expect(await screen.findByText('有作答记录后会生成第一份清单。')).toBeVisible()
})
it('renders the missing-content fallback with its ID', async () => {
  vi.spyOn(pruningApi, 'overview').mockResolvedValue({ ...data, display: undefined })
  setup()
  expect(await screen.findByRole('button', { name: '恢复已不在题库里的题 · authored-chunk' })).toBeVisible()
})
