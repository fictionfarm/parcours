import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlayerProvider } from '../shell/PlayerProvider'
import { PlayerPanel } from '../shell/PlayerPanel'
import { createPlayer, createPlaybackBudget } from '../shell/player'
import { useMockAudio } from './useMockAudio'
import type { Exam, MockState } from './types'

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function media(audio: HTMLAudioElement) {
  vi.spyOn(audio, 'pause').mockImplementation(() => {})
  vi.spyOn(audio, 'play').mockImplementation(() => { audio.dispatchEvent(new Event('playing')); return Promise.resolve() })
  Object.defineProperty(audio, 'duration', { configurable: true, value: 30 })
}
it('模拟考播放器禁拖动、前后跳转和语速；暂停继续不额外占次数，整段仅一遍', async () => {
  const audio = document.createElement('audio'); media(audio)
  const player = createPlayer(audio), detach = player.attach(), budget = createPlaybackBudget(1)
  await player.play({ src: '/synthetic.mp3', title: '自编录音', key: 'mock', examMode: true, playbackBudget: budget })
  audio.currentTime = 8; audio.dispatchEvent(new Event('timeupdate'))
  player.seek(25); player.skip(-10); player.restart('mock'); player.setRate(0.75)
  expect(audio.currentTime).toBe(8); expect(audio.playbackRate).toBe(1)
  player.pause(); await player.resume(); expect(budget.count).toBe(1)
  player.suspend('mock', true); await player.resume(); expect(player.getSnapshot().status).toBe('paused')
  player.suspend('mock', false); await player.resume()
  audio.dispatchEvent(new Event('ended')); await player.resume()
  expect(budget.count).toBe(1); expect(player.getSnapshot().playBlocked).toBe(true)
  detach()
})
function Harness({ exam, current }: { exam: Exam; current: MockState['current'] }) {
  useMockAudio(exam, current)
  return <PlayerPanel />
}
it('分段录音顺序各两遍，界面禁用进度，回到页面恢复次数且不能重放完成音轨', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  const exam = { id: 'delf-a1-fixture', title: '自编分段', sections: { co: { audio: [{ id: 'a', path: 'a.mp3', integral: false }, { id: 'b', path: 'b.mp3', integral: false }] } } } as unknown as Exam
  const current = { activityId: 'mock-audio-fixture', section: 'co', paused: false } as NonNullable<MockState['current']>
  const view = render(<PlayerProvider><Harness exam={exam} current={current} /></PlayerProvider>)
  const audio = document.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 2, configurable: true })
  act(() => { audio.dispatchEvent(new Event('loadedmetadata')) })
  fireEvent.click(screen.getByRole('button', { name: /^音频控制 ·/ }))
  expect(screen.getByRole('slider', { name: '播放进度' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '后退 10 秒' })).toBeDisabled()
  await act(async () => { within(screen.getByRole('dialog', { name: '音频控制' })).getByRole('button', { name: '播放' }).click(); await Promise.resolve() })
  expect(audio.src).toContain('a.mp3')
  await act(async () => { audio.dispatchEvent(new Event('ended')); await Promise.resolve() }); expect(audio.src).toContain('a.mp3')
  await act(async () => { audio.dispatchEvent(new Event('ended')); await Promise.resolve() }); expect(audio.src).toContain('b.mp3')
  await act(async () => { audio.dispatchEvent(new Event('ended')); await Promise.resolve() }); expect(audio.src).toContain('b.mp3')
  await act(async () => { audio.dispatchEvent(new Event('ended')); await Promise.resolve() })
  expect(document.querySelector<HTMLButtonElement>('#global-play')).toHaveAccessibleName('再播放一次')
  expect(document.querySelector<HTMLButtonElement>('#global-play')).toBeDisabled()
  view.unmount()
  render(<PlayerProvider><Harness exam={exam} current={current} /></PlayerProvider>)
  expect(document.querySelector('audio')!.src).toContain('b.mp3')
  expect(document.querySelector<HTMLButtonElement>('#global-play')).toBeDisabled()
})
