// Microphone and loudspeaker for the live examiner (liveSession.ts).
// Up: mono 16 kHz 16-bit PCM in small chunks, and the same samples kept for the oral's own recording.
// Down: 24 kHz 16-bit PCM played in order; an interruption drops whatever has not been played yet.
import { downsample, encodePcm16Wave, MicrophoneError, SPEECH_SAMPLE_RATE } from '../speaking/recorder'

export const LIVE_OUTPUT_RATE = 24_000

export interface LiveMicrophone {
  /** Stops the microphone; the learner's side as a 16-bit WAVE (the format exam recordings are stored in), if anything was heard. */
  stop(): Promise<Blob | undefined>
}
export interface LivePlayer {
  play(pcm: Uint8Array): void
  /** Drops queued audio (the learner interrupted). */
  flush(): void
  close(): void
}

export function floatToPcm16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    out[index] = Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff)
  }
  return out
}
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength - bytes.byteLength % 2)
  const out = new Float32Array(view.byteLength / 2)
  for (let index = 0; index < out.length; index += 1) out[index] = view.getInt16(index * 2, true) / 0x8000
  return out
}

function microphoneMessage(error: unknown) {
  const name = error instanceof Error ? error.name : ''
  return ['NotAllowedError', 'SecurityError'].includes(name) ? '麦克风权限被拒绝。请到 系统设置 → 隐私与安全性 → 麦克风 允许 Benjour，然后再试。'
    : name === 'NotFoundError' ? '没有找到可用的麦克风。请连接麦克风后重试。'
      : name === 'NotReadableError' ? '麦克风无法读取，可能正在被其他应用占用。请关闭占用后重试。'
        : '麦克风未能打开，请检查设备后重试。'
}

/** Opens the microphone and hands each chunk to `onChunk` as it is heard. Echo cancellation keeps the examiner's voice out of it. */
export async function startLiveMicrophone(onChunk: (pcm: Int16Array) => void, maximumSeconds: number): Promise<LiveMicrophone> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') throw new MicrophoneError('这个浏览器不支持麦克风录音。')
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }) }
  catch (error) { throw new MicrophoneError(microphoneMessage(error), { cause: error }) }
  let context: AudioContext | undefined
  try {
    context = new AudioContext()
    if (context.state !== 'running') await context.resume()
    const source = context.createMediaStreamSource(stream), processor = context.createScriptProcessor(4096, 1, 1)
    const rate = context.sampleRate, kept: Float32Array[] = [], limit = Math.floor(maximumSeconds * SPEECH_SAMPLE_RATE)
    let total = 0
    processor.onaudioprocess = (event) => {
      const pcm = downsample(event.inputBuffer.getChannelData(0), rate)
      if (total < limit) { kept.push(pcm); total += pcm.length }
      onChunk(floatToPcm16(pcm))
    }
    source.connect(processor)
    processor.connect(context.destination)
    const running = context
    let stopped: Promise<Blob | undefined> | undefined
    return {
      stop: () => stopped ??= (async () => {
        processor.onaudioprocess = null
        for (const node of [processor, source]) { try { node.disconnect() } catch { /* Already disconnected. */ } }
        stream.getTracks().forEach((track) => track.stop())
        if (running.state !== 'closed') await running.close().catch(() => undefined)
        if (!total) return undefined
        const merged = new Float32Array(total)
        let offset = 0
        for (const chunk of kept) { merged.set(chunk, offset); offset += chunk.length }
        return new Blob([encodePcm16Wave(merged.slice(0, limit))], { type: 'audio/wav' })
      })(),
    }
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop())
    if (context && context.state !== 'closed') void context.close().catch(() => undefined)
    throw new MicrophoneError('录音设备未能启动，请检查麦克风后重试。', { cause: error })
  }
}

export function createLivePlayer(): LivePlayer {
  const context = new AudioContext()
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0
  return {
    play(pcm) {
      const samples = pcm16ToFloat(pcm)
      if (!samples.length || context.state === 'closed') return
      if (context.state !== 'running') void context.resume().catch(() => undefined)
      // The buffer carries its own rate; the context resamples to the output device.
      const buffer = context.createBuffer(1, samples.length, LIVE_OUTPUT_RATE)
      buffer.getChannelData(0).set(samples)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => { playing.delete(source) }
      next = Math.max(next, context.currentTime + 0.04)
      source.start(next)
      next += buffer.duration
      playing.add(source)
    },
    flush() {
      for (const source of playing) { source.onended = null; try { source.stop() } catch { /* Not started. */ } }
      playing.clear()
      next = 0
    },
    close() {
      this.flush()
      if (context.state !== 'closed') void context.close().catch(() => undefined)
    },
  }
}
