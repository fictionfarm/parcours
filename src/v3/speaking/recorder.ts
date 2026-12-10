// Records the learner's voice as mono 16 kHz Float32 PCM. Audio stays on this
// Mac: it is sent only to the local transcription service on loopback.

export const SPEECH_SAMPLE_RATE = 16_000
const FRAME_MS = 30
const MIN_PAUSE_MS = 600

export interface SpeechMetrics {
  durationMs: number
  voicedMs: number
  pauseCount: number
  /** Silence share between the first and last voiced frame, 0–1. */
  pauseRatio: number
}

export interface RecordedSpeech {
  /** Float32 WAVE for the local transcription service. */
  wav: Blob
  /** 16-bit WAVE for playback and local storage (half the size, plays everywhere). */
  playback: Blob
  durationMs: number
  metrics: SpeechMetrics
}

export function downsample(input: Float32Array, fromRate: number, toRate = SPEECH_SAMPLE_RATE): Float32Array {
  if (fromRate === toRate) return input.slice()
  const ratio = fromRate / toRate
  const length = Math.floor(input.length / ratio)
  const output = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio)
    const end = Math.min(input.length, Math.floor((index + 1) * ratio))
    let sum = 0
    for (let cursor = start; cursor < end; cursor += 1) sum += input[cursor]
    output[index] = end > start ? sum / (end - start) : input[start] ?? 0
  }
  return output
}

export function encodeFloat32Wave(pcm: Float32Array, sampleRate = SPEECH_SAMPLE_RATE): ArrayBuffer {
  const dataBytes = pcm.length * 4
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)) }
  ascii(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true)
  ascii(36, 'data'); view.setUint32(40, dataBytes, true)
  new Float32Array(buffer, 44).set(pcm)
  return buffer
}

export function encodePcm16Wave(pcm: Float32Array, sampleRate = SPEECH_SAMPLE_RATE): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + pcm.length * 2)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)) }
  ascii(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  ascii(36, 'data'); view.setUint32(40, pcm.length * 2, true)
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[index]))
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return buffer
}

/** Energy-based voice activity. A coarse, same-device trend signal only. */
export function speechMetrics(pcm: Float32Array, sampleRate = SPEECH_SAMPLE_RATE): SpeechMetrics {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000))
  const energies: number[] = []
  for (let start = 0; start + frame <= pcm.length; start += frame) {
    let sum = 0
    for (let index = start; index < start + frame; index += 1) sum += pcm[index] * pcm[index]
    energies.push(Math.sqrt(sum / frame))
  }
  const durationMs = Math.round(pcm.length / sampleRate * 1000)
  if (!energies.length) return { durationMs, voicedMs: 0, pauseCount: 0, pauseRatio: 0 }
  const sorted = [...energies].sort((left, right) => left - right)
  const floor = sorted[Math.floor(sorted.length * 0.2)]
  const threshold = Math.max(0.01, floor * 2.5)
  const voiced = energies.map((energy) => energy >= threshold)
  const first = voiced.indexOf(true)
  const last = voiced.lastIndexOf(true)
  if (first < 0) return { durationMs, voicedMs: 0, pauseCount: 0, pauseRatio: 0 }
  let voicedFrames = 0
  let pauseCount = 0
  let silentRun = 0
  let silentInside = 0
  for (let index = first; index <= last; index += 1) {
    if (voiced[index]) {
      voicedFrames += 1
      if (silentRun * FRAME_MS >= MIN_PAUSE_MS) pauseCount += 1
      silentRun = 0
    } else {
      silentRun += 1
      silentInside += 1
    }
  }
  const span = last - first + 1
  return { durationMs, voicedMs: voicedFrames * FRAME_MS, pauseCount, pauseRatio: Math.round(silentInside / span * 100) / 100 }
}

export interface SpeechRecorder {
  /** 0–1 input level for a meter. */
  level(): number
  stop(): Promise<RecordedSpeech>
  cancel(): void
}

