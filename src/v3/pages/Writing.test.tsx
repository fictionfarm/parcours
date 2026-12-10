import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parentFor } from '../shell/navigation'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { learnApi, listeningApi, writingApi } from '../api'
import { RecordsProvider } from '../learn/records'
import { DAILY_WRITING_REQUIREMENT, recommendedConnecteurs, SUJETS, writingReviewItems } from '../learn/writing'
import type { LearnRecords, WritingRecord, WritingResult } from '../learn/types'
import { WritingPage } from './Writing'
import { TodayPage } from './Today'
import { PracticeOutputPage, PracticePage } from './Practice'
import { MeArchivePage as MePage } from './Me'
import { TodayPlanContext, calculateTodayPlan } from '../learn/useTodayPlan'
import { emptyRecords, fixtureBook } from '@/learn/mainlineFixture'
import type { Textbook } from '../textbook/types'
import { SessionPage } from './Session'

const text = 'Je suis allé au cinéma. Le film sont intéressant. ' + 'Je pense que les films nous aident à comprendre le monde. '.repeat(3)
const result: WritingResult = { provider: 'deepseek', corrections: [
  { original: 'allé', corrected: 'allée', type: 'accord', explanationZh: '这里的主语是女性。' },
  { original: 'sont', corrected: 'est', type: 'conjugaison', explanationZh: '主语是单数。' },
], structure: { problematique: false, arguments: 1, exemples: true, connecteurs: ['Je pense que'], conclusion: false, adviceZh: '例子可以再具体一点。' }, correctedText: text.replace('allé', 'allée').replace('sont', 'est') }
let records: LearnRecords
beforeEach(() => {
  sessionStorage.clear()
  HTMLElement.prototype.scrollIntoView = vi.fn()
  records = { directory: '/tmp/writing-ui', settings: { dailyMinutes: 35, reasoningEffort: 'medium', generationService: 'claude' }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  vi.spyOn(learnApi, 'records').mockImplementation(() => Promise.resolve(structuredClone(records)))
  vi.spyOn(listeningApi, 'next').mockRejectedValue(new Error('RFI 暂时连不上，今天先精读。'))
  vi.spyOn(listeningApi, 'preview').mockRejectedValue(new Error('offline'))
  // Like the server: a redo comes from the service saved in settings (Claude here; a new archive starts on DeepSeek).
  vi.spyOn(writingApi, 'correct').mockImplementation((_consigne, _text, redo) => Promise.resolve({ ...result,
    provider: redo && records.settings.generationService !== 'deepseek' ? 'claude' : 'deepseek' }))
  vi.spyOn(learnApi, 'addWriting').mockImplementation((record) => {
    const saved = { ...record, at: new Date().toISOString() }
    records.writing.push(saved)
    return Promise.resolve(saved)
  })
  vi.spyOn(learnApi, 'addAttempt').mockImplementation((record) => Promise.resolve({ ...record, at: new Date().toISOString() }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function open(path = '/writing?mode=today') {
  return render(<MemoryRouter initialEntries={[path]}><RecordsProvider><Routes>
    <Route path="/writing" element={<WritingPage />} />
    <Route path="/" element={<TodayPage />} />
    <Route path="/practice" element={<PracticePage />} />
    <Route path="/practice/output" element={<PracticeOutputPage />} />
    <Route path="/me" element={<MePage />} />
    <Route path="/session" element={<SessionPage />} />
  </Routes></RecordsProvider></MemoryRouter>)
}
async function submit() {
  fireEvent.change(await screen.findByRole('textbox', { name: '你的习作' }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 批改' }))
  const heading = await screen.findByRole('heading', { name: '批改结果' })
  await waitFor(() => expect(heading).toHaveFocus())
}
function savedPiece(): WritingRecord {
  return { kind: 'piece', mode: 'daily', sujetId: 'w-01', text, words: 42, seconds: 50, sessionId: 'w-old', at: new Date().toISOString(),
    provider: result.provider, corrections: result.corrections.map((correction) => ({ ...correction, accepted: true })), structure: result.structure }
}

describe('mainline writing chunks', () => {
  const withChunks = (): Textbook => ({ ...fixtureBook('latelier-a1', ['0']), chunks: ['Avec le sourire', 'Près d’ici', 'Tout doucement', 'Sans hésiter'].map((fr, i) => ({
    id: `textbook:latelier-a1:authored-${i}`, fr, zh: `自编 ${i}`, exampleFr: `${fr}, Lina lit.`, level: 'A1' as const, source: { kind: 'textbook' as const, bookId: 'latelier-a1', unit: '0' } })) })
  function openWith(book: Textbook) {
    const plan = { ...calculateTodayPlan(emptyRecords(), '2026-10-29', [book]), books: [book] }
    return render(<MemoryRouter initialEntries={['/writing?book=latelier-a1&unit=0']}><RecordsProvider><TodayPlanContext.Provider value={plan}>
      <Routes><Route path="/writing" element={<WritingPage />} /></Routes></TodayPlanContext.Provider></RecordsProvider></MemoryRouter>)
  }
  it('suggests this unit’s chunks instead of general connectors', async () => {
    openWith(withChunks())
    await screen.findByRole('textbox', { name: '你的习作' })
    expect(within(screen.getByRole('group', { name: '本单元语块' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Avec le sourire', 'Près d’ici', 'Tout doucement'])
    expect(screen.queryByRole('group', { name: '推荐语块' })).not.toBeInTheDocument()
    expect(screen.queryByText('本单元还没有语块，先用通用衔接词。')).not.toBeInTheDocument()
  })
  it('falls back to general connectors and says so when the unit has no chunks', async () => {
    openWith(fixtureBook('latelier-a1', ['0']))
    await screen.findByRole('textbox', { name: '你的习作' })
    expect(within(screen.getByRole('group', { name: '推荐语块' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['et', 'D’abord,', 'J’aime'])
    expect(screen.getByText('本单元还没有语块，先用通用衔接词。')).toBeVisible()
  })
})
describe('writing flow', () => {
  it.each([
    ['A1', '/writing?book=latelier-a1&unit=0', ['et', 'D’abord,', 'J’aime']],
    ['A2', '/writing?book=latelier-a2&unit=1', ['et', 'D’abord,', 'J’aime']],
    ['B1', '/writing?mode=exam&sujet=w-01', recommendedConnecteurs(0).map((item) => item.fr)],
  ])('shows both connector panels for the subject level %s', async (level, path, expected) => {
    open(path)
    await screen.findByRole('textbox', { name: '你的习作' })
    expect(within(screen.getByRole('group', { name: '推荐语块' })).getAllByRole('button').map((button) => button.textContent)).toEqual(expected)
    fireEvent.click(screen.getByText('全部语块'))
    const panel = document.querySelector('.writing3-blocks')!
    if (level === 'A1') {
      expect(panel).toHaveTextContent('parce que')
      expect(panel).not.toHaveTextContent('Je pense que')
      expect(panel).not.toHaveTextContent('par exemple')
      expect(panel).not.toHaveTextContent('À mon avis,')
    } else if (level === 'A2') {
      expect(panel).toHaveTextContent('Je pense que')
      expect(panel).toHaveTextContent('par exemple')
      expect(panel).not.toHaveTextContent('À mon avis,')
    } else expect(panel).toHaveTextContent('À mon avis,')
  })
  it('sends only after a click, enforces half target and decisions, then returns to today with saved results', async () => {
    open()
    const field = await screen.findByRole('textbox', { name: '你的习作' })
    // The records request mounts the editor before its passive focus effect runs.
    await waitFor(() => expect(field).toHaveFocus())
    expect(screen.getByText('用本单元学过的表达写 40 词。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '交给 AI 批改' })).toBeDisabled()
    fireEvent.change(field, { target: { value: 'mot '.repeat(19) } })
    expect(screen.getByRole('button', { name: '交给 AI 批改' })).toBeDisabled()
    expect(writingApi.correct).not.toHaveBeenCalled()
    await submit()
    expect(writingApi.correct).toHaveBeenCalledWith(expect.stringContaining('Niveau A1, environ 40 mots'), text, false, 'medium', expect.any(AbortSignal))
    expect(vi.mocked(writingApi.correct).mock.calls[0][0]).not.toContain(DAILY_WRITING_REQUIREMENT)
    expect(vi.mocked(writingApi.correct).mock.calls[0][0]).toContain('Présentez-vous')
    expect(screen.getByRole('heading', { name: '批改结果' })).toHaveFocus()
    expect(screen.getAllByText('一段仿写不要求')).toHaveLength(2)
    expect([...document.querySelectorAll('.writing3-text mark')].map((mark) => mark.textContent)).toEqual(['allé', 'sont'])
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    fireEvent.click(within(screen.getByRole('group', { name: '第 1 处修改' })).getByRole('button', { name: '接受' }))
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    fireEvent.click(within(screen.getByRole('group', { name: '第 2 处修改' })).getByRole('button', { name: '不接受' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('heading', { name: /^今天$/ })).toBeInTheDocument()
    expect(records.writing[0].corrections.map((correction) => correction.accepted)).toEqual([true, false])
    expect(learnApi.addWriting).toHaveBeenCalledOnce()
  })
  it('replaces the result with the chosen service and clears all earlier decisions, with failures retrying it', async () => {
    open('/writing?mode=today&from=practice')
    await submit()
    fireEvent.click(screen.getByRole('button', { name: '全部接受' }))
    vi.mocked(writingApi.correct).mockRejectedValueOnce(new Error('Claude 未登录'))
    fireEvent.click(screen.getByRole('button', { name: '请 Claude 再批改一遍' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude 未登录')
    expect(screen.getByText(/DeepSeek 批改 ·/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试批改' }))
    await screen.findByText(/Claude 批改 ·/)
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByText('已选择 0 / 2 处，逐条选择后可以保存。')).toBeInTheDocument()
    expect(vi.mocked(writingApi.correct).mock.calls.map((call) => call[2])).toEqual([false, true, true])
    for (const [consigne] of vi.mocked(writingApi.correct).mock.calls) expect(consigne).toContain('Niveau A1')
    fireEvent.click(screen.getByRole('button', { name: '全部不接受' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('heading', { name: '写与说' })).toBeInTheDocument()
    expect(records.writing[0].provider).toBe('claude')
    expect(records.writing[0].corrections.every((correction) => !correction.accepted)).toBe(true)
  })
  it('offers no redo to a profile that still has Codex saved, and asks for a new choice instead of switching', async () => {
    records.settings.generationService = 'codex'
    open('/writing?mode=today&from=practice')
    await submit()
    expect(screen.queryByRole('button', { name: /再批改一遍/ })).not.toBeInTheDocument()
    expect(screen.getByText(/以前选的 Codex 不再提供/)).toBeInTheDocument()
    expect(writingApi.correct).toHaveBeenCalledOnce()
  })
  it('names the redo after the service chosen in settings: DeepSeek redo shows as DeepSeek', async () => {
    records.settings.generationService = 'deepseek'
    open('/writing?mode=today&from=practice')
    await submit()
    expect(screen.queryByRole('button', { name: '请 Claude 再批改一遍' })).not.toBeInTheDocument()
    let finish!: (value: WritingResult) => void
    vi.mocked(writingApi.correct).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    fireEvent.click(screen.getByRole('button', { name: '请 DeepSeek 再批改一遍' }))
    expect(await screen.findByText('DeepSeek 正在批改…')).toBeInTheDocument()
    expect(vi.mocked(writingApi.correct).mock.calls.at(-1)![2]).toBe(true)
    act(() => { finish({ ...result, provider: 'deepseek', correctedText: 'redo' }) })
    expect(await screen.findByText(/DeepSeek 批改 ·/)).toBeInTheDocument()
    expect(screen.queryByText(/Claude 批改/)).not.toBeInTheDocument()
  })
  it('with Claude chosen, the redo button can be pressed and shows the missing-key error', async () => {
    records.settings.generationService = 'claude'
    open('/writing?mode=today&from=practice')
    await submit()
    vi.mocked(writingApi.correct).mockRejectedValueOnce(new Error('还没有 Claude 密钥，请在「设置 › AI 服务」粘贴密钥后再试。'))
    fireEvent.click(screen.getByRole('button', { name: '请 Claude 再批改一遍' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('还没有 Claude 密钥')
    expect(vi.mocked(writingApi.correct).mock.calls.map((call) => call[2])).toEqual([false, true])
    expect(screen.getByText(/DeepSeek 批改 ·/)).toBeInTheDocument()
  })
  it('keeps failed saves and all choices in place for retry, without another model call', async () => {
    open()
    await submit()
    fireEvent.click(screen.getByRole('button', { name: '全部接受' }))
    vi.mocked(learnApi.addWriting).mockRejectedValueOnce(new Error('磁盘暂时不可写。'))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘暂时不可写')
    expect(records.writing).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
    await screen.findByRole('heading', { name: /^今天$/ })
    expect(records.writing).toHaveLength(1)
    expect(writingApi.correct).toHaveBeenCalledOnce()
    // Sent again under the same clientId: if the queue already saved it, the service answers the stored row.
    const sent = vi.mocked(learnApi.addWriting).mock.calls.map(([record]) => record.clientId)
    expect(sent).toHaveLength(2); expect(sent[0]).toEqual(expect.any(String)); expect(sent[1]).toBe(sent[0])
  })
  it('lists all exam subjects, marks written ones, supports outline/timer and checks full structure', async () => {
    records.writing = [savedPiece()]
    open('/writing?mode=exam')
    await screen.findByRole('heading', { name: '考试作文 · 选题' })
    const seen = new Set<string>()
    for (;;) {
      screen.getAllByRole('link', { name: /^写：/ }).forEach((link) => seen.add(link.getAttribute('href')!))
      const next = screen.getByRole('button', { name: '下一页' })
      if (next.hasAttribute('disabled')) break
      fireEvent.click(next)
    }
    expect(seen.size).toBe(30)
    while (!screen.getByRole('button', { name: '上一页' }).hasAttribute('disabled')) fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    expect(screen.getByText(/160 词 · 写过/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: `写：${SUJETS[0].titleFr}` }))
    expect(await screen.findByRole('timer', { name: '写作用时' })).toHaveTextContent('已用时 0:00')
    expect(screen.queryByText(DAILY_WRITING_REQUIREMENT)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '隐藏计时' }))
    expect(screen.queryByRole('timer')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '显示计时' }))
    const outline = screen.getByText('提纲（可选）')
    fireEvent.click(outline)
    expect(screen.getByRole('textbox', { name: '论点 1 + 例子' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: '你的习作' }), { target: { value: 'mot '.repeat(79) } })
    expect(screen.getByRole('button', { name: '交给 AI 批改' })).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: '你的习作' }), { target: { value: text.repeat(2) } })
    screen.getByRole('textbox', { name: '论点 1 + 例子' }).focus()
    await userEvent.setup().keyboard('{Enter}')
    expect(writingApi.correct).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '交给 AI 批改' }))
    await screen.findByRole('heading', { name: '批改结果' })
    expect(screen.queryByText('一段仿写不要求')).not.toBeInTheDocument()
    expect(writingApi.correct).toHaveBeenCalledWith(SUJETS[0].consigneFr, text.repeat(2), false, 'medium', expect.any(AbortSignal))
    expect(screen.getAllByText(/这个错又出现了/)).toHaveLength(2)
  })
  it('opens connector disclosures, supports Escape, and inserts accents at the cursor', async () => {
    open()
    const user = userEvent.setup()
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '你的习作' })
    fireEvent.change(field, { target: { value: 'ecole' } })
    field.setSelectionRange(0, 1)
    await user.click(screen.getByRole('button', { name: 'é' }))
    expect(field.value).toBe('école')
    expect(field).toHaveFocus()
    expect(field.selectionStart).toBe(1)
    const summary = screen.getByText('全部语块')
    summary.focus()
    // jsdom does not implement native summary Enter activation; the browser test covers it.
    fireEvent.click(summary)
    expect(summary.closest('details')).toHaveAttribute('open')
    await user.keyboard('{Escape}')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    await waitFor(() => expect(summary).toHaveFocus())
    expect(writingApi.correct).not.toHaveBeenCalled()
  })
  it('shows the focused recommendation and inserts it at the saved selection without a delayed focus callback', async () => {
    open()
    const user = userEvent.setup()
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '你的习作' })
    fireEvent.change(field, { target: { value: 'avant après' } })
    field.setSelectionRange(6, 11)
    const [item] = recommendedConnecteurs(0, 'A1')
    const group = screen.getByRole('group', { name: '推荐语块' })
    expect(within(group).getAllByRole('button')).toHaveLength(3)
    const button = within(group).getByRole('button', { name: item.fr })
    act(() => button.focus())
    expect(field).toHaveValue('avant après')
    const help = group.nextElementSibling as HTMLParagraphElement
    expect(help).toHaveTextContent(item.zh)
    expect(within(help).getByText(item.exampleFr)).toHaveAttribute('lang', 'fr')
    await user.keyboard('{Enter}')
    expect(field).toHaveValue(`avant ${item.fr}`)
    expect(field).toHaveFocus()
    expect(field.selectionStart).toBe(6 + item.fr.length)
    expect(help).toHaveTextContent(item.exampleFr)
    expect(writingApi.correct).not.toHaveBeenCalled()
  })
  it('inserts a phrase from the panel below the editor and restores panel focus on Escape', async () => {
    open()
    const user = userEvent.setup()
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '你的习作' })
    fireEvent.change(field, { target: { value: 'ici' } })
    field.setSelectionRange(0, 0)
    const summary = screen.getByText('全部语块')
    expect(field.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(summary)
    const button = within(screen.getByRole('group', { name: '说原因' })).getByRole('button', { name: 'parce que' })
    await user.click(button)
    expect(field).toHaveValue('parce que ici')
    expect(field).toHaveFocus()
    expect(field.selectionStart).toBe('parce que '.length)
    act(() => button.focus())
    await user.keyboard('{Escape}')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    await waitFor(() => expect(summary).toHaveFocus())
    expect(writingApi.correct).not.toHaveBeenCalled()
  })
  it('spaces a chunk after a typed word and keeps accents joined to the word', async () => {
    open('/writing?book=latelier-a1&unit=0')
    const user = userEvent.setup()
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '你的习作' })
    await user.type(field, 'Lyon')
    const group = screen.getByRole('group', { name: '推荐语块' })
    await user.click(within(group).getByRole('button', { name: 'J’aime' }))
    expect(field).toHaveValue('Lyon J’aime')
    await user.click(within(group).getByRole('button', { name: 'et' }))
    await user.click(within(group).getByRole('button', { name: 'D’abord,' }))
    await user.click(within(group).getByRole('button', { name: 'J’aime' }))
    expect(field).toHaveValue('Lyon J’aime et D’abord, J’aime')
    expect(field.selectionStart).toBe(field.value.length)
    await user.type(field, ' l')
    await user.click(screen.getByRole('button', { name: 'é' }))
    expect(field).toHaveValue('Lyon J’aime et D’abord, J’aime lé')
    expect(writingApi.correct).not.toHaveBeenCalled()
  })
  it('allows a result without corrections to save immediately', async () => {
    vi.mocked(writingApi.correct).mockResolvedValue({ ...result, corrections: [] })
    open()
    await submit()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })
  it('shows saved history and failed correction sentences in Me without sending the piece again', async () => {
    records.writing = [savedPiece()]
    const [review] = writingReviewItems(records.writing)
    records.attempts = [{ itemId: review.id, answer: 'allé', correct: false, ms: 100, at: new Date().toISOString(), kind: 'first', sessionId: 's' }]
    open('/me')
    fireEvent.click(await screen.findByRole('tab', { name: '写' }))
    await screen.findByText('改错句 2 道 · 2 道到期')
    fireEvent.click(screen.getByRole('tab', { name: '错题' }))
    expect(screen.getByText('Je suis allée au cinéma.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '写' }))
    fireEvent.click(screen.getByRole('link', { name: SUJETS[0].titleFr }))
    await screen.findByRole('heading', { name: '写过的习作' })
    expect(screen.getAllByText('已接受')).toHaveLength(2)
    expect(writingApi.correct).not.toHaveBeenCalled()
  })
  it('starts grammar with the marked correction and grades it through the existing answer flow', async () => {
    records.writing = [savedPiece()]
    open('/session?source=today')
    const answer = await screen.findByRole('textbox', { name: '你的改法' })
    // Named over the question and in the rail's list of what the group practises.
    expect(screen.getAllByText('你写过的句子').length).toBeGreaterThan(0)
    expect(document.querySelector('mark')).toHaveTextContent('allé')
    fireEvent.change(answer, { target: { value: 'ALLÉE' } })
    fireEvent.keyDown(answer, { key: 'Enter' })
    expect(screen.getByText('对了')).toBeInTheDocument()
    const attempt = vi.mocked(learnApi.addAttempt).mock.calls[0][0]
    expect(attempt.itemId).toMatch(/^wc-[a-f0-9]{12}$/)
    expect(attempt.correct).toBe(true)
    // Leaving is the toolbar's back control now (shell): from today's session it leads back to 今天.
    expect(parentFor('/session', '?source=today')).toEqual({ to: '/', label: '今天' })
  })
})

describe('11c window drafts', () => {
  it.each(['/writing?mode=today', '/writing?book=latelier-a1&unit=0', '/writing?mode=exam&sujet=w-01'])('restores the same subject after unmounting %s', async (path) => {
    const first = open(path)
    fireEvent.change(await screen.findByRole('textbox', { name: '你的习作' }), { target: { value: 'Voici mon jardin imaginaire.' } })
    if (path.includes('exam')) {
      fireEvent.click(screen.getByText('提纲（可选）'))
      fireEvent.change(screen.getByRole('textbox', { name: '论点 1 + 例子' }), { target: { value: 'Un exemple inventé.' } })
    }
    const key = Object.keys(sessionStorage).find((k) => k.startsWith('writing11c:'))!
    const saved = JSON.parse(sessionStorage.getItem(key)!) as { startedAt: number; sessionId: string }
    first.unmount(); open(path)
    expect(await screen.findByRole('textbox', { name: '你的习作' })).toHaveValue('Voici mon jardin imaginaire.')
    if (path.includes('exam')) {
      fireEvent.click(screen.getByText('提纲（可选）'))
      expect(screen.getByRole('textbox', { name: '论点 1 + 例子' })).toHaveValue('Un exemple inventé.')
    }
    expect(JSON.parse(sessionStorage.getItem(key)!)).toMatchObject(saved)
    expect(screen.getByText(/已暂存在本窗口/)).toBeVisible()
  })
  it('keeps a failed save draft, clears only after saved, and does not mix modes', async () => {
    const first = open('/writing?mode=today')
    await submit()
    const key = Object.keys(sessionStorage).find((k) => k.startsWith('writing11c:'))!
    vi.mocked(learnApi.addWriting).mockRejectedValueOnce(new Error('自编保存失败'))
    fireEvent.click(screen.getByRole('button', { name: '全部接受' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByRole('alert')
    expect(sessionStorage.getItem(key)).toContain('cinéma')
    fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
    await screen.findByRole('heading', { name: /^今天$/ })
    expect(sessionStorage.getItem(key)).toBeNull()
    first.unmount(); open('/writing?book=latelier-a1&unit=0')
    expect(await screen.findByRole('textbox', { name: '你的习作' })).toHaveValue('')
  })
  it('retains typed text and asks to submit before leaving when storage throws', async () => {
    open()
    const field = await screen.findByRole('textbox', { name: '你的习作' })
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: vi.fn() })
    fireEvent.change(field, { target: { value: 'Mon brouillon reste ici.' } })
    expect(field).toHaveValue('Mon brouillon reste ici.')
    expect(screen.getByRole('alert')).toHaveTextContent('请先交稿并保存，再离开')
  })
})

it('labels a unit self-introduction as a neutral short text, while retaining explicit letter genres', async () => {
  open('/writing?book=latelier-a1&unit=0')
  await screen.findByRole('textbox', { name: '你的习作' })
  // The level and genre are a tag on the subject panel beside the editor.
  expect(document.querySelector('.workspace5 h2 .v8-tag')).toHaveTextContent('A1 · 短文')
  expect(document.querySelector('.workspace5 h2 .v8-tag')).not.toHaveTextContent('信件')
  cleanup()
  open(`/writing?mode=exam&sujet=${SUJETS.find((sujet) => sujet.genre === 'lettre')!.id}`)
  await screen.findByRole('textbox', { name: '你的习作' })
  expect(document.querySelector('.workspace5 h2 .v8-tag')).toHaveTextContent('信件')
})
