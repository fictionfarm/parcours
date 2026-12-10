import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MaterialPractice } from './MaterialPractice'
import { MaterialPromptsPanel } from './MaterialPrompts'
import { requestMaterialPrompts, requestMaterialQuestions } from './questionsStream'
import { MaterialPromptLoader } from './MaterialPromptLoader'
import { materialApi } from '../api'
import { RfiTranscript } from './RfiTranscript'
import type { MaterialPrompts } from './types'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
vi.mock('./questionsStream', () => ({ requestMaterialQuestions: vi.fn(), requestMaterialPrompts: vi.fn() }))
const input = { kind: 'rfi' as const, pageUrl: 'https://francaisfacile.rfi.fr/fr/podcasts/test/episode' }
const material = { kind: 'rfi' as const, id: 'rfi-invented', label: 'Atelier inventé', range: { unit: 'character' as const, from: 0, to: 100 } }
const empty: MaterialPrompts = { status: 'empty', material, level: 'A1', accuracy: 'original', returnTo: '/listening' }
const result: MaterialPrompts = { ...empty, status: 'ready', prompts: [
  { id: 'test-writing', kind: 'writing', questionFr: 'Décrivez votre atelier.', explanationZh: '描述你的工作室。', anglesZh: ['你会带什么？'], words: 40,
    evidence: ['Léa arrive à l’atelier.'], positions: [{ start: 0, end: 22 }], sourceRef: { kind: 'rfi', id: material.id, label: material.label } },
] }
beforeEach(() => {
  vi.mocked(requestMaterialQuestions).mockReset().mockResolvedValue({ status: 'empty', material, level: 'A1' })
  vi.mocked(requestMaterialPrompts).mockReset().mockResolvedValue(empty)
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('with Codex saved from before, neither panel offers to draft: a note leads to 设置 and nothing is sent', async () => {
  const user = userEvent.setup()
  const codex = { records: { settings: { generationService: 'codex' } } } as RecordsState
  render(<RecordsContext.Provider value={codex}><MemoryRouter><MaterialPractice input={input} onClose={vi.fn()} onLocate={vi.fn()} /></MemoryRouter></RecordsContext.Provider>)
  expect(await screen.findByText(/以前选的 Codex 不再提供/u)).toHaveTextContent('里重选一个服务后，可以出题。')
  expect(screen.queryByRole('button', { name: /开始出题|换一组/u })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '写作和口语题' }))
  await waitFor(() => expect(screen.getAllByText(/以前选的 Codex 不再提供/u)).toHaveLength(2))
  expect(screen.queryByRole('button', { name: /出写作题和口语题|换一组写作和口语题/u })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
  expect(screen.queryByText(/发给 Codex/u)).not.toBeInTheDocument()
  // Only the two local cache reads.
  expect(vi.mocked(requestMaterialQuestions).mock.calls.map((call) => call[1])).toEqual([true])
  expect(vi.mocked(requestMaterialPrompts).mock.calls.map((call) => call[1])).toEqual([true])
})
it('switches independently from practice and only generates on an explicit click', async () => {
  const user = userEvent.setup()
  const onLocate = vi.fn()
  render(<MemoryRouter><MaterialPractice input={input} onClose={vi.fn()} onLocate={onLocate} /></MemoryRouter>)
  await screen.findByRole('button', { name: '开始出题' })
  expect(requestMaterialPrompts).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '写作和口语题' }))
  const start = await screen.findByRole('button', { name: '出写作题和口语题' })
  expect(vi.mocked(requestMaterialPrompts).mock.calls[0][1]).toBe(true)
  vi.mocked(requestMaterialPrompts).mockResolvedValueOnce(result)
  await user.click(start)
  expect(requestMaterialPrompts).toHaveBeenCalledTimes(2)
  expect(vi.mocked(requestMaterialPrompts).mock.calls[1][0]).toEqual({ ...input, refresh: false })
  const link = await screen.findByRole('link', { name: '去写这题' })
  expect(link).toHaveFocus()
  expect(link).toHaveAttribute('href', '/writing?prompt=test-writing&back=%2Flistening%3Fgroup%3Drfi')
  await user.click(screen.getByText('查看主题依据'))
  const locate = screen.getByRole('button', { name: '定位原文依据' })
  locate.focus(); await user.keyboard('{Enter}')
  expect(onLocate).toHaveBeenCalledWith({ start: 0, end: 22 }, 'Léa arrive à l’atelier.')
  expect(locate).toHaveFocus()
  await user.click(screen.getByRole('button', { name: '练习题' }))
  expect(screen.getByRole('button', { name: '开始出题' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '写作和口语题' }))
  expect(screen.getByRole('link', { name: '去写这题' })).toBeVisible()
  expect(requestMaterialPrompts).toHaveBeenCalledTimes(2)
})
it('shows cached, partial, insufficient and retry states and ignores a cancelled late response', async () => {
  const user = userEvent.setup()
  vi.mocked(requestMaterialPrompts).mockResolvedValueOnce({ ...empty, status: 'insufficient', message: '这次没出成，可以重试。' })
  render(<MemoryRouter><MaterialPromptsPanel input={input} onLocate={vi.fn()} /></MemoryRouter>)
  const retry = await screen.findByRole('button', { name: '重试出写作题和口语题' })
  let done!: (value: MaterialPrompts) => void
  let signal: AbortSignal | undefined
  vi.mocked(requestMaterialPrompts).mockImplementationOnce((_input, _cache, current, progress) => {
    signal = current; progress?.({ stage: 'drafting' }); return new Promise((resolve) => { done = resolve })
  })
  await user.click(retry)
  expect(screen.queryByText('这次没出成，可以重试。')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('出写作题和口语题…')
  await user.click(screen.getByRole('button', { name: '取消出题' }))
  expect(signal?.aborted).toBe(true)
  await act(() => { done(result); return Promise.resolve() })
  expect(screen.queryByRole('link', { name: '去写这题' })).not.toBeInTheDocument()
  vi.mocked(requestMaterialPrompts).mockResolvedValueOnce({ ...result, cached: true, message: '只保留了这一道。' })
  await user.click(screen.getByRole('button', { name: '重试出写作题和口语题' }))
  expect(await screen.findByText('已读取本机缓存。')).toBeVisible()
  expect(screen.getByText('只保留了这一道。')).toBeVisible()
})
it('opens items only from local cache and provides a safe return when missing', async () => {
  vi.spyOn(materialApi, 'prompt').mockRejectedValue(new Error('这道题的本机缓存不在了，请回到材料重新出题。'))
  render(<MemoryRouter><MaterialPromptLoader id="missing" kind="writing" back="https://example.com">{() => <p>should not render</p>}</MaterialPromptLoader></MemoryRouter>)
  expect(await screen.findByRole('alert')).toHaveTextContent('回到材料重新出题')
  expect(screen.getByRole('link', { name: '回到材料重新出题' })).toHaveAttribute('href', '/library')
  expect(materialApi.prompt).toHaveBeenCalledWith('missing', expect.any(AbortSignal))
  expect(requestMaterialPrompts).not.toHaveBeenCalled()
})
it('outlines material evidence independently of blind highlights, retaining control focus and exact text', async () => {
  const text = '🎭 Léa aime l’e\u0301cole. Elle arrive. Fin.'
  const locate = { evidence: "Léa aime l'école. Elle arrive.", serial: 1 }
  const view = render(<><button>定位</button><RfiTranscript text={text} blindEvidence={['Elle arrive.']} /></>)
  screen.getByRole('button').focus()
  view.rerender(<><button>定位</button><RfiTranscript text={text} blindEvidence={['Elle arrive.']} located={locate} /></>)
  expect(screen.getByRole('button')).toHaveFocus()
  const marked = document.querySelector('.material5-rfi-evidence')!
  expect(marked.querySelector('mark')).toHaveTextContent('Elle arrive.')
  expect(marked.textContent?.replace('1', '')).toBe('Léa aime l’e\u0301cole. Elle arrive.')
  // eslint-disable-next-line @typescript-eslint/unbound-method -- asserted mock, never invoked detached
  await waitFor(() => expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' }))
})
