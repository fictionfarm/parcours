import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LiveExaminer } from './LiveExaminer'
import { examsApi } from '../api'
import { startLiveMicrophone } from './liveAudio'
import type { LiveSessionOptions, LiveTurn } from './liveSession'

// The microphone, the loudspeaker and the connection are stand-ins: no audio device and no network.
const live = vi.hoisted(() => ({ options: undefined as LiveSessionOptions | undefined, started: 0, turns: [] as LiveTurn[] }))
vi.mock('./liveAudio', () => ({ startLiveMicrophone: vi.fn(), createLivePlayer: () => ({ play: vi.fn(), flush: vi.fn(), close: vi.fn() }) }))
vi.mock('./liveSession', () => ({ createLiveSession: (options: LiveSessionOptions) => {
  live.options = options
  return { start: () => { live.started += 1; options.onState('connecting') }, sendAudio: vi.fn(), stop: () => { options.onState('ended'); return live.turns }, turns: () => live.turns }
} }))
vi.mock('../shell/playerContext', () => ({ usePlayer: () => ({ player: { pause: vi.fn(), play: vi.fn() } }) }))
const TURNS: LiveTurn[] = [{ role: 'examiner', text: 'Bonjour. Présentez-vous.' }, { role: 'candidate', text: 'Je m’appelle Lin.' }]
const wave = new Blob(['invented-wave'], { type: 'audio/wav' })
beforeEach(() => { live.options = undefined; live.started = 0; live.turns = TURNS; vi.mocked(startLiveMicrophone).mockResolvedValue({ stop: () => Promise.resolve(wave) }) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(startLiveMicrophone).mockReset() })
const view = (props: Partial<Parameters<typeof LiveExaminer>[0]> = {}) => render(<LiveExaminer activityId="mock-x-po" mockId="mock-x" maximum={60} disabled={false} recordings={[]} onSaved={vi.fn()} {...props} />)

it('says what goes to Google before anything starts', () => {
  view()
  expect(screen.getByText(/你的声音和考官指令会发给 Google，题目原文不发送/u)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '开始和考官对话' })).toBeEnabled()
  expect(live.options).toBeUndefined()
})

it('a microphone that will not open connects nothing', async () => {
  vi.mocked(startLiveMicrophone).mockRejectedValue(new Error('没有找到可用的麦克风。'))
  view()
  await userEvent.click(screen.getByRole('button', { name: '开始和考官对话' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('没有找到可用的麦克风。')
  expect(live.started).toBe(0)
})

it('shows both sides while talking, then saves the transcript and the learner’s recording, and marks nothing', async () => {
  const transcript = vi.spyOn(examsApi, 'oralLiveTranscript').mockResolvedValue({ text: '', model: 'gemini-4-live', edited: false, at: '' })
  const recording = vi.spyOn(examsApi, 'mockRecording').mockResolvedValue({ recording: 'r.wav' })
  const feedback = vi.spyOn(examsApi, 'oralFeedback'), grade = vi.spyOn(examsApi, 'selfGrade')
  const saved = vi.fn()
  view({ onSaved: saved })
  await userEvent.click(screen.getByRole('button', { name: '开始和考官对话' }))
  await waitFor(() => expect(live.started).toBe(1))
  live.options!.onState('live'); live.options!.onTurns(TURNS)
  expect(await screen.findByText('考官在线，直接说话。')).toBeInTheDocument()
  expect(screen.getByRole('log', { name: '考官对话' })).toHaveTextContent('Je m’appelle Lin.')
  await userEvent.click(screen.getByRole('button', { name: '结束对话并保存' }))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(transcript).toHaveBeenCalledWith('mock-x-po', expect.stringMatching(/^live-/u), TURNS)
  expect(recording).toHaveBeenCalledWith('mock-x', wave)
  expect(feedback).not.toHaveBeenCalled(); expect(grade).not.toHaveBeenCalled()
  expect(screen.getByText(/对话已保存/u)).toBeInTheDocument()
})

it('a lost examiner says why, offers only a reconnection to Google, and never starts a local recorder', async () => {
  view()
  await userEvent.click(screen.getByRole('button', { name: '开始和考官对话' }))
  await waitFor(() => expect(live.started).toBe(1))
  live.options!.onState('failed', '还没有 Gemini 密钥，考官没有接通。')
  expect(await screen.findByRole('alert')).toHaveTextContent('还没有 Gemini 密钥，考官没有接通。 不会改用本机代替')
  expect(screen.queryByRole('button', { name: '开始录音' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '重新连接考官' }))
  expect(live.started).toBe(2)
})

it('a failed save keeps the conversation for another try', async () => {
  const transcript = vi.spyOn(examsApi, 'oralLiveTranscript').mockRejectedValueOnce(new Error('本机写入失败。')).mockResolvedValue({ text: '', model: null, edited: false, at: '' })
  const recording = vi.spyOn(examsApi, 'practiceRecording').mockResolvedValue({ recording: 'r.wav' })
  const saved = vi.fn()
  view({ mockId: undefined, activityId: 'practice-1', onSaved: saved })
  await userEvent.click(screen.getByRole('button', { name: '开始和考官对话' }))
  await waitFor(() => expect(live.started).toBe(1))
  await userEvent.click(screen.getByRole('button', { name: '结束对话并保存' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('本机写入失败。')
  await userEvent.click(screen.getByRole('button', { name: '重试保存对话' }))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(transcript).toHaveBeenCalledTimes(2)
  expect(transcript.mock.calls[0][1]).toBe(transcript.mock.calls[1][1])
  expect(recording).toHaveBeenCalledExactlyOnceWith('practice-1', wave)
})
