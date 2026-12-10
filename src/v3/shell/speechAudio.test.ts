import { afterEach, expect, it, vi } from 'vitest'
import { createPlayer } from './player'
import { createSpeechAudio } from './speechAudio'
afterEach(() => vi.restoreAllMocks())
it('pronunciation interrupts the prior track but never creates a second media element', async () => {
  const audio = document.createElement('audio'), player = createPlayer(audio)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockResolvedValue(undefined)
  const detach = player.attach()
  const first = createSpeechAudio(player, '/one.wav', '划词发音'), second = createSpeechAudio(player, '/two.wav', '跟读朗读')
  first.onended = vi.fn(); second.onended = vi.fn()
  await first.play(); await second.play()
  expect(first.onended).toHaveBeenCalledOnce()
  expect(player.getSnapshot().source?.title).toBe('跟读朗读')
  first.pause()
  expect(player.getSnapshot().source?.title).toBe('跟读朗读')
  audio.dispatchEvent(new Event('ended'))
  expect(second.onended).toHaveBeenCalledOnce()
  second.pause(); expect(player.getSnapshot().source).toBeUndefined()
  detach()
})
it('reports a play rejection to the original speech button', async () => {
  const audio = document.createElement('audio'), player = createPlayer(audio)
  vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  vi.spyOn(audio, 'play').mockRejectedValue(new Error('offline'))
  await expect(createSpeechAudio(player, '/one.wav', '发音').play()).rejects.toThrow('音频未能播放')
})
