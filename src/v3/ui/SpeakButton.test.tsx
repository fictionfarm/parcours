import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'
import { frenchSpeech } from '../api'
import { createPlayer } from '../shell/player'
import { PlayerContext } from '../shell/playerContext'
import { SpeakButton } from './SpeakButton'
import { speechChunks } from './speechCache'

vi.mock('../api', () => ({ frenchSpeech: vi.fn() }))
let detach: () => void
let play: MockInstance<HTMLMediaElement['play']>
let audio: HTMLAudioElement, player: ReturnType<typeof createPlayer>
beforeEach(() => {
  audio = document.createElement('audio'); player = createPlayer(audio)
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('playing')); return Promise.resolve() })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  detach = player.attach()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:${crypto.randomUUID()}`), revokeObjectURL: vi.fn() }))
  vi.mocked(frenchSpeech).mockReset().mockResolvedValue(new Blob(['audio'], { type: 'audio/wav' }))
})
afterEach(() => { cleanup(); detach(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function open(text: string) {
  return render(<MemoryRouter><PlayerContext.Provider value={player}><SpeakButton text={text} /></PlayerContext.Provider></MemoryRouter>)
}
it('is keyboard usable, reports generation and playback, stops, and reuses audio on the second click', async () => {
  let resolve!: (blob: Blob) => void
  vi.mocked(frenchSpeech).mockReturnValueOnce(new Promise((done) => { resolve = done }))
  const user = userEvent.setup(); open('Bonjour le port.')
  const button = screen.getByRole('button', { name: '朗读 ‹Bonjour le port.›' })
  expect(button).toHaveAttribute('aria-pressed', 'false')
  await user.tab(); expect(button).toHaveFocus(); await user.keyboard('{Enter}')
  expect(button).toHaveAttribute('aria-busy', 'true'); expect(screen.getByRole('status')).toHaveTextContent('正在生成')
  await act(async () => { resolve(new Blob(['wave'])); await Promise.resolve() })
  await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'))
  expect(player.getSnapshot().source?.title).toBe('朗读 · Bonjour le port.')
  await user.keyboard(' '); expect(button).toHaveAttribute('aria-pressed', 'false'); expect(player.getSnapshot().source).toBeUndefined()
  await user.keyboard('{Enter}'); await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledOnce()
  fireEvent(audio, new Event('ended')); expect(button).toHaveAttribute('aria-pressed', 'false')
  await user.click(button); await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledOnce()
})
it('reports the actual failure with a settings link and retries failed synthesis', async () => {
  vi.mocked(frenchSpeech).mockRejectedValueOnce(new Error('朗读模型没装。'))
  const user = userEvent.setup(); open('Une lampe rouge.')
  await user.click(screen.getByRole('button'))
  expect(await screen.findByRole('alert')).toHaveTextContent('朗读模型没装')
  expect(screen.getByRole('link', { name: '检查语音设置' })).toHaveAttribute('href', '#/settings')
  await user.click(screen.getByRole('button')); await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledTimes(2)
})
it('does not play a late response after unmount or cancellation', async () => {
  let resolve!: (blob: Blob) => void
  vi.mocked(frenchSpeech).mockReturnValueOnce(new Promise((done) => { resolve = done }))
  const user = userEvent.setup(); const view = open('Le bateau attend.')
  await user.click(screen.getByRole('button')); view.unmount()
  await act(async () => { resolve(new Blob(['wave'])); await Promise.resolve() })
  expect(play).not.toHaveBeenCalled(); expect(player.getSnapshot().source).toBeUndefined()
})
it('shares cache between instances and stops when another source replaces the speech', async () => {
  const user = userEvent.setup(); const view = open('La mer est calme.')
  await user.click(screen.getByRole('button')); await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  act(() => player.load({ src: '/fixture.wav', title: '自编音轨', key: 'other' }))
  expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'false')
  view.unmount(); open('La mer est calme.'); await user.click(screen.getByRole('button'))
  await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledOnce()
})
it('reports a playback failure separately from synthesis and retries using the cached blob', async () => {
  play.mockRejectedValueOnce(new Error('cannot play'))
  const user = userEvent.setup(); open('Le phare brille.')
  await user.click(screen.getByRole('button')); expect(await screen.findByRole('alert')).toHaveTextContent('音频未能播放')
  await user.click(screen.getByRole('button')); await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledOnce()
})
it('keeps every part of long examples, plays the next chunk only after a natural end, and caches the whole text', async () => {
  const text = 'Elle regarde le port. '.repeat(34).trim(), chunks = speechChunks(text)
  expect(chunks.every((chunk) => chunk.length <= 500)).toBe(true)
  expect(chunks.join(' ')).toBe(text)
  const user = userEvent.setup(); open(text); await user.click(screen.getByRole('button'))
  await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledTimes(chunks.length)
  expect(play).toHaveBeenCalledTimes(1)
  await act(async () => { fireEvent(audio, new Event('ended')); await Promise.resolve() })
  expect(play).toHaveBeenCalledTimes(2)
  await user.click(screen.getByRole('button')); expect(player.getSnapshot().source).toBeUndefined()
  await user.click(screen.getByRole('button')); await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true'))
  expect(frenchSpeech).toHaveBeenCalledTimes(chunks.length)
})
