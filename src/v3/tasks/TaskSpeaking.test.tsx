import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecordsContext, type RecordsState } from '../learn/recordsContext'
import { TaskWriting } from './TaskWriting'
import { tasksApi } from './api'
import { speakingApi } from '../api'
import { startSpeechRecorder } from '../speaking/recorder'
import type { TaskView, TaskMark } from './types'
vi.mock('./api', () => ({ tasksApi: { draft: vi.fn(), check: vi.fn(), mark: vi.fn(), self: vi.fn(), choice: vi.fn(), switchForm: vi.fn() } }))
vi.mock('../speaking/recorder', () => ({ startSpeechRecorder: vi.fn() }))
const base = { taskId: 'task-speaking', ladderId: 'latelier-a1:1', rung: 2, at: '2026-11-06T00:00:00Z' }
const asr = 'Je regarde la lampe. Elle est rouge. Nous parlons ensemble.'
const corrected = asr.replace('rouge', 'bleue')
const fixture = (): TaskView => ({ task: { ...base, type: 'assigned', level: 'A1', form: 'spoken', formChosenBy: 'default',
  template: { id: 'retell', instruction: '转述要点。', length: { unit: 'sentences', min: 3, max: 3 } },
  requirements: { chunks: [], grammar: 'present' }, hints: [], grammar: { id: 'present', nameZh: '现在时' } },
  drafts: [], marks: [], choices: [], completed: null, answered: [], criteria: [{ nameFr: 'Lexique', maxPoints: 3, values: [0, .5, 2, 3] }] })
