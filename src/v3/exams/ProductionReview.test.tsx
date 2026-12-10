import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { examsApi } from '../api'
import { ProductionReview } from './ProductionReview'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import type { ExamResult, ExamSection, WritingEstimate } from './types'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const section = { hasPromptText: true, hasRubricText: true, rubricSource: 'delf-a1-grilles-invented' } as ExamSection
const result = (oral = false) => ({ started: { activityId: oral ? 'oral-invented' : 'writing-invented', section: oral ? 'po' : 'pe' }, submitted: true, recordings: oral ? ['fixture.wav'] : [],
  items: [{ itemId: 'prod-one', exercise: '1', points: 25, awarded: null, response: 'Bonjour inventé.' }], score: 0, complete: false,
} as Extract<ExamResult, { submitted: true }>)
const estimate: WritingEstimate = { estimateId: 'estimate-invented', provider: 'deepseek', model: 'fixture', reasoningEffort: 'low', cached: false, attempts: 1, rewritten: false, at: '', exercises: [{ itemId: 'prod-one', exercise: '1', maxPoints: 25,
  criteria: [{ nameFr: 'Clarté inventée', nameZh: '清晰度', maxPoints: 10, points: 4, reasonZh: '开场清楚。' }, { nameFr: 'Détails inventés', nameZh: '细节', maxPoints: 15, points: 5, reasonZh: '可以补细节。' }], adviceZh: '增加具体例子。' }] }
it('只点击时估分，改项后明确确认，换来源不会自动记分', async () => {
  const request = vi.spyOn(examsApi, 'writingEstimate').mockResolvedValue(estimate), onGrade = vi.fn(async () => {})
  const user = userEvent.setup()
  render(<ProductionReview result={result()} section={section} onGrade={onGrade} />)
  expect(request).not.toHaveBeenCalled(); expect(screen.getByText('会发送：题目、评分表、你的作文')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'AI 估分' }))
  expect(await screen.findByText('AI 估分 · 仅供参考')).toBeVisible(); expect(onGrade).not.toHaveBeenCalled()
  await user.selectOptions(screen.getByRole('combobox', { name: '练习 1 清晰度 确认分数' }), '3.5')
  await user.click(screen.getByRole('button', { name: '确认这一练习' }))
  expect(onGrade).toHaveBeenCalledWith('prod-one', 8.5, { estimateId: 'estimate-invented', criterionPoints: [3.5, 5] })
  expect(request).toHaveBeenLastCalledWith('writing-invented', false)
  expect(screen.getByRole('button', { name: '请 DeepSeek 再估一次' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '请 DeepSeek 再估一次' }))
  expect(request).toHaveBeenLastCalledWith('writing-invented', true); expect(onGrade).toHaveBeenCalledTimes(1)
  expect(screen.getByText('首次用 DeepSeek，再估一次用设置里选的服务。')).toBeVisible()
})
const withService = (generationService: 'codex' | 'deepseek' | 'claude', node: ReactNode) =>
  <RecordsContext.Provider value={{ records: { settings: { generationService } } } as RecordsState}>{node}</RecordsContext.Provider>
