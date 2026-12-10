import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { homedir, platform, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { getEditoAudioPath } from './edito.mjs'
import { screenTranscription } from './transcriptGuard.mjs'
import { modelDirectories } from './contentLibrary.mjs'

export const TRANSCRIBE_CPP_VERSION = '0.1.3'

/** Every segment was silence, noise, music or a known Whisper hallucination: there is no speech to show. */
export class TranscriptionNoSpeechError extends Error {
  constructor(dropped = []) {
    super('没有听到说话。')
    this.name = 'TranscriptionNoSpeechError'
    this.code = 'no-speech'
    this.statusCode = 422
    this.dropped = dropped
  }
}
export const PCM_SAMPLE_RATE = 16_000
export const TRANSCRIPTION_SEGMENTATION = 'chunked-v2'
// Round 6: measured 500 ms tail windows in 94 real recordings. Six low-energy
// tails peak below 0.0039; the weakest remaining peaks are 0.0133. Keep a
// margin below those weaker active tails (see review-round6.mjs calibrate).
export const CONTINUATION_RMS = 0.01
export const MAX_CONTINUATIONS = 4
const MAX_AUDIO_SECONDS = 30 * 60
const MAX_PCM_BYTES = PCM_SAMPLE_RATE * Float32Array.BYTES_PER_ELEMENT * MAX_AUDIO_SECONDS
/** A decoder that hangs on a damaged file is killed after this, so the one-at-a-time compute queue moves on. */
export const DECODE_TIMEOUT_MS = 180_000
const DECODE_TIMEOUT_MESSAGE = '音频转换超时，这个文件可能已损坏。'
const MAX_MODEL_BYTES = 2_500_000_000

// sourceUrl 必须固定到上游提交号，不能用 resolve/main：上游会在 main 上替换同名文件，
// 导致下载到的文件与 expectedBytes / expectedSha256 不符，完整性校验必然失败。
export const TRANSCRIPTION_MODELS = [
  {
    id: 'whisper-large-v3-turbo-q5',
    label: 'Whisper large-v3-turbo · Q5',
    description: '推荐。法语准确率、速度与本机占用之间最均衡。',
    fileName: 'whisper-large-v3-turbo-Q5_K_M.gguf',
    expectedBytes: 619_628_192,
    expectedSha256: '065dce9c5c13c6b5f5b92b926a519ad3b4416ecbbe701a247835bda529d4b2a9',
    sourceUrl: 'https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf/resolve/d222c9f621c1128299248f2ded4d8a1820519780/whisper-large-v3-turbo-Q5_K_M.gguf',
    recommended: true,
  },
  {
    id: 'whisper-base-q5',
    label: 'Whisper Base · Q5',
    description: '轻量测试模型。下载更快，但不建议把它直接当作学习批改标准。',
    fileName: 'whisper-base-Q5_K_M.gguf',
    expectedBytes: 63_786_048,
    expectedSha256: '8e0feb7bc35780353cf31821018e601bb7b7cff6c9a0e17ada5a5db23f4db867',
    sourceUrl: 'https://huggingface.co/handy-computer/whisper-base-gguf/resolve/42fcd2077de47c36d779309e0e91b76ec620f56d/whisper-base-Q5_K_M.gguf',
    recommended: false,
  },
]

const modelById = new Map(TRANSCRIPTION_MODELS.map((model) => [model.id, model]))

let engineProbePromise
let audioDecoderInfo
let activeDownload
let downloadAbortController
let loadedModel
let loadedModelId
let computeQueue = Promise.resolve()

function dataRoot() {
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Parcours')
  if (platform() === 'win32') return join(process.env.APPDATA ?? homedir(), 'Parcours')
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'parcours')
}

export function transcriptionModelDirectory(path = process.env.PARCOURS_TRANSCRIBE_MODELS) {
  return resolve(path || join(dataRoot(), 'models'))
}

function ensureDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
}

function modelDefinition(modelId) {
  const model = modelById.get(modelId)
  if (!model) throw new Error('未知的本地转录模型。')
  return model
}

function installedModelAt(path) {
  if (!existsSync(path)) return { installed: false, installedBytes: 0 }
  const stat = statSync(path)
  return { installed: stat.isFile() && stat.size > 1_000_000 && hasGgufMagic(path), installedBytes: stat.size }
}

/**
 * Where a model is read from: the bundled content library's `models/` (self-use build, read-only)
 * when it holds a valid copy, else `directory`, the local folder that downloads and imports write to.
 */
