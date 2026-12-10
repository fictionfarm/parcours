import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startSpeechRecorder } from './recorder'

afterEach(() => { vi.unstubAllGlobals() })
describe('v3 WAVE recorder resource boundary', () => {
  it('captures mono audio, resamples to 16 kHz, caps the take and releases the microphone once', async () => {
    const stop = vi.fn()
    const close = vi.fn().mockResolvedValue(undefined)
    const stream = { getTracks: () => [{ stop }] }
    const processor: { connect: () => void; disconnect: () => void; onaudioprocess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null } = {
      connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null,
    }
    const microphone = vi.fn().mockResolvedValue(stream)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: microphone } })
    vi.stubGlobal('Blob', NodeBlob)
    vi.stubGlobal('AudioContext', class {
      state = 'running'; sampleRate = 48000; destination = {}
      close = close
      createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() } }
      createScriptProcessor() { return processor }
      createAnalyser() { return { fftSize: 1024, disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() } }
    })
    const recorder = await startSpeechRecorder(0.01)
    processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4800).fill(0.2) } })
    const result = await recorder.stop()
    const wave = new DataView(await result.wav.arrayBuffer())
    const playback = new DataView(await result.playback.arrayBuffer())
    expect(wave.getUint16(20, true)).toBe(3)
    expect(playback.getUint16(20, true)).toBe(1)
    expect(wave.getUint16(22, true)).toBe(1)
    expect(wave.getUint32(24, true)).toBe(16000)
    expect(result.wav.size).toBe(44 + 160 * 4)
    expect(result.playback.size).toBe(44 + 160 * 2)
    expect(result.durationMs).toBe(10)
    recorder.cancel()
    expect(stop).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce()
    expect(processor.onaudioprocess).toBeNull()
  })
  it('releases a granted stream if the audio engine cannot resume', async () => {
    const stop = vi.fn()
    const close = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } })
    vi.stubGlobal('AudioContext', class {
      state = 'suspended'
      close = close
      resume() { return Promise.reject(new Error('audio engine failed')) }
    })
    await expect(startSpeechRecorder()).rejects.toThrow('录音设备未能启动')
    expect(stop).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce()
  })
})

describe('recording startup cancellation and permission errors', () => {
  it.each(['mediaDevices', 'AudioContext'])('explains unsupported %s before requesting a microphone', async (missing) => {
    const microphone = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: missing === 'mediaDevices' ? undefined : { getUserMedia: microphone } })
    vi.stubGlobal('AudioContext', missing === 'AudioContext' ? undefined : vi.fn())
    await expect(startSpeechRecorder()).rejects.toThrow('这个浏览器不支持麦克风录音。')
    expect(microphone).not.toHaveBeenCalled()
  })
  it.each([
    ['NotFoundError', '没有找到可用的麦克风'],
    ['NotReadableError', '麦克风无法读取，可能正在被其他应用占用'],
  ])('explains %s distinctly from a permission refusal', async (name, message) => {
    vi.stubGlobal('AudioContext', vi.fn())
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Unavailable', name)) } })
    await expect(startSpeechRecorder()).rejects.toThrow(message)
  })
  it.each(['NotAllowedError', 'SecurityError'])('explains an actual %s rejection without creating an audio engine', async (name) => {
    const engine = vi.fn()
    vi.stubGlobal('AudioContext', engine)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Denied', name)) } })
    await expect(startSpeechRecorder()).rejects.toThrow('麦克风权限被拒绝')
    expect(engine).not.toHaveBeenCalled()
  })
  it('cancels while AudioContext.resume is pending, releasing the granted stream before resume resolves', async () => {
    const stop = vi.fn()
    const close = vi.fn().mockResolvedValue(undefined)
    const createSource = vi.fn()
    let resume!: () => void
    const resumeEngine = vi.fn(() => new Promise<void>((resolve) => { resume = resolve }))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } })
    vi.stubGlobal('AudioContext', class {
      state = 'suspended'; close = close; resume = resumeEngine; createMediaStreamSource = createSource
    })
    const controller = new AbortController()
    const pending = startSpeechRecorder(60, controller.signal)
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(resumeEngine).toHaveBeenCalledOnce())
    controller.abort()
    await cancelled
    expect(stop).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce()
    resume()
    await Promise.resolve()
    expect(createSource).not.toHaveBeenCalled()
  })
  it('releases a late permission grant after the caller has already cancelled', async () => {
    const stop = vi.fn()
    const engine = vi.fn()
    let grant!: (value: { getTracks: () => { stop: () => void }[] }) => void
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(() => new Promise((resolve) => { grant = resolve })) } })
    vi.stubGlobal('AudioContext', engine)
    const controller = new AbortController()
    const pending = startSpeechRecorder(60, controller.signal)
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort(); await cancelled
    grant({ getTracks: () => [{ stop }] })
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
    expect(engine).not.toHaveBeenCalled()
  })
  it('does not finish a take before the audio engine has closed', async () => {
    let closeEngine!: () => void
    const close = vi.fn(() => new Promise<void>((resolve) => { closeEngine = resolve }))
    const stop = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } })
    vi.stubGlobal('AudioContext', class {
      state = 'running'; sampleRate = 16000; destination = {}; close = close
      createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() } }
      createScriptProcessor() { return { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null } }
      createAnalyser() { return { fftSize: 1024, disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() } }
    })
    const recorder = await startSpeechRecorder()
    const done = vi.fn()
    const pending = recorder.stop().then(done)
    await Promise.resolve()
    expect(stop).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
    closeEngine(); await pending
    expect(done).toHaveBeenCalledOnce()
  })
})
