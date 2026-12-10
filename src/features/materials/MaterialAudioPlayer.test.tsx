import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useArchiveAudio, type ArchiveAudioProps, type MaterialAudioSnapshot } from '@/legacy/useArchiveAudio'

// A test host for the retained restoration/flush hook; no retired page is mounted.
function AudioHost(props: ArchiveAudioProps & { background?: { playing: boolean; pause: () => void } }) {
  const { media: mediaRef, events, ratio, saveError, persist } = useArchiveAudio(props, props.background)
  return <><audio ref={mediaRef} aria-label="教材原始音频" {...events} />
    <p>实际播放覆盖 {Math.floor(ratio * 100)}% · {ratio >= .85 ? '已达到' : ''}</p>
    {saveError ? <div role="alert">{saveError}<button onClick={persist}>重试保存音频进度</button></div> : null}</>
}

const audio = { url: '/private/original.mp3', title: '教材录音', sha256: 'real-source', expectedDurationSeconds: 100 }
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function setup(saved?: MaterialAudioSnapshot & { sourceSha256: string }) {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  const save = vi.fn<(snapshot: MaterialAudioSnapshot) => Promise<void>>().mockResolvedValue(undefined)
  const flush = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const onPlayingChange = vi.fn<(playing: boolean) => void>()
  const mounted = render(<AudioHost audio={audio} saved={saved} save={save} flush={flush} onPlayingChange={onPlayingChange} />)
  const element = screen.getByLabelText<HTMLAudioElement>('教材原始音频')
  Object.defineProperties(element, { duration: { configurable: true, value: 100 }, paused: { configurable: true, value: false } })
  fireEvent.loadedMetadata(element)
  const tick = (time: number) => { element.currentTime = time; fireEvent.timeUpdate(element) }
  return { ...mounted, element, save, flush, onPlayingChange, tick }
}

it('never autoplays, excludes seeking and paused movement, and saves natural coverage immediately', async () => {
  const { element, tick, save, onPlayingChange } = setup()
  expect(element.autoplay).toBe(false)
  fireEvent.playing(element); tick(1); tick(2)
  fireEvent.seeking(element); tick(90); fireEvent.seeked(element); tick(91); tick(92)
  fireEvent.pause(element); tick(99)
  await waitFor(() => expect(save).toHaveBeenCalled())
  expect(save.mock.calls.at(-1)?.[0].ranges).toEqual([{ start: 0, end: 2 }, { start: 91, end: 92 }])
  expect(screen.getByText(/实际播放覆盖 3%/)).toBeInTheDocument()
  expect(onPlayingChange.mock.calls.map(([value]) => value)).toEqual([true, false])
})

it('restores only matching source position and coverage and flushes on leaving', async () => {
  const first = setup({ sourceSha256: audio.sha256, duration: 100, position: 30, ranges: [{ start: 0, end: 20 }] })
  expect(first.element.currentTime).toBe(30)
  expect(screen.getByText(/实际播放覆盖 20%/)).toBeInTheDocument()
  first.unmount()
  await waitFor(() => expect(first.flush).toHaveBeenCalled())
  const second = setup({ sourceSha256: 'old-source', duration: 100, position: 30, ranges: [{ start: 0, end: 20 }] })
  expect(second.element.currentTime).toBe(0)
  expect(screen.getByText(/实际播放覆盖 0%/)).toBeInTheDocument()
})

it('keeps coverage for a failed save and retries the newest snapshot', async () => {
  const { element, tick, save } = setup()
  save.mockRejectedValueOnce(new Error('磁盘暂不可写'))
  fireEvent.playing(element); tick(1)
  expect(await screen.findByRole('alert')).toHaveTextContent('磁盘暂不可写')
  let resolveSave!: () => void
  save.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSave = resolve }))
  fireEvent.click(screen.getByRole('button', { name: '重试保存音频进度' }))
  expect(screen.getByRole('alert')).toHaveTextContent('磁盘暂不可写')
  await act(async () => { resolveSave(); await Promise.resolve() })
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(save.mock.calls.at(-1)?.[0].ranges).toEqual([{ start: 0, end: 1 }])
})

it('opens a finished track at the beginning for replay without adding or erasing coverage', async () => {
  const { element, save } = setup({ sourceSha256: audio.sha256, duration: 100, position: 99.998, ranges: [{ start: 0, end: 90 }] })
  expect(element.currentTime).toBe(0)
  expect(screen.getByText(/实际播放覆盖 90%/)).toBeInTheDocument()
  fireEvent.seeked(element)
  await waitFor(() => expect(save).toHaveBeenCalledWith({ duration: 100, position: 0, ranges: [{ start: 0, end: 90 }] }))
})

it('records 85 percent only after continuous playback, and rejects mismatched media duration', async () => {
  const first = setup()
  fireEvent.playing(first.element)
  await act(async () => { for (let time = 1; time <= 85; time++) first.tick(time); await Promise.resolve() })
  expect(screen.getByText(/实际播放覆盖 85%.*已达到/)).toBeInTheDocument()
  first.unmount()
  const second = setup()
  Object.defineProperty(second.element, 'duration', { value: 20 })
  fireEvent.loadedMetadata(second.element); fireEvent.playing(second.element); second.tick(1)
  expect(second.save).not.toHaveBeenCalled()
  expect(screen.getByText(/实际播放覆盖 0%/)).toBeInTheDocument()
})

it('pauses the background player when this track starts and yields when the background player starts again', () => {
  const pauseMedia = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  const background = { playing: false, completed: false, currentTime: 0, duration: 0, elapsedSeconds: 0, message: '', loadTrack: vi.fn(), play: vi.fn<() => Promise<void>>().mockResolvedValue(undefined), pause: vi.fn() }
  const props = { audio, save: vi.fn<() => Promise<void>>().mockResolvedValue(undefined), flush: vi.fn<() => Promise<void>>().mockResolvedValue(undefined), onPlayingChange: vi.fn() }
  const mounted = render(<AudioHost {...props} background={background} />)
  fireEvent.playing(screen.getByLabelText('教材原始音频'))
  expect(background.pause).toHaveBeenCalledTimes(1)
  mounted.rerender(<AudioHost {...props} background={{ ...background, playing: true }} />)
  expect(pauseMedia).toHaveBeenCalledTimes(1)
})
