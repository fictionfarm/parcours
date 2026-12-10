import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { MockRecording } from './MockRecording'
import { startSpeechRecorder } from '../speaking/recorder'
import { examsApi } from '../api'
vi.mock('../speaking/recorder', () => ({ startSpeechRecorder: vi.fn() }))
vi.mock('../shell/playerContext', () => ({ usePlayer: () => ({ player: { pause: vi.fn(), play: vi.fn() } }) }))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.mocked(startSpeechRecorder).mockReset() })
it('麦克风不可用时明确提示，不上传、不转写，仍允许后续操作', async () => {
  vi.mocked(startSpeechRecorder).mockRejectedValue(new Error('没有找到可用的麦克风。'))
  const upload = vi.spyOn(examsApi, 'mockRecording')
  render(<MockRecording mockId="fixture" maximum={60} disabled={false} recordings={[]} onSaved={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: '开始录音' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('没有找到可用的麦克风。')
  expect(screen.getByRole('button', { name: '开始录音' })).toBeEnabled(); expect(upload).not.toHaveBeenCalled()
})
it('上传失败保留同一录音供重试；只调用本机存储接口，不转写', async () => {
  const playback = new Blob(['authored-wave-fixture'], { type: 'audio/wav' })
  const stop = vi.fn().mockResolvedValue({ playback }), saved = vi.fn()
  vi.mocked(startSpeechRecorder).mockResolvedValue({ level: () => 0, stop, cancel: vi.fn() })
  const upload = vi.spyOn(examsApi, 'mockRecording').mockRejectedValueOnce(new Error('本机写入失败。')).mockResolvedValue({ recording: 'fixture.wav' })
  const transcribe = vi.spyOn((await import('../api')).speakingApi, 'transcribe')
  render(<MockRecording mockId="fixture" maximum={60} disabled={false} recordings={[]} onSaved={saved} />)
  await userEvent.click(screen.getByRole('button', { name: '开始录音' }))
  await userEvent.click(await screen.findByRole('button', { name: '停止录音并保存' }))
  await userEvent.click(await screen.findByRole('button', { name: '重试保存录音' }))
  await waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(stop).toHaveBeenCalledOnce(); expect(upload).toHaveBeenCalledTimes(2)
  expect(upload.mock.calls[0][1]).toBe(playback); expect(upload.mock.calls[1][1]).toBe(playback)
  expect(transcribe).not.toHaveBeenCalled()
})
