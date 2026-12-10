import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { materialApi, speakingApi, writingApi } from '../api'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { WritingPage } from '../pages/Writing'
import { SpeakingPage } from '../pages/Speaking'
import { MeArchivePage as MePage } from '../pages/Me'
import { parentFor } from '../shell/navigation'
import type { MaterialPromptItem } from './types'
import type { LearnRecords, WritingInput, SpeakingInput } from '../learn/types'
vi.mock('../learn/activity', () => ({ useActivity: () => ({ ready: true, level: 'B2', bookId: 'latelier-b2', unit: '1', context: {
  activityId: 'must-not-save', sourceRef: { kind: 'textbook', id: 'latelier-b2', label: 'must-not-save', unit: '1' },
} }) }))
let records: LearnRecords
let context: RecordsState
type Source = 'literature' | 'magazine' | 'rfi'
const RETURN_TO = { literature: '/library/literature/fixture?paragraph=0', magazine: '/library/cahiers/fixture', rfi: '/listening' } as const
// What the page links back to: an RFI prompt opens the RFI programmes, a reading opens its reader.
const back = (source: Source) => source === 'rfi'
  ? { path: '/listening?group=rfi', label: '回到 RFI 节目', heading: '听力目录' }
  : { path: RETURN_TO[source], label: '回到材料', heading: '阅读材料' }
