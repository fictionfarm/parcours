import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PlayerProvider } from '../shell/PlayerProvider'
import { PlayerPanel } from '../shell/PlayerPanel'
import { AudioBar } from './AudioBar'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('operates the actual player with shortcuts, preserves input controls and pauses on unmount', () => {
  let paused = true
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(() => paused)
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(30)
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve()
  })
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { paused = true; this.dispatchEvent(new Event('pause')) })
  const mounted = render(<PlayerProvider><PlayerPanel /><input aria-label="页码" /><AudioBar bookId="latelier-b1" medium={{ id: 'one', file: 'one.wav', kind: 'audio', piste: 1, locations: [] }} onClose={vi.fn()} /></PlayerProvider>)
  const audio = document.querySelector('audio')!
  fireEvent.durationChange(audio)
  expect(play).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '暂停' })).toBeVisible()
  fireEvent.keyDown(document.body, { key: ' ' })
  expect(screen.getByRole('button', { name: '播放' })).toBeVisible()
  fireEvent.keyDown(document.body, { key: ' ' })
  expect(play).toHaveBeenCalledTimes(2)
  fireEvent.keyDown(document.body, { key: 'ArrowRight', shiftKey: true })
  expect(audio.currentTime).toBe(10)
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', shiftKey: true })
  expect(audio.currentTime).toBe(0)
  fireEvent.keyDown(screen.getByRole('textbox', { name: '页码' }), { key: ' ' })
  expect(paused).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: /^音频控制 ·/ }))
  const slider = screen.getByRole('slider', { name: '播放进度' })
  fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true })
  expect(audio.currentTime).toBe(0)
  fireEvent.change(slider, { target: { value: '17.5' } })
  expect(audio.currentTime).toBe(17.5)
  fireEvent.click(screen.getByRole('button', { name: '1.25×' }))
  expect(audio.playbackRate).toBe(1.25)
  mounted.unmount()
  expect(pause).toHaveBeenCalled()
  expect(paused).toBe(true)
})