function modelLocation(model, directory) {
  for (const folder of modelDirectories(directory)) {
    const path = join(folder, model.fileName), state = installedModelAt(path)
    if (state.installed) return { path, ...state, bundled: folder !== directory }
  }
  return { path: join(directory, model.fileName), ...installedModelAt(join(directory, model.fileName)), bundled: false }
}

function modelPath(modelId, directory = transcriptionModelDirectory()) {
  return modelLocation(modelDefinition(modelId), directory).path
}

function installedModel(model, directory) {
  const { installed, installedBytes, bundled } = modelLocation(model, directory)
  return { installed, installedBytes, ...(bundled ? { bundled: true } : {}) }
}

function publicModel(model, directory) {
  return {
    id: model.id,
    label: model.label,
    description: model.description,
    fileName: model.fileName,
    expectedBytes: model.expectedBytes,
    sourceUrl: model.sourceUrl,
    recommended: model.recommended,
    ...installedModel(model, directory),
  }
}

function publicDownload() {
  if (!activeDownload) return null
  const { partPath: _partPath, ...visible } = activeDownload
  return visible
}

async function probeEngine() {
  if (!engineProbePromise) {
    engineProbePromise = import('transcribe-cpp').then(({ getAvailableBackends }) => {
      const backends = getAvailableBackends()
      const preferred = backends.find((backend) => backend.kind === 'metal') ?? backends[0]
      return {
        available: true,
        packageVersion: TRANSCRIBE_CPP_VERSION,
        backend: preferred?.kind ?? null,
        device: preferred?.description ?? preferred?.name ?? null,
        backends: backends.map(({ kind, name, description, deviceType }) => ({ kind, name, description, deviceType })),
      }
    }).catch((error) => ({
      available: false,
      packageVersion: TRANSCRIBE_CPP_VERSION,
      backend: null,
      device: null,
      backends: [],
      message: error instanceof Error ? error.message : 'transcribe.cpp 无法加载。',
    }))
  }
  return engineProbePromise
}

export function probeAudioDecoder() {
  if (audioDecoderInfo) return audioDecoderInfo
  if (platform() === 'darwin') {
    const result = spawnSync('/usr/bin/afconvert', ['-h'], { encoding: 'utf8', timeout: 5_000 })
    const helpText = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    // afconvert prints valid help but exits with status 2 on current macOS.
    // The executable banner is a stronger availability signal than that exit code.
    if (!result.error && /Audio File Convert/i.test(helpText)) {
      audioDecoderInfo = { available: true, kind: 'afconvert', version: 'macOS Audio File Convert 2.0' }
      return audioDecoderInfo
    }
  }
  const result = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 5_000 })
  audioDecoderInfo = result.status === 0
    ? { available: true, kind: 'ffmpeg', version: result.stdout.split(/\r?\n/)[0] ?? 'ffmpeg' }
    : { available: false, kind: null, version: null, message: '没有可用的系统音频解码器；本地音频无法转换为模型输入。' }
  return audioDecoderInfo
}

export async function transcriptionStatus(options = {}) {
  const directory = transcriptionModelDirectory(options.directory)
  ensureDirectory(directory)
  const [engine, audioDecoder] = await Promise.all([
    options.engineProbe?.() ?? probeEngine(),
    Promise.resolve(options.audioDecoderProbe?.() ?? probeAudioDecoder()),
  ])
  return {
    engine,
    audioDecoder,
    modelDirectory: directory,
    models: TRANSCRIPTION_MODELS.map((model) => publicModel(model, directory)),
    download: publicDownload(),
    knownLimitation: 'macOS 使用系统 Audio File Convert 解码，不要求 Homebrew 或 FFmpeg；转录固定关闭 initial_prompt，并始终请求分段时间戳。',
  }
}

function unlinkIfPresent(path) {
  try {
    if (existsSync(path)) unlinkSync(path)
  } catch {
    // A failed cleanup should not hide the original download/import error.
  }
}

export function hasGgufMagic(path) {
  if (!existsSync(path) || statSync(path).size < 4) return false
  const descriptor = openSync(path, 'r')
  try {
    const magic = Buffer.alloc(4)
    return readSync(descriptor, magic, 0, 4, 0) === 4 && magic.toString('ascii') === 'GGUF'
  } finally {
    closeSync(descriptor)
  }
}

function validateModelArtifact(path) {
  const size = statSync(path).size
  if (size < 1_000_000) throw new Error('模型文件过小，下载或导入可能不完整。')
  if (size > MAX_MODEL_BYTES) throw new Error('模型文件超过 Parcours 允许的 2.5 GB 上限。')
  if (!hasGgufMagic(path)) throw new Error('所选文件不是有效的 GGUF 模型。')
  return size
}

