import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { MaterialPractice, MaterialExercises } from './MaterialPractice'
import { requestMaterialQuestions } from './questionsStream'
import type { MaterialAttempt, MaterialQuestions, MaterialSubmission } from './types'
vi.mock('./questionsStream', () => ({ requestMaterialQuestions: vi.fn() }))
const input = { kind: 'literature' as const, id: 'invented', range: { from: 1, to: 2 } }
const material = { kind: 'literature' as const, id: 'invented', label: '自编文本', range: { unit: 'paragraph' as const, from: 1, to: 2 } }
const result: MaterialQuestions = { status: 'ready', level: 'A1', material, accuracy: 'original', groupId: 'group', questions: [
  { id: 'one', kind: 'comprehension', question: 'Qui arrive ?', options: ['Léa', 'Paul', 'Nora'], answer: 0, evidence: 'Léa arrive.', explanationZh: '原文说是 Léa。', grading: 'auto', position: { start: 0, end: 12, paragraph: 1 } },
  { id: 'two', kind: 'vocabulary', question: 'Que signifie « panier » ?', options: ['篮子', '雨伞', '树枝'], answer: 0, evidence: 'Il prend son panier.', explanationZh: 'panier 指篮子。', grading: 'auto', position: { start: 20, end: 40, paragraph: 2 } },
  { id: 'three', kind: 'rewrite', question: 'Récrivez avec avoir beau.', structure: 'a beau courir', sentence: 'Il court, mais il arrive tard.', referenceAnswer: 'Il a beau courir, il arrive tard.', evidence: 'Léa a beau courir, elle arrive tard.', explanationZh: '该结构表示尽管。', grading: 'self', position: { start: 41, end: 70, paragraph: 2 } },
] }
let submit: ReturnType<typeof vi.fn<(input: MaterialSubmission) => Promise<MaterialAttempt>>>
function setup() {
  const context: RecordsState = { recordMaterialAttempt: submit, recordAttempt: vi.fn(), recordReading: vi.fn(), recordFluency: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  const onLocate = vi.fn(), onClose = vi.fn()
  const view = render(<RecordsContext.Provider value={context}><MaterialPractice input={input} onClose={onClose} onLocate={onLocate} /></RecordsContext.Provider>)
  return { ...view, onLocate, onClose, user: userEvent.setup() }
}
beforeEach(() => {
  vi.mocked(requestMaterialQuestions).mockReset().mockResolvedValue({ status: 'empty', material, level: 'A1' })
  submit = vi.fn((input) => Promise.resolve({ id: `${input.sessionId}:${input.questionId}`, at: new Date().toISOString(), ...input,
    questionType: input.questionId === 'three' ? 'rewrite' : 'comprehension', material, level: 'A1', accuracy: 'original',
    grading: input.selfAssessment ? 'self' : 'auto', ...(input.selfAssessment ? {} : { correct: input.answer === '0' }) }))
})
afterEach(cleanup)
it('shows the expanded server range while keeping the original section in client requests', async () => {
  const expanded = { ...material, range: { unit: 'paragraph' as const, from: 1, to: 8 } }
  vi.mocked(requestMaterialQuestions).mockResolvedValueOnce({ status: 'empty', material: expanded, level: 'A1' })
    .mockResolvedValueOnce({ ...result, material: expanded })
  const { user } = setup()
  expect(await screen.findByText('第 1–8 段')).toBeVisible()
  expect(screen.queryByText('第 1–2 段')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '开始出题' }))
  expect(await screen.findByRole('heading', { name: 'Qui arrive ?' })).toBeVisible()
  expect(screen.getByText('第 1–8 段')).toBeVisible()
  expect(vi.mocked(requestMaterialQuestions).mock.calls.map(([request]) => request.range)).toEqual([input.range, input.range])
  expect(screen.getByRole('group', { name: '选择答案' })).toBeVisible()
})
it('only looks up cache on mount and announces each generation stage with cancellation', async () => {
  let signal: AbortSignal | undefined
  vi.mocked(requestMaterialQuestions).mockResolvedValueOnce({ status: 'empty', material, level: 'A1' }).mockImplementationOnce(async (_input, _cache, current, progress) => {
    signal = current
    progress?.({ stage: 'drafting' })
    return new Promise(() => {})
  })
  const { user } = setup()
  await screen.findByRole('button', { name: '开始出题' })
  expect(requestMaterialQuestions).toHaveBeenCalledTimes(1)
  expect(vi.mocked(requestMaterialQuestions).mock.calls[0][1]).toBe(true)
  await user.click(screen.getByRole('button', { name: '开始出题' }))
  expect(screen.getByRole('status')).toHaveTextContent('出题…')
  expect(screen.getByRole('list', { name: '出题进度' })).toHaveTextContent('准备原文出题核对盲猜过滤保存题组')
  await user.click(screen.getByRole('button', { name: '取消出题' }))
  expect(signal?.aborted).toBe(true)
  expect(screen.getByRole('status')).toHaveTextContent('已取消')
})
it('runs correct, incorrect, evidence location, rewrite self-assessment and summary through the keyboard', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValue({ ...result, cached: true })
  const { user, onLocate } = setup()
  await screen.findByRole('heading', { name: 'Qui arrive ?' })
  screen.getByRole('radio', { name: 'Léa' }).focus(); await user.keyboard(' ')
  await user.tab(); expect(screen.getByRole('button', { name: '确认答案' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(await screen.findByText('✓ 答对了')).toBeVisible()
  await waitFor(() => expect(screen.getByRole('button', { name: '下一题' })).toHaveFocus())
  screen.getByRole('button', { name: /定位原文依据/ }).focus(); await user.keyboard('{Enter}')
  expect(onLocate).toHaveBeenCalledWith({ start: 0, end: 12, paragraph: 1 }, 'Léa arrive.')
  screen.getByRole('button', { name: '下一题' }).focus(); await user.keyboard('{Enter}')
  screen.getByRole('radio', { name: '雨伞' }).focus(); await user.keyboard(' ')
  screen.getByRole('button', { name: '确认答案' }).focus(); await user.keyboard('{Enter}')
  expect(await screen.findByText('× 这题答错了')).toBeVisible()
  await user.keyboard('{Enter}')
  const text = screen.getByRole('textbox', { name: '你的改写' }); text.focus(); await user.keyboard('Il a beau courir, il arrive tard.')
  await user.tab(); await user.keyboard('{Enter}')
  expect(screen.getByText('参考答案 · 请自行核对')).toBeVisible()
  screen.getByRole('button', { name: '自评已掌握' }).focus(); await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.getByRole('button', { name: '查看小结' })).toHaveFocus())
  await user.keyboard('{Enter}')
  expect(screen.getByRole('heading', { name: '本组小结' })).toBeVisible()
  expect(screen.getByText('自动判分 1 / 2 题答对。')).toBeVisible()
  expect(screen.getByText('3 条材料练习记录已保存。')).toBeVisible()
  expect(submit).toHaveBeenCalledTimes(3)
  expect(submit.mock.calls[2][0]).toMatchObject({ selfAssessment: 'understood', questionId: 'three' })
})
it('shows insufficient/retry and provider errors, and does not auto-retry', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValueOnce({ status: 'empty', material, level: 'A1' })
    .mockResolvedValueOnce({ status: 'insufficient', material, level: 'A1', message: '这次没出成，可以重试出题。' })
    .mockRejectedValueOnce(new Error('核对没有完成'))
  const { user } = setup()
  await user.click(await screen.findByRole('button', { name: '开始出题' }))
  expect(screen.getByText('这次没出成，可以重试出题。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '重试出题' }))
  expect(screen.getByRole('alert')).toHaveTextContent('核对没有完成')
  expect(requestMaterialQuestions).toHaveBeenCalledTimes(3)
})
it('focuses self-assessment after revealing a rewrite answer and scrolls it into the practice view', async () => {
  const scroll = vi.fn()
  HTMLElement.prototype.scrollIntoView = scroll
  try {
    vi.mocked(requestMaterialQuestions).mockResolvedValue({ ...result, questions: [result.questions![2]] })
    const { user } = setup()
    await user.type(await screen.findByRole('textbox', { name: '你的改写' }), 'Il a beau courir, il arrive tard.')
    await user.click(screen.getByRole('button', { name: '看参考答案' }))
    const self = screen.getByRole('button', { name: '自评已掌握' })
    await waitFor(() => expect(self).toHaveFocus())
    expect(scroll.mock.contexts).toContain(self)
  } finally { delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView }
})
it('hides the previous insufficient result while a retry is running', async () => {
  let finish!: (value: MaterialQuestions) => void
  vi.mocked(requestMaterialQuestions).mockResolvedValueOnce({ status: 'empty', material, level: 'A1' })
    .mockResolvedValueOnce({ status: 'insufficient', material, level: 'A1', message: '这次没出成，可以重试出题。' })
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const { user } = setup()
  await user.click(await screen.findByRole('button', { name: '开始出题' }))
  expect(screen.getByText('这次没出成，可以重试出题。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '重试出题' }))
  expect(screen.getByRole('list', { name: '出题进度' })).toBeVisible()
  expect(screen.queryByText('这次没出成，可以重试出题。')).toBeNull()
  act(() => { finish(result) })
  expect(await screen.findByText('AI 出题 · 已核对原文依据')).toBeVisible()
})
it('locks a failed answer, retries the same submission and preserves focus moved elsewhere', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValue(result)
  let finish!: (record: MaterialAttempt) => void
  submit.mockRejectedValueOnce(new Error('暂时未保存')).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const { user } = setup()
  await user.click(await screen.findByRole('radio', { name: 'Léa' }))
  await user.click(screen.getByRole('button', { name: '确认答案' }))
  expect(screen.getByRole('alert')).toHaveTextContent('暂时未保存')
  expect(screen.getByRole('radio', { name: 'Léa' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '重试保存' }))
  const close = screen.getByRole('button', { name: '收起练习' }); close.focus()
  act(() => { finish({ ...submit.mock.calls[1][0], id: 'saved', at: '2026-11-05T00:00:00Z', material, level: 'A1', accuracy: 'original', questionType: 'comprehension', grading: 'auto', correct: true }) })
  expect(close).toHaveFocus()
  expect(submit.mock.calls[0][0]).toEqual(submit.mock.calls[1][0])
})
it('marks OCR and never renders correctness for OCR choices', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValue({ ...result, accuracy: 'ocr', questions: result.questions!.map((q) => ({ ...q, grading: 'self' })) })
  const { user } = setup()
  await user.click(await screen.findByRole('radio', { name: 'Léa' }))
  expect(screen.getByText('识别文字，待核对 · 不自动判分')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '看参考答案' }))
  expect(submit).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '自评需再练' }))
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ selfAssessment: 'again' }))
  expect(screen.queryByText('✓ 答对了')).not.toBeInTheDocument()
})
it('only refreshes on an explicit click and aborts generation on unmount', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValueOnce(result).mockImplementationOnce(() => new Promise(() => {}))
  const { user, unmount } = setup()
  await user.click(await screen.findByRole('button', { name: '换一组' }))
  const call = vi.mocked(requestMaterialQuestions).mock.calls[1]
  expect(call[0]).toMatchObject({ refresh: true }); expect(call[1]).toBe(false)
  unmount(); expect(call[2]?.aborted).toBe(true)
})