export class MicrophoneError extends Error {}

/** Stop waiting for a suspended engine on navigation; the underlying stream is released separately. */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason instanceof Error ? signal.reason : new DOMException('录音已取消。', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)).catch(() => undefined)
  })
}

export async function startSpeechRecorder(maximumSeconds = 180, signal?: AbortSignal): Promise<SpeechRecorder> {
  signal?.throwIfAborted()
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') throw new MicrophoneError('这个浏览器不支持麦克风录音。')
  let stream: MediaStream
  try {
    // getUserMedia itself cannot be aborted. A late grant still has to stop every track.
    stream = await abortable(navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then((value) => {
      if (signal?.aborted) { value.getTracks().forEach((track) => track.stop()); signal.throwIfAborted() }
      return value
    }), signal)
  } catch (error) {
    signal?.throwIfAborted()
    const name = error instanceof DOMException || error instanceof Error ? error.name : ''
    const message = ['NotAllowedError', 'SecurityError'].includes(name)
      ? '麦克风权限被拒绝。请到 系统设置 → 隐私与安全性 → 麦克风 允许 Benjour，然后再试。'
      : name === 'NotFoundError' ? '没有找到可用的麦克风。请连接麦克风后重试。'
        : name === 'NotReadableError' ? '麦克风无法读取，可能正在被其他应用占用。请关闭占用后重试。'
          : '麦克风未能打开，请检查设备后重试。'
    throw new MicrophoneError(message, { cause: error })
  }
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let processor: ScriptProcessorNode | undefined
  let analyser: AnalyserNode | undefined
  let released = false
  let closed: Promise<void> = Promise.resolve()
  const abort = () => { void release() }
  const release = () => {
    if (released) return closed
    released = true
    signal?.removeEventListener('abort', abort)
    if (processor) processor.onaudioprocess = null
    // A disconnected node must not prevent the remaining tracks from stopping.
    for (const node of [processor, source, analyser]) { try { node?.disconnect() } catch { /* Already disconnected. */ } }
    stream.getTracks().forEach((track) => track.stop())
    if (context && context.state !== 'closed') closed = context.close().catch(() => undefined)
    return closed
  }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    signal?.throwIfAborted()
    context = new AudioContext()
    if (context.state !== 'running') await abortable(context.resume(), signal)
    signal?.throwIfAborted()
    source = context.createMediaStreamSource(stream)
    processor = context.createScriptProcessor(4096, 1, 1)
    analyser = context.createAnalyser()
    analyser.fftSize = 1024
    const chunks: Float32Array[] = []
    processor.onaudioprocess = (event) => { chunks.push(new Float32Array(event.inputBuffer.getChannelData(0))) }
    source.connect(analyser)
    source.connect(processor)
    processor.connect(context.destination)
    const levelBuffer = new Float32Array(analyser.fftSize)
    const recordingContext = context
    const recordingAnalyser = analyser
    return {
      level() {
        recordingAnalyser.getFloatTimeDomainData(levelBuffer)
        let peak = 0
        for (const value of levelBuffer) peak = Math.max(peak, Math.abs(value))
        return Math.min(1, peak * 2.2)
      },
      async stop() {
        const rate = recordingContext.sampleRate
        await release()
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
        const merged = new Float32Array(total)
        let offset = 0
        for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
        const pcm = downsample(merged, rate).slice(0, Math.floor(maximumSeconds * SPEECH_SAMPLE_RATE))
        const metrics = speechMetrics(pcm)
        return {
          wav: new Blob([encodeFloat32Wave(pcm)], { type: 'audio/wav' }),
          playback: new Blob([encodePcm16Wave(pcm)], { type: 'audio/wav' }),
          durationMs: metrics.durationMs,
          metrics,
        }
      },
      cancel: () => { void release() },
    }
  } catch (error) {
    await release()
    signal?.throwIfAborted()
    throw new MicrophoneError('录音设备未能启动，请检查麦克风后重试。', { cause: error })
  }
}