function byteCounter(onBytes) {
  let total = 0
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length
      if (total > MAX_MODEL_BYTES) {
        callback(new Error('模型文件超过 Parcours 允许的 2.5 GB 上限。'))
        return
      }
      onBytes(total)
      callback(null, chunk)
    },
  })
}

function sha256File(path) {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256')
    const input = createReadStream(path)
    input.on('data', (chunk) => hash.update(chunk))
    input.once('error', rejectPromise)
    input.once('end', () => resolvePromise(hash.digest('hex')))
  })
}

async function runModelDownload(model, directory, signal) {
  ensureDirectory(directory)
  const target = join(directory, model.fileName)
  const partPath = `${target}.${randomUUID()}.part`
  activeDownload.partPath = partPath
  try {
    const response = await fetch(model.sourceUrl, {
      redirect: 'follow', signal,
      headers: { 'User-Agent': `Parcours/${TRANSCRIBE_CPP_VERSION}` },
    })
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}）。`)
    const headerLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(headerLength) && headerLength > 0) activeDownload.totalBytes = headerLength
    await pipeline(
      Readable.fromWeb(response.body),
      byteCounter((receivedBytes) => { activeDownload.receivedBytes = receivedBytes }),
      createWriteStream(partPath, { flags: 'wx', mode: 0o600 }),
    )
    const size = validateModelArtifact(partPath)
    const digest = await sha256File(partPath)
    if (digest !== model.expectedSha256) throw new Error('模型文件 SHA-256 完整性校验失败。')
    renameSync(partPath, target)
    activeDownload = {
      modelId: model.id, state: 'completed', receivedBytes: size, totalBytes: size,
      startedAt: activeDownload.startedAt, finishedAt: new Date().toISOString(),
    }
  } catch (error) {
    unlinkIfPresent(partPath)
    const cancelled = signal.aborted
    activeDownload = {
      modelId: model.id, state: cancelled ? 'cancelled' : 'failed',
      receivedBytes: activeDownload?.receivedBytes ?? 0,
      totalBytes: activeDownload?.totalBytes ?? model.expectedBytes,
      startedAt: activeDownload?.startedAt ?? new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      error: cancelled ? '模型下载已取消。' : error instanceof Error ? error.message : '模型下载失败。',
    }
  } finally {
    downloadAbortController = undefined
  }
}

export function startModelDownload(modelId, options = {}) {
  const model = modelDefinition(modelId)
  const directory = transcriptionModelDirectory(options.directory)
  ensureDirectory(directory)
  const installed = installedModel(model, directory)
  if (installed.installed) {
    activeDownload = {
      modelId, state: 'completed', receivedBytes: installed.installedBytes,
      totalBytes: installed.installedBytes, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    }
    return publicDownload()
  }
  if (activeDownload?.state === 'downloading') throw new Error('已有模型正在下载，请等待完成或先取消。')
  activeDownload = {
    modelId, state: 'downloading', receivedBytes: 0, totalBytes: model.expectedBytes,
    startedAt: new Date().toISOString(), partPath: '',
  }
  downloadAbortController = new AbortController()
  void runModelDownload(model, directory, downloadAbortController.signal)
  return publicDownload()
}

export function cancelModelDownload() {
  if (activeDownload?.state !== 'downloading' || !downloadAbortController) throw new Error('当前没有正在进行的模型下载。')
  downloadAbortController.abort()
  return { ...publicDownload(), state: 'cancelling' }
}

export async function importModelFromRequest(request, modelId, options = {}) {
  const model = modelDefinition(modelId)
  const directory = transcriptionModelDirectory(options.directory)
  ensureDirectory(directory)
  const target = join(directory, model.fileName)
  const partPath = `${target}.${randomUUID()}.part`
  const declaredBytes = Number(request.headers['content-length'])
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_MODEL_BYTES) throw new Error('模型文件超过 Parcours 允许的 2.5 GB 上限。')
  try {
    await pipeline(
      request,
      byteCounter(() => undefined),
      createWriteStream(partPath, { flags: 'wx', mode: 0o600 }),
    )
    const size = validateModelArtifact(partPath)
    renameSync(partPath, target)
    if (loadedModelId === modelId) {
      await enqueueCompute(async () => {
        loadedModel?.dispose()
        loadedModel = undefined
        loadedModelId = undefined
      })
    }
    return { modelId, installed: true, installedBytes: size }
  } catch (error) {
    unlinkIfPresent(partPath)
    throw error
  }
}

function decodeWithFfmpeg(audioPath, options = {}) {
  return new Promise((resolveOuter, rejectOuter) => {
    const child = spawn(options.ffmpegPath ?? 'ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', audioPath,
      '-vn', '-ac', '1', '-ar', String(PCM_SAMPLE_RATE), '-acodec', 'pcm_f32le', '-f', 'f32le', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    const { resolvePromise, rejectPromise } = decodeDeadline(child, options, resolveOuter, rejectOuter)
    const chunks = []
    const errors = []
    let bytes = 0
    let overflow = false
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_PCM_BYTES) {
        overflow = true
        child.kill('SIGKILL')
        return
      }
      chunks.push(chunk)
    })
    child.stderr.on('data', (chunk) => errors.push(chunk))
    child.once('error', (error) => rejectPromise(new Error(`无法启动 FFmpeg：${error.message}`)))
    child.once('close', (code) => {
      if (overflow) {
        rejectPromise(new Error('音频超过 30 分钟的本地转录上限。'))
        return
      }
      if (code !== 0) {
        const detail = Buffer.concat(errors).toString('utf8').trim()
        rejectPromise(new Error(detail ? `FFmpeg 转换失败：${detail}` : 'FFmpeg 转换失败。'))
        return
      }
      const buffer = Buffer.concat(chunks)
      if (!buffer.length || buffer.length % Float32Array.BYTES_PER_ELEMENT !== 0) {
        rejectPromise(new Error('FFmpeg 没有产生有效的 16 kHz PCM 音频。'))
        return
      }
      const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
      const pcm = new Float32Array(arrayBuffer)
      resolvePromise({ pcm, durationSeconds: pcm.length / PCM_SAMPLE_RATE })
    })
  })
}

export function parseFloat32Wave(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('系统音频转换没有产生有效的 WAVE 文件。')
  }
  let format
  let data
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > buffer.length) throw new Error('系统音频转换产生了不完整的 WAVE 文件。')
    if (id === 'fmt ' && size >= 16) {
      format = {
        encoding: buffer.readUInt16LE(start),
        channels: buffer.readUInt16LE(start + 2),
        sampleRate: buffer.readUInt32LE(start + 4),
        bitsPerSample: buffer.readUInt16LE(start + 14),
      }
    } else if (id === 'data') {
      data = buffer.subarray(start, end)
    }
    offset = end + (size % 2)
  }
  if (!format || format.encoding !== 3 || format.channels !== 1 || format.sampleRate !== PCM_SAMPLE_RATE || format.bitsPerSample !== 32) {
    throw new Error('系统音频转换没有产生单声道 16 kHz Float32 PCM。')
  }
  if (!data?.length || data.length % Float32Array.BYTES_PER_ELEMENT !== 0) {
    throw new Error('系统音频转换没有产生有效 PCM 数据。')
  }
  if (data.length > MAX_PCM_BYTES) throw new Error('音频超过 30 分钟的本地转录上限。')
  const arrayBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  return new Float32Array(arrayBuffer)
}

/**
 * Settles a decode once: on its own result, or after `options.decodeTimeoutMs` (default DECODE_TIMEOUT_MS)
 * by killing the decoder (SIGKILL) and rejecting at once, without waiting for a process that may not exit.
 */
function decodeDeadline(child, options, resolveOuter, rejectOuter, onTimeout = () => {}) {
  let settled = false
  const finish = (settle) => (value) => { if (settled) return; settled = true; clearTimeout(timer); settle(value) }
  const timer = setTimeout(() => {
    if (settled) return
    child.kill('SIGKILL')
    onTimeout()
    finish(rejectOuter)(new Error(DECODE_TIMEOUT_MESSAGE))
  }, options.decodeTimeoutMs ?? DECODE_TIMEOUT_MS)
  timer.unref?.()
  return { resolvePromise: finish(resolveOuter), rejectPromise: finish(rejectOuter) }
}

function decodeWithAfconvert(audioPath, options = {}) {
  return new Promise((resolveOuter, rejectOuter) => {
    const directory = mkdtempSync(join(tmpdir(), 'parcours-audio-'))
    const outputPath = join(directory, 'decoded.wav')
    const cleanup = () => rmSync(directory, { recursive: true, force: true })
    const child = spawn(options.afconvertPath ?? '/usr/bin/afconvert', [
      audioPath, '-o', outputPath, '-f', 'WAVE', '-d', `LEF32@${PCM_SAMPLE_RATE}`, '-c', '1',
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    const { resolvePromise, rejectPromise } = decodeDeadline(child, options, resolveOuter, rejectOuter, cleanup)
    const errors = []
    child.stderr.on('data', (chunk) => errors.push(chunk))
    child.once('error', (error) => {
      cleanup()
      rejectPromise(new Error(`无法启动 macOS 音频转换：${error.message}`))
    })
    child.once('close', (code) => {
      try {
        if (code !== 0) {
          const detail = Buffer.concat(errors).toString('utf8').trim()
          throw new Error(detail ? `macOS 音频转换失败：${detail}` : 'macOS 音频转换失败。')
        }
        // Checked before reading: a huge decoded file is refused without loading it.
        if (statSync(outputPath).size > MAX_PCM_BYTES + 4096) throw new Error('音频超过 30 分钟的本地转录上限。')
        const pcm = parseFloat32Wave(readFileSync(outputPath))
        resolvePromise({ pcm, durationSeconds: pcm.length / PCM_SAMPLE_RATE })
      } catch (error) {
        rejectPromise(error)
      } finally {
        cleanup()
      }
    })
  })
}

export function decodeAudioToFloat32(audioPath, options = {}) {
  const decoder = options.audioDecoder ?? probeAudioDecoder()
  if (decoder.kind === 'afconvert') return decodeWithAfconvert(audioPath, options)
  if (decoder.kind === 'ffmpeg') return decodeWithFfmpeg(audioPath, options)
  return Promise.reject(new Error(decoder.message ?? '没有可用的系统音频解码器。'))
}

function enqueueCompute(operation) {
  const task = computeQueue.then(operation, operation)
  computeQueue = task.catch(() => undefined)
  return task
}

async function loadModel(modelId, directory) {
  if (loadedModel && loadedModelId === modelId) return loadedModel
  loadedModel?.dispose()
  loadedModel = undefined
  loadedModelId = undefined
  const path = modelPath(modelId, directory)
  if (!existsSync(path)) throw new Error('所选本地转录模型尚未安装。请先在设置页下载或导入。')
  validateModelArtifact(path)
  const { TranscribeModel } = await import('transcribe-cpp')
  loadedModel = await TranscribeModel.load(path, { backend: 'auto' })
  loadedModelId = modelId
  return loadedModel
}

export function normalizeTranscriptionResult(result, context) {
  const text = typeof result.text === 'string' ? result.text.trim() : ''
  if (!text) throw new Error('本地模型没有生成可用文本。')
  return {
    text,
    language: result.language || 'fr',
    segments: Array.isArray(result.segments) ? result.segments.map(({ text: segmentText, t0Ms, t1Ms }) => ({
      text: String(segmentText).trim(), t0Ms: Number(t0Ms), t1Ms: Number(t1Ms),
    })) : [],
    truncated: Boolean(result.truncated),
    modelId: context.modelId,
    modelLabel: context.modelLabel,
    modelVariant: context.modelVariant,
    backend: context.backend,
    device: context.device,
    engineVersion: TRANSCRIBE_CPP_VERSION,
    segmentation: TRANSCRIPTION_SEGMENTATION,
    dropped: result.dropped ?? [],
    continuations: result.continuations ?? [],
    audioSeconds: context.audioSeconds,
    inferenceMs: context.inferenceMs,
    createdAt: new Date().toISOString(),
    source: 'local-machine-draft',
  }
}

export async function transcribeAudioPath(audioPath, modelId, options = {}) {
  const model = modelDefinition(modelId)
  const directory = transcriptionModelDirectory(options.directory)
  return enqueueCompute(async () => {
    const { pcm, durationSeconds } = await (options.decodeAudio?.(audioPath) ?? decodeAudioToFloat32(audioPath))
    const transcriber = options.model ?? await loadModel(modelId, directory)
    const startedAt = performance.now()
    const chunks = audioChunks(pcm), results = []
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const result = await transcribeChunk(pcm.subarray(chunk.start, chunk.end), transcriber, options.referenceText)
      const offset = chunk.start / PCM_SAMPLE_RATE * 1000
      result.dropped = result.dropped.map((s) => ({ ...s, t0Ms: s.t0Ms + offset, t1Ms: s.t1Ms + offset, chunk: chunkIndex }))
      result.continuations = result.continuations.map((s) => ({ ...s, startMs: s.startMs + offset, coveredMs: s.coveredMs + offset, chunk: chunkIndex }))
      results.push({ ...result, startMs: chunk.start / PCM_SAMPLE_RATE * 1000, endMs: chunk.end / PCM_SAMPLE_RATE * 1000 })
    }
    const result = joinChunkTranscriptions(results)
    if (!result.text.trim()) throw new TranscriptionNoSpeechError(result.dropped)
    const inferenceMs = Math.round(performance.now() - startedAt)
    const device = transcriber.device
    return normalizeTranscriptionResult(result, {
      modelId,
      modelLabel: model.label,
      modelVariant: transcriber.variant || model.id,
      backend: transcriber.backend || device?.kind || 'unknown',
      device: device?.description || device?.name || null,
      audioSeconds: Math.round(durationSeconds * 10) / 10,
      inferenceMs,
    })
  })
}

/** First active 500 ms window after the last nonempty segment. Energy only
 * detects sound, not speech: music is handled conservatively against print. */
export function continuationStart(pcm, coveredMs) {
  if (!Number.isFinite(coveredMs) || coveredMs < 0) return null
  const covered = Math.min(pcm.length, Math.ceil(coveredMs * PCM_SAMPLE_RATE / 1000))
  const window = PCM_SAMPLE_RATE / 2, step = PCM_SAMPLE_RATE / 10
  for (let start = covered; start + PCM_SAMPLE_RATE <= pcm.length; start += step) {
    let sum = 0
    for (let i = start; i < start + window; i++) sum += pcm[i] ** 2
    // Do not replay the already covered title: its final syllable can make
    // Whisper stop at the same pause again. Keep up to 200 ms before sound.
    if (Math.sqrt(sum / window) > CONTINUATION_RMS) return Math.max(covered, start - PCM_SAMPLE_RATE / 5)
  }
  return null
}

const phraseWords = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''
// Whole segments only. A quoted phrase inside a real sentence is not a
// hallucination. Never filter the first pass, or speech without a reference.
export const CONTINUATION_HALLUCINATIONS = [
  /^sous titrage(?: (?:fr|francais|societe radio canada|st \d+))?$/u,
  /^sous titres? (?:realises? (?:par la communaute )?|par la communaute )?amara org$/u,
  /^merci d avoir regarde(?: cette video)?$/u,
  /^merci d avoir visionne(?: cette video)?$/u,
  /^abonnez vous(?: a (?:ma|notre|la) chaine)?$/u,
]
export function continuationHallucination(text, referenceText) {
  if (typeof referenceText !== 'string') return false
  const phrase = phraseWords(text)
  return CONTINUATION_HALLUCINATIONS.some((pattern) => pattern.test(phrase))
    && !(` ${phraseWords(referenceText)} `).includes(` ${phrase} `)
}

// A resumed decode over a short tail or music can invent text: segments
// placed beyond the remaining audio, or in a script French speech never
// produces. The first pass is never filtered this way.
const NON_FRENCH_SCRIPT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u
export function continuationDropReason(segment, remainingMs, referenceText) {
  if (segment.t0Ms >= remainingMs || segment.t1Ms > remainingMs + 500) return 'continuation-out-of-range'
  if (NON_FRENCH_SCRIPT.test(segment.text) || !/\p{Script=Latin}/u.test(segment.text)) return 'continuation-not-french-script'
  return continuationHallucination(segment.text, referenceText) ? 'continuation-hallucination-not-in-print' : null
}

const coveredEnd = (result) => {
  const segment = result.segments?.filter((s) => s.text?.trim()).at(-1)
  return segment && Number.isFinite(Number(segment.t1Ms)) ? Number(segment.t1Ms) : result.text?.trim() ? null : 0
}

async function transcribeChunk(pcm, model, referenceText) {
  const settings = { task: 'transcribe', language: 'fr', timestamps: 'segment' }
  const durationMs = pcm.length / PCM_SAMPLE_RATE * 1000, dropped = [], continuations = []
  // Non-speech output (silence, noise, music, subtitle credits) is screened from every pass, first included.
  const screen = (raw, audio, pass, defer) => {
    const checked = screenTranscription(raw, audio, { referenceText, defer })
    const offsetMs = (pcm.length - audio.length) / PCM_SAMPLE_RATE * 1000
    for (const s of checked.screened) dropped.push({ ...s, t0Ms: s.t0Ms + offsetMs, t1Ms: s.t1Ms + offsetMs, ...(pass ? { continuation: pass } : {}) })
    return checked
  }
  let result = screen(await model.transcribe(pcm, settings), pcm, 0)
  for (let pass = 1; pass <= MAX_CONTINUATIONS; pass++) {
    const coveredMs = coveredEnd(result)
    if (coveredMs === null) break // Text without timestamps cannot locate a safe resumption.
    const start = continuationStart(pcm, coveredMs)
    if (start === null) break
    const startMs = start / PCM_SAMPLE_RATE * 1000
    // Segments the continuation check below drops keep its own reason in `dropped`.
    const retry = screen(await model.transcribe(pcm.subarray(start), settings), pcm.subarray(start), pass,
      (s) => continuationDropReason(s, durationMs - startMs, referenceText) !== null)
    const segments = (retry.segments?.length ? retry.segments : retry.text?.trim() ? [{ text: retry.text, t0Ms: 0, t1Ms: durationMs - startMs }] : []).filter((s) => {
      if (!s.text?.trim()) return false
      const reason = continuationDropReason(s, durationMs - startMs, referenceText)
      if (!reason) return true
      const t0Ms = Math.min(durationMs, startMs + Math.max(0, s.t0Ms))
      dropped.push({ text: s.text.trim(), t0Ms, t1Ms: Math.max(t0Ms, Math.min(durationMs, startMs + s.t1Ms)), reason, continuation: pass })
      return false
    })
    // Use actual coverage as the overlap boundary. The untranscribed tail
    // is not shared text; repeated exercises there must remain repeated.
    const merged = joinChunkTranscriptions([
      { ...result, startMs: 0, endMs: Math.min(durationMs, coveredMs) },
      { ...retry, text: segments.map((s) => s.text).join(' '), segments, startMs, endMs: durationMs },
    ])
    const newWords = chunkWords(merged.text).length - chunkWords(result.text ?? '').length
    continuations.push({ pass, startMs, coveredMs, newWords: Math.max(0, newWords), dropped: dropped.filter((s) => s.continuation === pass).length })
    if (newWords <= 0) { result = { ...result, truncated: Boolean(result.truncated || retry.truncated) }; break }
    result = merged
    if (coveredEnd(result) <= coveredMs) break
  }
  return { ...result, dropped, continuations }
}

/** Keep every decode below Whisper's 30 s window. A quiet 200 ms interval
 * must be both quiet absolutely and at most 1/4 of the local RMS; an energy
 * minimum alone is not silence. Continuous speech uses a 3 s overlap. */
export function audioChunks(pcm) {
  const chunks = [], window = PCM_SAMPLE_RATE / 5, step = PCM_SAMPLE_RATE / 50
  let start = 0
  while (pcm.length - start > 28 * PCM_SAMPLE_RATE) {
    const from = start + 18 * PCM_SAMPLE_RATE, until = start + 25 * PCM_SAMPLE_RATE
    let sum = 0, total = 0, minimum = Infinity, quietStart = from
    for (let i = from; i < until; i++) total += pcm[i] ** 2
    for (let i = from; i < from + window; i++) sum += pcm[i] ** 2
    for (let i = from; i + window <= until; i++) {
      if ((i - from) % step === 0 && sum < minimum) { minimum = Math.max(0, sum); quietStart = i }
      if (i + window < until) sum += pcm[i + window] ** 2 - pcm[i] ** 2
    }
    const rms = Math.sqrt(minimum / window), localRms = Math.sqrt(total / (until - from))
    const quiet = rms <= 0.015 && rms <= Math.max(0.0001, localRms * 0.25)
    const end = quiet ? quietStart + window / 2 : until
    chunks.push({ start, end, cut: quiet ? 'silence' : 'overlap' })
    start = quiet ? end : end - 3 * PCM_SAMPLE_RATE
  }
  chunks.push({ start, end: pcm.length, cut: 'end' })
  return chunks
}

const chunkWords = (text) => [...String(text).matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu)].map((m) => ({
  text: m[0].normalize('NFC').toLocaleLowerCase('fr').replace(/’/gu, "'"), start: m.index, end: m.index + m[0].length,
}))

// Only align words whose segments intersect the shared audio. No global
// deduplication: a repeated sentence later in the recording is real content.
function overlapPrefix(previous, current, startMs, previousEndMs) {
  const timedWords = (segments) => segments.flatMap((s) => {
    const tokens = chunkWords(s.text), duration = s.t1Ms - s.t0Ms
    return tokens.map((word, i) => ({ ...word, start: s.t0Ms + duration * i / tokens.length, end: s.t0Ms + duration * (i + 1) / tokens.length }))
  })
  const a = timedWords(previous).filter((w) => w.end > startMs - 500).slice(-80)
  const b = timedWords(current).filter((w) => w.start < previousEndMs + 500).slice(0, 80)
  let best = { length: 0, cost: Infinity, matches: 0 }
  for (let n = 1; n <= a.length; n++) {
    const suffix = a.slice(-n), costs = Array.from({ length: n + 1 }, () => new Uint16Array(b.length + 1))
    for (let i = 0; i <= n; i++) costs[i][0] = i
    for (let j = 0; j <= b.length; j++) costs[0][j] = j
    for (let i = 1; i <= n; i++) for (let j = 1; j <= b.length; j++) costs[i][j] = Math.min(costs[i - 1][j] + 1, costs[i][j - 1] + 1, costs[i - 1][j - 1] + (suffix[i - 1].text === b[j - 1].text ? 0 : 1))
    for (let j = 1; j <= b.length; j++) {
      const cost = costs[n][j], matches = Math.min(n, j) - cost
      // Small matches must be exact; longer matches may differ in one word.
      if (cost > Math.floor(Math.min(n, j) * 0.2) || suffix[0].text !== b[0].text || suffix.at(-1).text !== b[j - 1].text) continue
      if (matches > best.matches || matches === best.matches && cost < best.cost) best = { length: j, cost, matches }
    }
  }
  return best.length
}

export function joinChunkTranscriptions(chunks) {
  const segments = []
  let previousEndMs = 0
  for (const chunk of chunks) {
    const local = chunk.segments?.length ? chunk.segments : chunk.text?.trim() ? [{ text: chunk.text, t0Ms: 0, t1Ms: chunk.endMs - chunk.startMs }] : []
    const current = local.filter((s) => s.text?.trim()).map((s) => ({ text: s.text.trim(), t0Ms: chunk.startMs + Math.max(0, Number(s.t0Ms)), t1Ms: Math.min(chunk.endMs, chunk.startMs + Number(s.t1Ms)) }))
    let remove = chunk.startMs < previousEndMs ? overlapPrefix(segments, current, chunk.startMs, previousEndMs) : 0
    for (const segment of current) {
      const tokens = chunkWords(segment.text)
      if (remove && remove >= tokens.length) { remove -= tokens.length; continue }
      if (remove) {
        segment.text = segment.text.slice(tokens[remove].start)
        // Model timestamps are segment-level; the retained part has an
        // interpolated start, bounded by the audio and previous segment.
        segment.t0Ms += (segment.t1Ms - segment.t0Ms) * remove / tokens.length
        remove = 0
      }
      if (segments.length && segment.t0Ms < segments.at(-1).t1Ms) {
        const boundary = Math.max(segments.at(-1).t0Ms, Math.min(segment.t1Ms, (segments.at(-1).t1Ms + segment.t0Ms) / 2))
        // A segment that ends before the previous one starts still moves
        // forward, so timestamps stay ordered and t0Ms <= t1Ms.
        segments.at(-1).t1Ms = boundary; segment.t0Ms = boundary; segment.t1Ms = Math.max(segment.t1Ms, boundary)
      }
      segments.push(segment)
    }
    previousEndMs = chunk.endMs
  }
  return { text: segments.map((s) => s.text).join(' '), language: chunks.find((c) => c.language)?.language ?? 'fr', segments, truncated: chunks.some((c) => c.truncated), dropped: chunks.flatMap((c) => c.dropped ?? []), continuations: chunks.flatMap((c) => c.continuations ?? []) }
}

export async function transcribeEditoAudio(collection, trackNumber, modelId, options = {}) {
  const audioPath = getEditoAudioPath(collection, trackNumber, options.library)
  return transcribeAudioPath(audioPath, modelId, options)
}

export async function closeTranscriptionEngine() {
  await computeQueue
  loadedModel?.dispose()
  loadedModel = undefined
  loadedModelId = undefined
}

/** Picks the most accurate installed model for the learner's own speech. */
export function preferredInstalledModelId(directory = transcriptionModelDirectory()) {
  const installed = TRANSCRIPTION_MODELS.filter((model) => installedModel(model, directory).installed)
  return (installed.find((model) => model.recommended) ?? installed[0])?.id
}

/** Transcribes a mono 16 kHz Float32 WAVE recorded by the interface. */
export async function transcribeWaveBuffer(buffer, modelId, options = {}) {
  const pcm = parseFloat32Wave(buffer)
  return transcribeAudioPath('recorded-speech', modelId, {
    ...options,
    decodeAudio: async () => ({ pcm, durationSeconds: pcm.length / PCM_SAMPLE_RATE }),
  })
}
