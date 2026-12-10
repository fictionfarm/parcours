import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { createReadingLookups, ReadingLookupsContext } from '../learn/readingLookups'
import { LITERATURE, nextReadingSection } from '../learn/reading'
import type { LearnRecords, ReadingInput } from '../learn/types'
import { ParagraphExplanations, ReadingParagraph } from '../reading/Paragraph'
import { LiteratureReaderPage } from './LiteratureReader'

const records: LearnRecords = { directory: '/tmp/reading-test', attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [], settings: { dailyMinutes: 15, reasoningEffort: 'medium' } }
const scrollIntoView = vi.fn()
const context = (changes: Partial<RecordsState> = {}): RecordsState => ({
  records, recordMaterialAttempt: vi.fn(), recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn(), ...changes,
})
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = scrollIntoView.mockClear()
  HTMLElement.prototype.scrollTo = vi.fn()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function paragraphs(changes: Partial<RecordsState> = {}) {
  render(<RecordsContext.Provider value={context(changes)}><ParagraphExplanations title="Titre">
    <ReadingParagraph text="Il vient." number={1} /><ReadingParagraph text="Elle parle." number={2} />
  </ParagraphExplanations></RecordsContext.Provider>)
}

describe('paragraph explanations (DOM simulation)', () => {
  it('flags the displayed provider cache, waits for explicit expansion and keeps Claude after another flag', async () => {
    let finish!: (answer: api.ParagraphExplanation) => void
    const corrected: api.ParagraphExplanation = { provider: 'claude', cacheKey: 'b'.repeat(64), meaningZh: '重新生成的讲解。', notes: [] }
    const explain = vi.spyOn(api, 'explainParagraph').mockResolvedValueOnce({ provider: 'deepseek', cacheKey: 'a'.repeat(64), meaningZh: '第一次讲解。', notes: [] })
      .mockImplementationOnce((_text, _title, _signal, onProvider) => { onProvider?.('claude'); return new Promise((resolve) => { finish = resolve }) })
      .mockResolvedValue(corrected)
    const flagItem = vi.fn().mockRejectedValueOnce(new Error('缓存没有清除，请重试。')).mockResolvedValue(undefined)
    const user = userEvent.setup()
    paragraphs({ flagItem })
    const trigger = screen.getByRole('button', { name: '讲解第 1 段' })
    await user.click(trigger)
    expect(screen.getByText('DeepSeek 讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
    await user.type(screen.getByRole('textbox', { name: '讲解问题备注（可选）' }), '原文并没有省略 être。')
    await user.click(screen.getByRole('button', { name: '这条讲解有问题' }))
    expect(screen.getByRole('alert')).toHaveTextContent('缓存没有清除')
    expect(screen.queryByText('已标记，下次展开会重新讲解。')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '这条讲解有问题' }))
    expect(flagItem).toHaveBeenLastCalledWith({ itemId: `explain:${'a'.repeat(64)}`, note: '原文并没有省略 être。' })
    expect(screen.getByRole('status')).toHaveTextContent('已标记，下次展开会重新讲解。')
    expect(screen.queryByText('第一次讲解。')).not.toBeInTheDocument()
    expect(explain).toHaveBeenCalledOnce()
    await user.click(trigger)
    expect(explain).toHaveBeenCalledOnce()
    await user.click(trigger)
    expect(screen.getByRole('status')).toHaveTextContent('Claude 正在重新讲解…')
    await act(async () => { finish(corrected); await Promise.resolve() })
    expect(await screen.findByText('重新生成的讲解。')).toBeVisible()
    expect(screen.getByText('Claude 重新讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
    expect(explain).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('button', { name: '这条讲解有问题' }))
    expect(flagItem).toHaveBeenLastCalledWith({ itemId: `explain:${'b'.repeat(64)}` })
    await user.click(trigger)
    await user.click(trigger)
    expect(await screen.findByText('Claude 重新讲解 · 讲解由 AI 生成，可能有错。')).toBeVisible()
    expect(explain).toHaveBeenCalledTimes(3)
  })
  it('a paragraph Codex would redo asks for a new choice in 设置 instead of sending it, and tries again on the next opening', async () => {
    const explain = vi.spyOn(api, 'explainParagraph').mockRejectedValueOnce(new api.CodexRetiredError())
      .mockResolvedValue({ provider: 'claude', cacheKey: 'b'.repeat(64), meaningZh: '重新生成的讲解。', notes: [], redo: true })
    const user = userEvent.setup()
    paragraphs()
    const trigger = screen.getByRole('button', { name: '讲解第 1 段' })
    await user.click(trigger)
    expect(await screen.findByText(/以前选的 Codex 不再提供/u)).toBeVisible()
    expect(screen.getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '重试讲解' })).not.toBeInTheDocument()
    await user.click(trigger)
    await user.click(trigger)
    expect(await screen.findByText('重新生成的讲解。')).toBeVisible()
    expect(screen.queryByText(/以前选的 Codex 不再提供/u)).not.toBeInTheDocument()
    expect(explain).toHaveBeenCalledTimes(2)
  })
  it('uses the saved provider status for the waiting message on a newly opened reader', async () => {
    vi.spyOn(api, 'explainParagraph').mockImplementation((_text, _title, _signal, onProvider) => {
      onProvider?.('claude')
      return new Promise(() => undefined)
    })
    const user = userEvent.setup()
    paragraphs()
    await user.click(screen.getByRole('button', { name: '讲解第 1 段' }))
    expect(screen.getByRole('status')).toHaveTextContent('Claude 正在重新讲解…')
  })
  it('sends only the explicitly opened paragraph, reuses the answer and closes the current paragraph with Esc', async () => {
    const explain = vi.spyOn(api, 'explainParagraph').mockResolvedValue({ provider: 'deepseek', cacheKey: 'a'.repeat(64), meaningZh: '他来了。', notes: [{ fr: 'vient', zh: '现在时。' }] })
    const user = userEvent.setup()
    paragraphs()
    expect(explain).not.toHaveBeenCalled()
    const first = screen.getByRole('button', { name: '讲解第 1 段' })
    first.focus()
    await user.keyboard('{Enter}')
    expect(explain).toHaveBeenCalledWith('Il vient.', 'Titre', expect.any(AbortSignal), expect.any(Function))
    expect(await screen.findByText('他来了。')).toBeVisible()
    expect(first).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('vient')).toHaveAttribute('lang', 'fr')
    await user.keyboard('{Enter}')
    expect(screen.getByText('他来了。')).not.toBeVisible()
    await user.keyboard('{Enter}')
    expect(explain).toHaveBeenCalledOnce()
    const second = screen.getByRole('button', { name: '讲解第 2 段' })
    await user.click(second)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(explain).toHaveBeenCalledTimes(2)
    await user.keyboard('{Escape}')
    expect(second).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveFocus()
  })
  it('shows the service reason locally and retries only when requested', async () => {
    const explain = vi.spyOn(api, 'explainParagraph').mockRejectedValueOnce(new Error('DeepSeek 额度已经用完，请充值后重试。')).mockResolvedValue({ provider: 'deepseek', cacheKey: 'a'.repeat(64), meaningZh: '他来了。', notes: [] })
    const user = userEvent.setup()
    paragraphs()
    await user.click(screen.getByRole('button', { name: '讲解第 1 段' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('DeepSeek 额度已经用完，请充值后重试。')
    await user.click(screen.getByRole('button', { name: '重试讲解' }))
    expect(await screen.findByText('他来了。')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('语法')).not.toBeInTheDocument()
    expect(explain).toHaveBeenCalledTimes(2)
  })
  it('cancels an in-flight explanation when leaving the reader', () => {
    const explain = vi.spyOn(api, 'explainParagraph').mockReturnValue(new Promise(() => undefined))
    paragraphs()
    fireEvent.click(screen.getByRole('button', { name: '讲解第 1 段' }))
    expect(screen.getByRole('status')).toHaveTextContent('正在讲解')
    cleanup()
    expect(explain.mock.calls[0][2]?.aborted).toBe(true)
  })
})

describe('literature reading session', () => {
  it('scrolls without focusing the first paragraph, keeps a failed save and retries the same section before returning today', async () => {
    const save = vi.fn<(record: ReadingInput) => Promise<void>>().mockRejectedValueOnce(new Error('磁盘暂时不可写。')).mockResolvedValue(undefined)
    const tracker = createReadingLookups()
    const section = nextReadingSection([], 'A1')!
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={[`/library/literature/${LITERATURE[0].id}?source=today`]}>
      <RecordsContext.Provider value={context({ recordReading: save })}><ReadingLookupsContext.Provider value={tracker}>
        <Routes><Route path="/library/literature/:id" element={<LiteratureReaderPage />} /><Route path="/" element={<h1>今天</h1>} /></Routes>
      </ReadingLookupsContext.Provider></RecordsContext.Provider>
    </MemoryRouter>)
    expect(document.querySelector('.reading3-range.is-today')).not.toHaveFocus()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    expect(document.querySelectorAll('.reading3-range.is-today')).toHaveLength(section.to - section.from + 1)
    act(() => { tracker.start()(); tracker.start()() })
    await user.click(screen.getByRole('button', { name: '今天读完了' }))
    expect(screen.getByRole('alert')).toHaveTextContent('磁盘暂时不可写')
    expect(screen.queryByRole('heading', { name: '今天' })).not.toBeInTheDocument()
    expect(save.mock.calls[0][0]).toMatchObject({ kind: 'section', source: 'literature', docId: section.doc.id, from: section.from, to: section.to, words: section.words, lookups: 2 })
    await user.click(screen.getByRole('button', { name: '重试保存阅读记录' }))
    expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0])
    expect(await screen.findByRole('heading', { name: '今天' })).toBeInTheDocument()
  })
})