function setup(data = fixture()) {
  const callbacks: (() => Promise<void>)[] = []
  const refresh = vi.fn(), registerBeforeFlush = vi.fn((fn: () => Promise<void>) => { callbacks.push(fn); return () => {} })
  const context = { registerBeforeFlush } as unknown as RecordsState
  function Harness() {
    const [current, setCurrent] = useState(data)
    return <TaskWriting key={current.task.form} data={current} refresh={refresh} onFormSwitched={setCurrent} />
  }
  render(<MemoryRouter><RecordsContext.Provider value={context}><Harness /></RecordsContext.Provider></MemoryRouter>)
  return { user: userEvent.setup(), registerBeforeFlush, refresh, callbacks }
}
beforeEach(() => {
  sessionStorage.clear(); vi.clearAllMocks()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:fixture'), revokeObjectURL: vi.fn() })
  const audio = { wav: new Blob(['authored-wave']), playback: new Blob(['authored-playback']), durationMs: 1000, metrics: { durationMs: 1000, voicedMs: 0, pauseCount: 0, pauseRatio: 0 } }
  vi.mocked(startSpeechRecorder).mockResolvedValue({ stop: vi.fn(() => Promise.resolve(audio)), cancel: vi.fn(), level: () => 0 })
  vi.spyOn(speakingApi, 'transcribe').mockResolvedValue({ text: asr, modelId: 'whisper-fixture' })
  vi.mocked(tasksApi.draft).mockImplementation((_id, text, source) => Promise.resolve({ ...base, type: 'draft', text, ...source, version: vi.mocked(tasksApi.draft).mock.calls.length }))
  vi.mocked(tasksApi.check).mockResolvedValue({ words: 12, sentences: 3, lengthOk: true, chunks: [], overlaps: [] })
  vi.mocked(tasksApi.mark).mockResolvedValue({ ...base, markId: 'mark', version: 1 } as TaskMark)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
async function record(user: ReturnType<typeof userEvent.setup>, again = false) {
  await user.click(screen.getByRole('button', { name: again ? '重录' : '开始录音' }))
  await user.click(await screen.findByRole('button', { name: '停止' }))
  const field = await screen.findByRole('textbox', { name: '转述文字' })
  await waitFor(() => expect(field).toBeEnabled())
  return field
}
it('requires confirmation, never autosaves raw ASR or flushes it, checks confirmed text and marks only by ID', async () => {
  const { user, callbacks } = setup()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText(/直接输入/u)).toBeNull()
  expect(screen.getByText(/录音不保存、不发送/u)).toBeVisible()
  const field = await record(user)
  expect(field).toHaveValue(asr)
  expect(startSpeechRecorder).toHaveBeenCalledWith(240, expect.any(AbortSignal))
  fireEvent.change(field, { target: { value: corrected } })
  await new Promise((resolve) => setTimeout(resolve, 850))
  await callbacks.at(-1)!()
  expect(tasksApi.draft).not.toHaveBeenCalled()
  expect(sessionStorage.getItem('tasks10:task-speaking')).toBeNull()
  expect(screen.getByRole('button', { name: '请 AI 批改' })).toBeDisabled()
  expect(tasksApi.check).not.toHaveBeenCalledWith(base.taskId, corrected, expect.anything())
  await user.click(screen.getByRole('button', { name: '保存这一版' }))
  // As with saving on blur below: a loaded full-suite run can need more than the 1 s default.
  await waitFor(() => expect(tasksApi.draft).toHaveBeenCalledTimes(1), { timeout: 3000 })
  const call = vi.mocked(tasksApi.draft).mock.calls.at(-1)!
  expect(call.slice(0, 2)).toEqual([base.taskId, corrected])
  expect(call[2]).toMatchObject({ source: 'spoken', asrText: asr, model: 'whisper-fixture', edited: true })
  expect(call[2]?.source === 'spoken' && call[2].seconds).toBeGreaterThan(0)
  await waitFor(() => expect(tasksApi.check).toHaveBeenLastCalledWith(base.taskId, corrected, expect.any(AbortSignal)), { timeout: 3000 })
  expect(screen.getByText(/现在 12 词 · 3 句$/u)).toBeVisible()
  expect(screen.getByText('检查没有发现问题')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '请 AI 批改' }))
  expect(tasksApi.mark).toHaveBeenCalledWith(base.taskId, false, expect.any(AbortSignal))
  expect(JSON.stringify(vi.mocked(tasksApi.draft).mock.calls)).not.toContain('audio')
})
it('saves on blur, replaces text on re-recording, retains the previous saved version and blocks empty ASR', async () => {
  const { user } = setup()
  const field = await record(user)
  fireEvent.blur(field)
  // Blur saves once the recorder has settled; a loaded full-suite run can need more than the 1 s default.
  await waitFor(() => expect(tasksApi.draft).toHaveBeenCalledTimes(1), { timeout: 3000 })
  vi.mocked(speakingApi.transcribe).mockResolvedValueOnce({ text: 'Une autre phrase.', modelId: 'whisper-fixture' })
  expect(await record(user, true)).toHaveValue('Une autre phrase.')
  expect(tasksApi.draft).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: '保存这一版' }))
  await waitFor(() => expect(tasksApi.draft).toHaveBeenCalledTimes(2), { timeout: 3000 })
  expect(vi.mocked(tasksApi.draft).mock.calls[0][1]).toBe(asr)
  vi.mocked(speakingApi.transcribe).mockResolvedValueOnce({ text: '', modelId: 'whisper-fixture' })
  expect(await record(user, true)).toHaveValue('')
  expect(screen.getByRole('alert')).toHaveTextContent('没有识别出文字')
  expect(screen.getByRole('button', { name: '保存这一版' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '请 AI 批改' })).toBeDisabled()
  expect(tasksApi.draft).toHaveBeenCalledTimes(2)
})
it('saves a blur that comes as soon as the transcript field is enabled, before the parent hears the recorder settle', async () => {
  const { user } = setup()
  await user.click(screen.getByRole('button', { name: '开始录音' }))
  const stop = await screen.findByRole('button', { name: '停止' })
  // Blur in the same turn as the commit that enables the field: the activity effect has not reached TaskWriting yet.
  const blurred = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      const field = document.getElementById('speaking-transcript') as HTMLTextAreaElement | null
      if (field && !field.disabled) { observer.disconnect(); fireEvent.blur(field); resolve() }
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  await user.click(stop)
  await blurred
  await waitFor(() => expect(tasksApi.draft).toHaveBeenCalledTimes(1))
})
it('shows the existing microphone failure with a written-form escape and no direct typing', async () => {
  vi.mocked(startSpeechRecorder).mockRejectedValue(new Error('麦克风权限被拒绝。'))
  const { user } = setup()
  await user.click(screen.getByRole('button', { name: '开始录音' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('麦克风权限被拒绝。也可以改成写的版本。')
  expect(screen.queryByText(/直接输入/u)).toBeNull()
  expect(tasksApi.draft).not.toHaveBeenCalled()
})
it('switches spoken to written with the latest saved text, removes the button and preserves the previous draft', async () => {
  const data = fixture()
  data.drafts = [{ ...base, type: 'draft', version: 1, source: 'spoken', text: corrected, seconds: 60, asrText: asr, model: 'whisper-fixture', edited: true }]
  const next: TaskView = { ...data, task: { ...data.task, form: 'written', formSwitched: true, formChosenBy: 'learner' } }
  vi.mocked(tasksApi.switchForm).mockResolvedValue(next)
  sessionStorage.setItem('tasks10:task-speaking', 'Ancien brouillon écrit.')
  const { user } = setup(data)
  await user.click(screen.getByRole('button', { name: '改成写的版本' }))
  expect(await screen.findByRole('textbox', { name: '你的稿子' })).toHaveValue(corrected)
  expect(screen.queryByRole('button', { name: /改成[说写]的版本/u })).toBeNull()
  expect(screen.getByText(/已改过形式/u)).toBeVisible()
  expect(next.drafts).toEqual(data.drafts)
})
it('switches legacy written to spoken, preserves the written version and requires a fresh recording', async () => {
  const data = fixture(); delete data.task.form
  data.drafts = [{ ...base, type: 'draft', version: 1, text: 'Mon ancien texte.' }]
  vi.mocked(tasksApi.switchForm).mockResolvedValue({ ...data, task: { ...data.task, form: 'spoken', formSwitched: true, formChosenBy: 'learner' } })
  const { user } = setup(data)
  await user.click(screen.getByRole('button', { name: '改成说的版本' }))
  expect(await screen.findByRole('button', { name: '开始录音' })).toBeEnabled()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('button', { name: '请 AI 批改' })).toBeDisabled()
  const field = await record(user)
  fireEvent.blur(field)
  await waitFor(() => expect(tasksApi.draft).toHaveBeenCalledWith(base.taskId, asr, expect.objectContaining({ source: 'spoken' })))
})
it.each([['A1', '1:00'], ['A2', '1:00'], ['B1', '1:30'], ['B2', '2:00'], ['C1', '2:00']] as const)('uses the %s speaking target and four-minute maximum', (level, target) => {
  const data = fixture(); data.task.level = level
  setup(data)
  expect(screen.getByText(`目标 ${target} · 最长 4:00，到时自动停止。录音只在本次练习中保留。`)).toBeVisible()
  expect(document.querySelectorAll('.btn3.primary')).toHaveLength(1)
})