it('再估一次跟随设置里的服务：DeepSeek 起草模型的结果按实际来源显示；首次仍是 DeepSeek', async () => {
  let finish!: (value: WritingEstimate) => void
  const request = vi.spyOn(examsApi, 'writingEstimate').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  const user = userEvent.setup()
  render(withService('deepseek', <ProductionReview result={result()} section={section} onGrade={vi.fn(async () => {})} />))
  expect(screen.queryByRole('button', { name: /Codex/ })).not.toBeInTheDocument()
  // Nothing estimated yet: the button asks for a first estimate, not « again ».
  expect(screen.queryByRole('button', { name: /再估一次/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '请 DeepSeek 估分' }))
  expect(await screen.findByText('DeepSeek 正在估分…')).toBeVisible()
  expect(request).toHaveBeenLastCalledWith('writing-invented', true)
  act(() => { finish({ ...estimate, model: 'deepseek-v4-pro' }) })
  expect(await screen.findByText('DeepSeek · deepseek-v4-pro')).toBeVisible()
})
it('选 Claude 时按钮可点，点后显示缺少密钥的提示；口语按钮同样跟随', async () => {
  const request = vi.spyOn(examsApi, 'oralFeedback').mockRejectedValue(new Error('还没有 Claude 密钥，请在「设置 › AI 服务」粘贴密钥后再试。'))
  vi.spyOn(examsApi, 'oralTranscript').mockResolvedValue({ text: 'Un objet.', model: null, edited: false, at: '1' })
  const user = userEvent.setup()
  render(withService('claude', <ProductionReview result={result(true)} section={section} onGrade={vi.fn(async () => {})} />))
  await user.type(screen.getByRole('textbox', { name: /转写稿/ }), 'Un objet.')
  await user.click(screen.getByRole('button', { name: '请 Claude 给建议' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('还没有 Claude 密钥')
  expect(request).toHaveBeenCalledWith('oral-invented', true)
})
it('以前选了 Codex：不给再估 / 再给建议的按钮，提示去设置重选，不发请求、不换服务', () => {
  const estimateCall = vi.spyOn(examsApi, 'writingEstimate'), feedbackCall = vi.spyOn(examsApi, 'oralFeedback')
  for (const oral of [false, true]) {
    render(withService('codex', <ProductionReview result={result(oral)} section={section} onGrade={vi.fn(async () => {})} />))
    expect(screen.queryByRole('button', { name: /Codex|DeepSeek 再|Claude/u })).not.toBeInTheDocument()
    expect(screen.getByText(/以前选的 Codex 不再提供/u)).toHaveTextContent(`里重选一个服务后，可以再${oral ? '给建议' : '估一次'}。`)
    expect(screen.getByRole('link', { name: '设置 › AI 服务' })).toHaveAttribute('href', '#/settings')
    // The first request is DeepSeek flash, as before.
    expect(screen.getByRole('button', { name: oral ? '获取结构建议' : 'AI 估分' })).toBeEnabled()
    cleanup()
  }
  expect(estimateCall).not.toHaveBeenCalled(); expect(feedbackCall).not.toHaveBeenCalled()
})
it('缺文字隐藏按钮；模型失败可重试或手动自评', async () => {
  const onGrade = vi.fn(async () => {}), user = userEvent.setup()
  const view = render(<ProductionReview result={result()} section={{ ...section, hasRubricText: false }} onGrade={onGrade} />)
  expect(screen.queryByRole('button', { name: 'AI 估分' })).not.toBeInTheDocument()
  expect(screen.getByText(/缺少评分表文字/)).toBeVisible()
  view.rerender(<ProductionReview result={result()} section={section} onGrade={onGrade} />)
  const request = vi.spyOn(examsApi, 'writingEstimate').mockRejectedValueOnce(new Error('AI 估分格式不对，可以重试或手动自评')).mockResolvedValue(estimate)
  await user.click(screen.getByRole('button', { name: 'AI 估分' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('AI 估分格式不对')
  await user.selectOptions(screen.getByRole('combobox', { name: '练习 1 手动自评分' }), '6')
  expect(onGrade).toHaveBeenCalledWith('prod-one', 6, undefined)
  await user.click(screen.getByRole('button', { name: 'AI 估分' }))
  expect(request).toHaveBeenCalledTimes(2); expect(await screen.findByText('AI 估分 · 仅供参考')).toBeVisible()
})
it('口语改稿先保存再发建议；本机转写没有触发模型或计分', async () => {
  vi.spyOn(examsApi, 'oralTranscribe').mockResolvedValue({ text: 'Un objet.', model: 'whisper-fixture', edited: false, at: '1' })
  const save = vi.spyOn(examsApi, 'oralTranscript').mockResolvedValue({ text: 'Un objet corrigé.', model: 'whisper-fixture', edited: true, at: '2' })
  const request = vi.spyOn(examsApi, 'oralFeedback').mockResolvedValue({ provider: 'deepseek', model: 'fixture', reasoningEffort: 'low', cached: false, attempts: 1, rewritten: false, at: '3', transcriptText: 'Un objet corrigé.',
    feedback: { coverage: { coveredZh: ['有开场'], missingZh: ['缺少展开'] }, structureZh: '增加展开。', improvements: [1, 2, 3].map((i) => ({ adviceZh: `改进 ${i}`, exampleFr: `Idée ${i}` })) } })
  const onGrade = vi.fn(async () => {}), user = userEvent.setup()
  render(<ProductionReview result={result(true)} section={section} onGrade={onGrade} />)
  await user.click(screen.getByRole('button', { name: '转写录音' }))
  const field = screen.getByRole('textbox', { name: /转写稿/ })
  await waitFor(() => expect(field).toHaveValue('Un objet.'))
  expect(request).not.toHaveBeenCalled(); expect(onGrade).not.toHaveBeenCalled()
  await user.clear(field); await user.type(field, 'Un objet corrigé.')
  await user.click(screen.getByRole('button', { name: '获取结构建议' }))
  expect(await screen.findByText('AI 结构建议 · 仅供参考')).toBeVisible()
  expect(save).toHaveBeenCalledWith('oral-invented', 'Un objet corrigé.')
  expect(save.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0])
  expect(onGrade).not.toHaveBeenCalled()
  expect(within(screen.getByRole('region', { name: '口语结构建议' })).queryByRole('combobox')).not.toBeInTheDocument()
})
