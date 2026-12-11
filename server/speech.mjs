import { existsSync, readFileSync, statSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SpeechProcess } from './speechProcess.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const voiceDirectory = join(root, 'models/tts/qwen3-tts-1.7b-fr')
const manifest = JSON.parse(readFileSync(join(voiceDirectory, 'parcours-voice.json'), 'utf8'))
const { id, name, language, gender, sampleRate, modelBytes, license, source } = manifest
const voice = { id, name, language, gender, sampleRate, modelBytes, license, source }
const bundledPython = join(root, 'SpeechRuntime/bin/python3.12')
const python = existsSync(bundledPython) ? bundledPython : join(root, 'artifacts/speech-runtime/python/bin/python3.12')
let engine

function speechEngine() {
  if (engine) return engine
  const cache = join(homedir(), 'Library/Caches/Parcours/speech-runtime')
  mkdirSync(cache, { recursive: true })
  engine = new SpeechProcess({ command: python, args: ['-B', '-I', join(root, 'server/speech-worker.py'), voiceDirectory],
    env: { ...process.env, HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false',
      NUMBA_CACHE_DIR: cache, PYTHONUNBUFFERED: '1' } })
  return engine
}

export function encodeWave(samples, sampleRate) {
  const wave = Buffer.alloc(44 + samples.length * 2)
  wave.write('RIFF', 0)
  wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVE', 8)
  wave.write('fmt ', 12)
  wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20)
  wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(sampleRate, 24)
  wave.writeUInt32LE(sampleRate * 2, 28)
  wave.writeUInt16LE(2, 32)
  wave.writeUInt16LE(16, 34)
  wave.write('data', 36)
  wave.writeUInt32LE(samples.length * 2, 40)
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]))
    wave.writeInt16LE(Math.round(sample * (sample < 0 ? 32_768 : 32_767)), 44 + index * 2)
  }
  return wave
}

export function speechStatus() {
  const modelAvailable = manifest.assets.every(asset => {
    try { return statSync(join(voiceDirectory, asset.path)).size === asset.bytes } catch { return false }
  })
  const runtimeAvailable = existsSync(python) && process.platform === 'darwin' && process.arch === 'arm64'
  return { available: modelAvailable && runtimeAvailable, voice,
    message: !modelAvailable ? '语音模型文件不完整，请重新安装应用。'
      : !runtimeAvailable ? '本地语音运行环境不可用，需要 Apple Silicon Mac。'
        : '模型已准备好，首次朗读会加载到本机内存。' }
}

export function decodeSpeechWave(encoded) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new Error('语音服务未返回有效音频。')
  const buffer = Buffer.from(encoded, 'base64')
  if (buffer.length < 4844 || buffer.length > 8_000_000
    || buffer.subarray(0, 4).toString() !== 'RIFF' || buffer.subarray(8, 12).toString() !== 'WAVE'
    || buffer.readUInt32LE(4) !== buffer.length - 8 || buffer.readUInt32LE(16) !== 16
    || buffer.readUInt16LE(20) !== 1 || buffer.readUInt16LE(22) !== 1
    || buffer.readUInt32LE(24) !== 24_000 || buffer.readUInt16LE(34) !== 16
    || buffer.subarray(36, 40).toString() !== 'data' || buffer.readUInt32LE(40) !== buffer.length - 44
    || (buffer.length - 44) % 2) throw new Error('语音服务返回的音频不完整，本次没有播放。')
  return { buffer, sampleRate: 24_000, durationSeconds: (buffer.length - 44) / 48_000, voice }
}

/** The same limits whichever service reads (this Mac or Google). */
export function speechInput(text, speed = 1) {
  const normalized = typeof text === 'string' ? text.trim() : ''
  if (!normalized) throw new Error('朗读内容不能为空。')
  if (normalized.length > 500) throw new Error('单次朗读不能超过 500 个字符。')
  const normalizedSpeed = Number(speed)
  if (!Number.isFinite(normalizedSpeed) || normalizedSpeed < 0.7 || normalizedSpeed > 1.3) {
    throw new Error('朗读速度必须在 0.7 到 1.3 之间。')
  }
  return { text: normalized, speed: normalizedSpeed }
}

export function synthesizeFrench(text, speed = 1, { signal } = {}) {
  const { text: normalized, speed: normalizedSpeed } = speechInput(text, speed)
  signal?.throwIfAborted()
  const status = speechStatus()
  if (!status.available) throw new Error(status.message)
  return speechEngine().generate(normalized, normalizedSpeed, signal).then(decodeSpeechWave)
}

export async function closeSpeechEngine() {
  const previous = engine
  engine = undefined
  await previous?.close()
}
