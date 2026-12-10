import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { PlayerProvider } from './PlayerProvider'
import { PlayerPanel } from './PlayerPanel'
import { PlayerContext, usePlayer } from './playerContext'
import { createPlayer, createPlaybackBudget, type ListenedInput } from './player'
import { listeningPlayLimit } from '../learn/listening'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function Control() {
  const { player } = usePlayer()
  return <button onClick={() => void player.play({ src: '/test.wav', title: '测试音频' })}>选音频</button>
}
it('shares one element, plays, clamps seeks and applies rate through context', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  render(<PlayerProvider><Control /><PlayerPanel /></PlayerProvider>)
  fireEvent.click(screen.getByRole('button', { name: '选音频' }))
  expect(document.querySelectorAll('audio')).toHaveLength(1)
  const audio = document.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 15 })
  fireEvent.durationChange(audio)
  expect(screen.getByRole('button', { name: '暂停' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '音频控制 · 测试音频' }))
  fireEvent.click(screen.getByRole('button', { name: '前进 10 秒' })); expect(audio.currentTime).toBe(10)
  fireEvent.click(screen.getByRole('button', { name: '前进 10 秒' })); expect(audio.currentTime).toBe(15)
  fireEvent.change(screen.getByRole('slider', { name: '播放进度' }), { target: { value: '4' } }); expect(audio.currentTime).toBe(4)
  for (const [label, rate] of [['0.75×', 0.75], ['1×', 1], ['1.25×', 1.25]] as const) {
    const button = screen.getByRole('button', { name: label })
    fireEvent.click(button)
    expect(audio.playbackRate).toBe(rate)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1)
  }
})

it('shows no empty player, opens controls from the track and restores keyboard focus on Escape', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const user = userEvent.setup()
  render(<PlayerProvider><Control /><PlayerPanel /><button type="button">其他操作</button></PlayerProvider>)
  expect(screen.queryByRole('region', { name: '音频播放' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '选音频' }))
  const audio = document.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 220 })
  audio.currentTime = 72
  fireEvent.durationChange(audio)
  // The capsule shows the time left; the elapsed time is in the controls.
  expect(document.querySelector('.rd-time')).toHaveTextContent('−2:28')
  expect(screen.queryByRole('slider', { name: '播放进度' })).not.toBeInTheDocument()
  const trigger = screen.getByRole('button', { name: '音频控制 · 测试音频' })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.click(trigger)
  expect(screen.getByRole('dialog', { name: '音频控制' })).toBeVisible()
  expect(screen.getByRole('slider', { name: '播放进度' })).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: '其他操作' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('keeps loading status and playback failures readable while the controls are closed', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('decode failed'))
  render(<PlayerProvider><Control /><PlayerPanel /></PlayerProvider>)
  fireEvent.click(screen.getByRole('button', { name: '选音频' }))
  expect(screen.getByRole('status')).toHaveTextContent('正在加载音频…')
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('播放失败')
  expect(screen.getByRole('button', { name: '重试播放' })).toHaveAttribute('id', 'global-play')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('preserves the close callback and a failed progress write can still be retried after closing audio', async () => {
  const audio = document.createElement('audio')
  const save = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  Object.defineProperty(audio, 'duration', { value: 100 })
  Object.defineProperty(audio, 'played', { value: { length: 1, start: () => 0, end: () => 80 } })
  const player = createPlayer(audio, save), detach = player.attach()
  const close = vi.fn(() => player.release('closable'))
  player.load({ src: '/closable.wav', title: '课本音频', key: 'closable', onClose: close,
    sessionId: 'listen', sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Test', media: 'audio-1' } })
  const view = render(<PlayerContext.Provider value={player}><PlayerPanel /></PlayerContext.Provider>)
  fireEvent.timeUpdate(audio)
  expect(await screen.findByRole('alert')).toHaveTextContent('听完音频的记录没有保存上。')
  fireEvent.click(screen.getByRole('button', { name: '音频控制 · 课本音频' }))
  fireEvent.click(screen.getByRole('button', { name: '关闭音频' }))
  expect(close).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: '音频控制 · 课本音频' })).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '重试保存' }))
  await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(save).toHaveBeenCalledTimes(2)
  view.unmount()
  detach()
})