const item = (kind: 'writing' | 'speaking', source: Source = 'literature'): MaterialPromptItem => ({
  id: `prompts-fixture-${kind}`, kind, level: 'A1', accuracy: 'original', returnTo: RETURN_TO[source],
  siblingPromptId: `prompts-fixture-${kind === 'writing' ? 'speaking' : 'writing'}`,
  material: { kind: source === 'magazine' ? 'cahiers' : source, id: 'fixture', label: 'Atelier inventé', range: { unit: 'character', from: 0, to: 100 } },
  questionFr: 'Décrivez une activité avec des amis.', explanationZh: '描述和朋友一起进行的一项活动。', anglesZh: ['你们带什么？', ...(kind === 'speaking' ? ['你们在哪里？'] : [])],
  words: 40, evidence: ['Léa arrive à l’atelier.'], positions: [{ start: 0, end: 22 }],
  sourceRef: { kind: source, id: 'fixture', label: 'Atelier inventé', ...(source === 'literature' ? { paragraph: 1 } : source === 'magazine' ? { page: 2 } : {}) },
})
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  records = { directory: '/tmp/phase8b-output-ui', settings: { reasoningEffort: 'medium' }, attempts: [], flags: [], fluency: [], reading: [], listening: [], writing: [], speaking: [] }
  context = { records, recordAttempt: vi.fn(), recordFluency: vi.fn(), recordReading: vi.fn(), recordListening: vi.fn(), flagItem: vi.fn(), saveSettings: vi.fn(), reload: vi.fn(), flush: vi.fn(), recordMaterialAttempt: vi.fn(),
    recordWriting: vi.fn((record: WritingInput) => { records.writing.push({ ...record, at: new Date().toISOString() }); return Promise.resolve() }),
    recordSpeaking: vi.fn((record: SpeakingInput) => { records.speaking.push({ ...record, at: new Date().toISOString() }); return Promise.resolve() }) }
  vi.spyOn(materialApi, 'prompt').mockImplementation((id) => Promise.resolve(item(id.endsWith('writing') ? 'writing' : 'speaking')))
  vi.spyOn(writingApi, 'correct').mockResolvedValue({ provider: 'deepseek', corrections: [], correctedText: 'Mon texte.', structure: {
    problematique: false, arguments: 1, exemples: true, connecteurs: [], conclusion: false, adviceZh: '继续练习。',
  } })
  vi.spyOn(speakingApi, 'debate').mockResolvedValue({ structure: { position: true, positionFr: 'Mon avis.', arguments: [], conclusion: false, connecteurs: [], adviceZh: '继续练习。' },
    followUps: [{ questionFr: 'Pourquoi ?', whyZh: '说明理由。' }, { questionFr: 'Avec qui ?', whyZh: '说明人物。' }] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function open(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><RecordsContext.Provider value={context}><Routes>
    <Route path="/writing" element={<WritingPage />} /><Route path="/speaking" element={<SpeakingPage />} />
    <Route path="/listening" element={<h1>听力目录</h1>} /><Route path="/library/*" element={<h1>阅读材料</h1>} /><Route path="/me" element={<MePage />} />
  </Routes></RecordsContext.Provider></MemoryRouter>)
}
it.each(['literature', 'magazine', 'rfi'] as const)('writes a %s prompt with its own level and provenance, excluding mainline context', async (source) => {
  const prompt = item('writing', source)
  vi.mocked(materialApi.prompt).mockImplementation((id) => Promise.resolve(item(id.endsWith('writing') ? 'writing' : 'speaking', source)))
  open('/writing?prompt=prompts-fixture-writing&book=latelier-b2')
  const field = await screen.findByRole('textbox', { name: '你的习作' })
  expect(screen.getByText('围绕这个主题写 40 词，不需要复述原文。')).toBeVisible()
  expect(writingApi.correct).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: 'mot '.repeat(20) } })
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 批改' }))
  await screen.findByRole('heading', { name: '批改结果' })
  expect(vi.mocked(writingApi.correct).mock.calls[0][0]).toContain(prompt.questionFr)
  expect(vi.mocked(writingApi.correct).mock.calls[0][0]).not.toContain(prompt.evidence[0])
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const saved = await screen.findByRole('heading', { name: '已保存' })
  // Focus moves in an effect after the saved state renders.
  await waitFor(() => expect(saved).toHaveFocus())
  const user = userEvent.setup()
  await user.tab()
  expect(screen.getByRole('link', { name: '接着去说这题' })).toHaveFocus()
  expect(screen.getByRole('link', { name: '接着去说这题' })).toHaveAttribute('href', `/speaking?prompt=${prompt.siblingPromptId}&back=${encodeURIComponent(back(source).path)}`)
  await user.tab()
  expect(screen.getByRole('link', { name: back(source).label })).toHaveFocus()
  await user.tab({ shift: true }); await user.keyboard('{Enter}')
  await screen.findByRole('button', { name: '直接输入陈述' })
  expect(speakingApi.debate).not.toHaveBeenCalled()
  expect(materialApi.prompt).toHaveBeenLastCalledWith(prompt.siblingPromptId, expect.any(AbortSignal))
  // The way back is the toolbar's pill, which reads the address this page was opened with; the page does not repeat it.
  expect(screen.queryByRole('link', { name: '返回' })).not.toBeInTheDocument()
  expect(parentFor('/speaking', `?prompt=${prompt.siblingPromptId}&back=${encodeURIComponent(back(source).path)}`)?.to).toBe(back(source).path)
  expect(context.recordWriting).toHaveBeenCalledWith(expect.objectContaining({ mode: 'material', sujetId: prompt.id, sourceRef: prompt.sourceRef }))
  expect(records.writing[0]).not.toHaveProperty('activityId')
  cleanup(); open('/me')
  fireEvent.click(await screen.findByRole('tab', { name: '写' }))
  expect(screen.getByRole('link', { name: /Atelier inventé.*写作/ })).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: /Atelier inventé.*写作/ }))
  await screen.findByRole('heading', { name: '写过的习作' })
  expect(screen.getAllByText('一段仿写不要求')).toHaveLength(2)
})
it.each(['literature', 'magazine', 'rfi'] as const)('speaks from a %s prompt using only evidence in the analysis and saves provenance', async (source) => {
  const prompt = item('speaking', source)
  vi.mocked(materialApi.prompt).mockImplementation((id) => Promise.resolve(item(id.endsWith('writing') ? 'writing' : 'speaking', source)))
  open('/speaking?prompt=prompts-fixture-speaking&book=latelier-b2')
  await screen.findByRole('button', { name: '直接输入陈述' })
  expect(screen.queryByRole('combobox', { name: '选择答辩材料' })).not.toBeInTheDocument()
  expect(speakingApi.debate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '直接输入陈述' }))
  fireEvent.change(await screen.findByRole('textbox', { name: '陈述文字' }), { target: { value: 'Je travaille avec mes amis.' } })
  fireEvent.click(screen.getByRole('button', { name: '检查结构，开始追问' }))
  await screen.findByRole('heading', { name: '结构检查' })
  expect(speakingApi.debate).toHaveBeenCalledWith(prompt.evidence.join('\n'), prompt.questionFr, 'Je travaille avec mes amis.', expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('button', { name: '跳过追问' }))
  fireEvent.click(await screen.findByRole('button', { name: '完成' }))
  const saved = await screen.findByRole('heading', { name: '已保存' })
  // Focus moves in an effect after the saved state renders.
  await waitFor(() => expect(saved).toHaveFocus())
  const user = userEvent.setup()
  await user.tab()
  expect(screen.getByRole('link', { name: '接着去写这题' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await screen.findByRole('textbox', { name: '你的习作' })
  expect(writingApi.correct).not.toHaveBeenCalled()
  expect(materialApi.prompt).toHaveBeenLastCalledWith(prompt.siblingPromptId, expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('link', { name: back(source).label }))
  await screen.findByRole('heading', { name: back(source).heading })
  expect(context.recordSpeaking).toHaveBeenCalledWith(expect.objectContaining({ documentId: prompt.id, sourceRef: prompt.sourceRef, recognized: null }))
  expect(records.speaking[0]).not.toHaveProperty('activityId')
  cleanup(); open('/me')
  fireEvent.click(await screen.findByRole('tab', { name: '说' }))
  expect(screen.getByText(/Atelier inventé.*口语/)).toBeVisible()
})
it.each(['writing', 'speaking'] as const)('waits for %s persistence, allows retry on failure and omits the absent sibling after saving', async (kind) => {
  vi.mocked(materialApi.prompt).mockResolvedValue({ ...item(kind, 'rfi'), siblingPromptId: undefined })
  let rejectSave!: (reason: Error) => void
  const save = kind === 'writing' ? vi.mocked(context.recordWriting) : vi.mocked(context.recordSpeaking)
  save.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSave = reject }))
  open(`/${kind}?prompt=prompts-fixture-${kind}`)
  if (kind === 'writing') {
    fireEvent.change(await screen.findByRole('textbox', { name: '你的习作' }), { target: { value: 'mot '.repeat(20) } })
    fireEvent.click(screen.getByRole('button', { name: '交给 AI 批改' }))
    await screen.findByRole('heading', { name: '批改结果' })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
  } else {
    fireEvent.click(await screen.findByRole('button', { name: '直接输入陈述' }))
    fireEvent.change(screen.getByRole('textbox', { name: '陈述文字' }), { target: { value: 'Je travaille avec mes amis.' } })
    fireEvent.click(screen.getByRole('button', { name: '跳过分析和追问' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
  }
  expect(screen.getByRole('button', { name: '正在保存…' })).toBeDisabled()
  expect(screen.queryByRole('heading', { name: '已保存' })).not.toBeInTheDocument()
  await act(() => { rejectSave(new Error('保存失败，请重试。')); return Promise.resolve() })
  expect(screen.getByRole('alert')).toHaveTextContent('保存失败')
  expect(screen.queryByRole('heading', { name: '已保存' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  const saved = await screen.findByRole('heading', { name: '已保存' })
  // Focus moves in an effect after the saved state renders.
  await waitFor(() => expect(saved).toHaveFocus())
  expect(screen.queryByRole('link', { name: /接着去/ })).not.toBeInTheDocument()
  const user = userEvent.setup()
  await user.tab()
  expect(screen.getByRole('link', { name: '回到 RFI 节目' })).toHaveFocus()
  await user.keyboard('{Enter}')
  await screen.findByRole('heading', { name: '听力目录' })
  expect(save).toHaveBeenCalledTimes(2)
})