it('11c puts the listening exit beside an insufficient material result', async () => {
  vi.mocked(requestMaterialQuestions).mockResolvedValue({ status: 'insufficient', material, level: 'A1', message: '不足 2 道合格选择题。' })
  const switchLine = vi.fn(), user = userEvent.setup()
  render(<MaterialExercises input={input} onLocate={vi.fn()} taskMode failureAction={<button onClick={switchLine}>改成听的版本</button>} />)
  expect(await screen.findByText('不足 2 道合格选择题。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '改成听的版本' }))
  expect(switchLine).toHaveBeenCalledOnce()
})

it('counts an imported textbook in PDF pages and marks its recognised text as unchecked', async () => {
  const pages = { kind: 'textbook' as const, id: 'book-0123456789abcdef', pages: [4, 5] }
  const ref = { kind: 'textbook' as const, id: pages.id, label: 'Méthode inventée', range: { unit: 'page' as const, from: 4, to: 5 }, pages: [4, 5] }
  vi.mocked(requestMaterialQuestions).mockResolvedValue({ status: 'empty', material: ref, level: 'A1', accuracy: 'ocr' })
  const context = { recordMaterialAttempt: submit } as unknown as RecordsState
  render(<RecordsContext.Provider value={context}><MaterialPractice input={pages} onClose={vi.fn()} onLocate={vi.fn()} /></RecordsContext.Provider>)
  expect(await screen.findByText('PDF 第 4–5 页')).toBeVisible()
  expect(screen.getByText('识别文字，待核对 · 不自动判分')).toBeVisible()
  expect(screen.queryByText(/课本识别文字/u)).toBeNull()
  expect(vi.mocked(requestMaterialQuestions).mock.calls[0][0]).toEqual(pages)
})
it('asks for an imported magazine article as kind magazine, and marks recognised text', async () => {
  const article = { kind: 'magazine' as const, id: 'book-0123456789abcdef-a2' }
  const ref = { kind: 'magazine' as const, id: article.id, label: 'Un article', range: { unit: 'character' as const, from: 0, to: 1800 } }
  vi.mocked(requestMaterialQuestions).mockResolvedValue({ status: 'empty', material: ref, level: 'B1', accuracy: 'ocr' })
  const context = { recordMaterialAttempt: submit } as unknown as RecordsState
  render(<RecordsContext.Provider value={context}><MaterialPractice input={article} onClose={vi.fn()} onLocate={vi.fn()} /></RecordsContext.Provider>)
  expect(await screen.findByText('文章第 1–1800 字符')).toBeVisible()
  expect(screen.getByText('识别文字，待核对 · 不自动判分')).toBeVisible()
  expect(vi.mocked(requestMaterialQuestions).mock.calls[0][0]).toEqual(article)
})
it('offers only reading questions on textbook pages, where the service has no writing or speaking prompts', async () => {
  const context: RecordsState = { recordMaterialAttempt: submit, recordAttempt: vi.fn(), recordReading: vi.fn(), recordFluency: vi.fn(), recordListening: vi.fn(), recordWriting: vi.fn(), recordSpeaking: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn() }
  render(<RecordsContext.Provider value={context}><MaterialPractice input={{ kind: 'textbook', id: 'book-0123456789abcdef', pages: [2, 3] }} onClose={vi.fn()} onLocate={vi.fn()} /></RecordsContext.Provider>)
  expect(await screen.findByRole('button', { name: '开始出题' })).toBeVisible()
  expect(screen.queryByRole('group', { name: '材料题目种类' })).toBeNull()
  expect(screen.queryByRole('button', { name: '写作和口语题' })).toBeNull()
})