it('keeps simultaneous playback, save and lock notices readable with controls open or closed', async () => {
  const audio = document.createElement('audio')
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  Object.defineProperty(audio, 'duration', { value: 100 })
  Object.defineProperty(audio, 'played', { value: { length: 1, start: () => 0, end: () => 80 } })
  const save = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
  const player = createPlayer(audio, save), detach = player.attach()
  player.load({ src: '/exam.wav', title: '模拟考音轨', key: 'exam', examMode: true, playbackBudget: createPlaybackBudget(0),
    sessionId: 'exam', sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Test', media: 'audio-1' } })
  const view = render(<PlayerContext.Provider value={player}><PlayerPanel /></PlayerContext.Provider>)
  fireEvent.timeUpdate(audio)
  fireEvent.error(audio)
  await vi.waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
  for (const alert of screen.getAllByRole('alert')) expect(alert).toBeVisible()
  expect(screen.getByText('模拟考已暂停或本段播放次数已用完')).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  const user = userEvent.setup(), trigger = screen.getByRole('button', { name: '音频控制 · 模拟考音轨' })
  await user.click(trigger)
  expect(screen.getByRole('dialog', { name: '音频控制' })).toHaveFocus()
  expect(screen.getByRole('slider', { name: '播放进度' })).toBeDisabled()
  for (const alert of screen.getAllByRole('alert')) expect(alert).toBeVisible()
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  await user.click(screen.getByRole('button', { name: '重试保存' }))
  await vi.waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
  expect(screen.getByRole('alert')).toHaveTextContent('音频读取失败，请重试播放。')
  expect(screen.getByText('模拟考已暂停或本段播放次数已用完')).toBeVisible()
  view.unmount()
  detach()
})

it('ignores stale play failures and stale owner cleanup after replacing a source', async () => {
  const audio = document.createElement('audio'), player = createPlayer(audio)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  let reject!: (reason: Error) => void
  vi.spyOn(audio, 'play').mockImplementationOnce(() => new Promise((_, no) => { reject = no })).mockResolvedValue(undefined)
  const first = player.play({ src: '/first.wav', title: 'first', key: 'one' })
  await player.play({ src: '/second.wav', title: 'second', key: 'two' })
  player.release('one')
  await act(async () => { reject(new Error('late')); await first })
  expect(player.getSnapshot().source?.key).toBe('two')
  expect(player.getSnapshot().error).toBeUndefined()
})

it('records actual played coverage at 80 percent once, ignores seeks, and retries failed saving', async () => {
  const audio = document.createElement('audio'), saved = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockResolvedValue(undefined)
  Object.defineProperty(audio, 'duration', { value: 100 })
  let end = 0
  Object.defineProperty(audio, 'played', { get: () => ({ length: end ? 1 : 0, start: () => 0, end: () => end }) })
  const player = createPlayer(audio, saved), detach = player.attach()
  await player.play({ src: '/test.wav', title: 'Test', sessionId: 'listen', sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Test', media: 'audio-1' } })
  audio.dispatchEvent(new Event('loadedmetadata'))
  player.seek(95)
  audio.dispatchEvent(new Event('timeupdate'))
  expect(saved).not.toHaveBeenCalled()
  end = 79.9; audio.dispatchEvent(new Event('timeupdate'))
  expect(saved).not.toHaveBeenCalled()
  end = 80; audio.dispatchEvent(new Event('timeupdate'))
  await vi.waitFor(() => expect(player.getSnapshot().progressError).toBeTruthy())
  end = 100; audio.dispatchEvent(new Event('ended'))
  expect(saved).toHaveBeenCalledTimes(1)
  await player.retryProgress()
  expect(saved).toHaveBeenCalledTimes(2)
  expect(saved.mock.calls[1][0]).toMatchObject({ played: 80, duration: 100, sourceRef: { media: 'audio-1' } })
  expect(player.getSnapshot().progressError).toBeUndefined()
  detach()
})

it('retains failed coverage writes for multiple tracks while switching audio', async () => {
  const audio = document.createElement('audio'), saved = vi.fn<(input: ListenedInput) => Promise<void>>().mockRejectedValue(new Error('disk'))
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockResolvedValue(undefined)
  Object.defineProperty(audio, 'duration', { value: 100 })
  Object.defineProperty(audio, 'played', { get: () => ({ length: 1, start: () => 0, end: () => 80 }) })
  const player = createPlayer(audio, saved), detach = player.attach()
  for (const media of ['audio-1', 'audio-2']) {
    await player.play({ src: `/${media}.wav`, title: media, sessionId: 'listen', sourceRef: { kind: 'textbook', id: 'latelier-a1', label: 'Test', media } })
    audio.dispatchEvent(new Event('timeupdate'))
  }
  await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(2))
  saved.mockResolvedValue(undefined)
  await player.retryProgress()
  expect(saved.mock.calls.slice(2).map(([input]) => input.sourceRef.media)).toEqual(['audio-1', 'audio-2'])
  expect(player.getSnapshot().progressError).toBeUndefined()
  detach()
})

it.each([['A1', 6], ['A2', 6], ['B1', 3], ['B2', 2]] as const)('counts real starts and enforces %s limits; result replays are unlimited', async (level, passes) => {
  const audio = document.createElement('audio'), budget = createPlaybackBudget(listeningPlayLimit(level))
  const player = createPlayer(audio)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  const play = vi.spyOn(audio, 'play').mockImplementation(() => { audio.dispatchEvent(new Event('playing')); return Promise.resolve() })
  Object.defineProperty(audio, 'duration', { value: 10 })
  const detach = player.attach()
  player.load({ src: '/invented.wav', title: '自编音频', key: 'blind', playbackBudget: budget })
  for (let i = 0; i < passes; i++) {
    await player.resume()
    expect(budget.count).toBe(i + 1)
    audio.currentTime = 5; audio.dispatchEvent(new Event('timeupdate'))
    player.pause(); await player.resume()
    audio.dispatchEvent(new Event('playing')) // buffering recovery is not a new pass
    expect(budget.count).toBe(i + 1)
    audio.dispatchEvent(new Event('ended'))
  }
  expect(player.getSnapshot().playBlocked).toBe(level.startsWith('B'))
  if (level.startsWith('B')) { await player.resume(); expect(budget.count).toBe(passes); expect(play).toHaveBeenCalledTimes(passes * 2) }
  budget.submit(); player.refreshBudget()
  expect(player.getSnapshot().playBlocked).toBe(false)
  for (let i = 0; i < 5; i++) { await player.resume(); audio.dispatchEvent(new Event('ended')) }
  expect(budget.count).toBe(passes)
  detach()
})

it('counts rewinds once (including paused rewinds), prevents seeking around an exhausted limit, and preserves coverage on stage changes', async () => {
  const audio = document.createElement('audio'), budget = createPlaybackBudget(3), saved = vi.fn().mockResolvedValue(undefined)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockImplementation(() => { audio.dispatchEvent(new Event('playing')); return Promise.resolve() })
  Object.defineProperty(audio, 'duration', { value: 10 })
  let playedEnd = 4
  Object.defineProperty(audio, 'played', { get: () => ({ length: 1, start: () => 0, end: () => playedEnd }) })
  const player = createPlayer(audio, saved), detach = player.attach()
  player.load({ src: '/invented.wav', title: '自编', key: 'blind', playbackBudget: budget, sessionId: 'l-invented', sourceRef: { kind: 'textbook', id: 'latelier-b1', media: 'audio-1', label: '自编' } })
  await player.resume(); audio.currentTime = 4; audio.dispatchEvent(new Event('timeupdate'))
  player.pause(); player.seek(0); expect(budget.count).toBe(2)
  player.seek(0); await player.resume(); expect(budget.count).toBe(2)
  audio.currentTime = 2; player.seek(0); expect(budget.count).toBe(3)
  audio.currentTime = 2; player.seek(0)
  expect(player.getSnapshot()).toMatchObject({ status: 'paused', playBlocked: true })
  player.seek(5); await player.resume(); expect(budget.count).toBe(3)
  expect(player.getSnapshot().playBlocked).toBe(true)
  // No audio.src reload on going to results: native played coverage is retained.
  budget.submit(); player.restart('blind')
  playedEnd = 8; audio.dispatchEvent(new Event('timeupdate'))
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce())
  expect(saved.mock.calls[0][0]).toMatchObject({ played: 8, duration: 10 })
  detach()
})

it('does not consume a pass for a rejected play promise or an interrupted request', async () => {
  const audio = document.createElement('audio'), budget = createPlaybackBudget(2), player = createPlayer(audio)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockRejectedValue(new Error('decode failed'))
  player.load({ src: '/broken.wav', title: '自编', playbackBudget: budget })
  await player.resume()
  expect(budget.count).toBe(0)
  expect(player.getSnapshot().status).toBe('error')
})

it('starts at the saved default speed, plays a mock exam at 1, then returns to the speed from before', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  const audio = document.createElement('audio'), player = createPlayer(audio, undefined, { rate: 0.75 })
  player.load({ src: '/a.wav', title: 'A', key: 'a' })
  expect(player.getSnapshot().rate).toBe(0.75); expect(audio.playbackRate).toBe(0.75)
  player.load({ src: '/exam.wav', title: '考试', key: 'exam', examMode: true })
  expect(player.getSnapshot().rate).toBe(1); expect(audio.playbackRate).toBe(1)
  player.setRate(1.25); expect(player.getSnapshot().rate).toBe(1)
  player.load({ src: '/exam2.wav', title: '考试 2', key: 'exam2', examMode: true })
  player.load({ src: '/b.wav', title: 'B', key: 'b' })
  expect(player.getSnapshot().rate).toBe(0.75); expect(audio.playbackRate).toBe(0.75)
  expect(createPlayer(document.createElement('audio'), undefined, { rate: 3 }).getSnapshot().rate).toBe(1)
})
