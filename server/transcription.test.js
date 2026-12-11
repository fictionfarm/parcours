import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  decodeAudioToFloat32,
  continuationDropReason,
  continuationHallucination,
  continuationStart,
  CONTINUATION_RMS,
  hasGgufMagic,
  importModelFromRequest,
  joinChunkTranscriptions,
  normalizeTranscriptionResult,
  parseFloat32Wave,
  preferredInstalledModelId,
  probeAudioDecoder,
  startModelDownload,
  transcribeAudioPath,
  transcriptionStatus,
  TRANSCRIPTION_MODELS,
} from './transcription.mjs'

const directories = []

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'parcours-transcribe-'))
  directories.push(directory)
  return directory
}

function writeModel(path) {
  writeFileSync(path, Buffer.from('GGUF'))
  truncateSync(path, 1_000_100)
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('local transcription service', () => {
  it('reports engine, system audio decoder and installed-model state without exposing model contents', async () => {
    const directory = temporaryDirectory()
    // A base model downloaded before 2026-12-11 stays on disk but is neither listed nor used.
    writeModel(join(directory, 'whisper-base-Q5_K_M.gguf'))
    const corrupt = join(directory, 'whisper-large-v3-turbo-Q5_K_M.gguf')
    writeFileSync(corrupt, Buffer.from('NOPE'))
    truncateSync(corrupt, 1_000_100)

    const status = await transcriptionStatus({
      directory,
      engineProbe: () => Promise.resolve({ available: true, backend: 'metal', device: 'Apple GPU', backends: [] }),
      audioDecoderProbe: () => ({ available: true, kind: 'afconvert', version: 'system test' }),
    })

    expect(status.engine).toMatchObject({ available: true, backend: 'metal' })
    expect(status.audioDecoder).toMatchObject({ available: true, kind: 'afconvert' })
    expect(status.models.map(({ id }) => id)).toEqual(['whisper-large-v3-turbo-q5'])
    expect(status.models[0]).toMatchObject({ installed: false, installedBytes: 1_000_100 })
    expect(preferredInstalledModelId(directory)).toBeUndefined()
    expect(existsSync(join(directory, 'whisper-base-Q5_K_M.gguf'))).toBe(true)
    writeModel(corrupt)
    expect(preferredInstalledModelId(directory)).toBe('whisper-large-v3-turbo-q5')
  })

  it('accepts only GGUF model artifacts and imports them into the fixed model directory', async () => {
    const directory = temporaryDirectory()
    const payload = Buffer.alloc(1_000_100)
    payload.write('GGUF')
    const request = Object.assign(Readable.from([payload]), { headers: { 'content-length': String(payload.length) } })

    await expect(importModelFromRequest(request, 'whisper-large-v3-turbo-q5', { directory })).resolves.toMatchObject({
      modelId: 'whisper-large-v3-turbo-q5', installed: true, installedBytes: payload.length,
    })
    const installedPath = join(directory, 'whisper-large-v3-turbo-Q5_K_M.gguf')
    expect(hasGgufMagic(installedPath)).toBe(true)
    expect(readFileSync(installedPath).subarray(0, 4).toString('ascii')).toBe('GGUF')

    const invalid = join(directory, 'invalid.gguf')
    writeFileSync(invalid, 'not a model')
    expect(hasGgufMagic(invalid)).toBe(false)

    const invalidPayload = Buffer.alloc(1_000_100)
    const invalidRequest = Object.assign(Readable.from([invalidPayload]), { headers: { 'content-length': String(invalidPayload.length) } })
    await expect(importModelFromRequest(invalidRequest, 'whisper-large-v3-turbo-q5', { directory })).rejects.toThrow(/不是有效的 GGUF/)
  })

  it('pins every model download URL to an upstream commit instead of a branch', () => {
    expect(TRANSCRIPTION_MODELS.length).toBeGreaterThan(0)
    for (const model of TRANSCRIPTION_MODELS) {
      const url = new URL(model.sourceUrl)
      expect(url.protocol).toBe('https:')
      expect(url.hostname).toBe('huggingface.co')
      const [, , , resolve, revision, ...rest] = url.pathname.split('/')
      expect(resolve).toBe('resolve')
      expect(revision).toMatch(/^[0-9a-f]{40}$/)
      expect(rest.join('/')).toBe(model.fileName)
    }
  })

  it('rejects a fixed-source download when its published SHA-256 does not match', async () => {
    const directory = temporaryDirectory()
    const payload = Buffer.alloc(1_000_100)
    payload.write('GGUF')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(payload, {
      status: 200,
      headers: { 'content-length': String(payload.length) },
    }))))

    expect(startModelDownload('whisper-large-v3-turbo-q5', { directory })).toMatchObject({ state: 'downloading' })
    await vi.waitFor(async () => {
      const status = await transcriptionStatus({
        directory,
        engineProbe: () => Promise.resolve({ available: true, backend: 'cpu', device: 'CPU', backends: [] }),
        audioDecoderProbe: () => ({ available: true, kind: 'afconvert', version: 'system test' }),
      })
      expect(status.download).toMatchObject({ state: 'failed', error: expect.stringMatching(/SHA-256/) })
    })
    expect(existsSync(join(directory, 'whisper-large-v3-turbo-Q5_K_M.gguf'))).toBe(false)
  })

  it('runs French segment transcription without an initial prompt and records engine provenance', async () => {
    const directory = temporaryDirectory()
    const transcribe = vi.fn(() => Promise.resolve({
      text: ' Bonjour à toutes et à tous. ', language: 'fr',
      segments: [{ text: ' Bonjour à toutes et à tous. ', t0Ms: 0, t1Ms: 2_000 }],
      truncated: false,
    }))
    const model = {
      transcribe,
      variant: 'whisper-base', backend: 'metal',
      device: { kind: 'metal', name: 'MTL0', description: 'Apple GPU' },
    }

    const result = await transcribeAudioPath('/private/audio.mp3', 'whisper-large-v3-turbo-q5', {
      directory,
      model,
      decodeAudio: () => Promise.resolve({ pcm: new Float32Array(32_000).fill(0.2), durationSeconds: 2 }),
    })

    expect(transcribe).toHaveBeenCalledWith(expect.any(Float32Array), {
      task: 'transcribe', language: 'fr', timestamps: 'segment',
    })
    expect(result).toMatchObject({
      text: 'Bonjour à toutes et à tous.', language: 'fr', modelId: 'whisper-large-v3-turbo-q5',
      modelVariant: 'whisper-base', backend: 'metal', device: 'Apple GPU', audioSeconds: 2,
      source: 'local-machine-draft', truncated: false,
    })
  })

  it('parses the system decoder Float32 WAVE output without external FFmpeg', () => {
    const samples = new Float32Array([0, 0.25, -0.25, 1])
    const data = Buffer.from(samples.buffer)
    const wave = Buffer.alloc(44 + data.length)
    wave.write('RIFF', 0)
    wave.writeUInt32LE(wave.length - 8, 4)
    wave.write('WAVE', 8)
    wave.write('fmt ', 12)
    wave.writeUInt32LE(16, 16)
    wave.writeUInt16LE(3, 20)
    wave.writeUInt16LE(1, 22)
    wave.writeUInt32LE(16_000, 24)
    wave.writeUInt32LE(64_000, 28)
    wave.writeUInt16LE(4, 32)
    wave.writeUInt16LE(32, 34)
    wave.write('data', 36)
    wave.writeUInt32LE(data.length, 40)
    data.copy(wave, 44)
    expect([...parseFloat32Wave(wave)]).toEqual([...samples])
  })

  it.skipIf(process.platform !== 'darwin')('detects the built-in macOS decoder before any external FFmpeg', () => {
    expect(probeAudioDecoder()).toMatchObject({
      available: true,
      kind: 'afconvert',
      version: expect.stringMatching(/Audio File Convert/),
    })
  })

  it.skipIf(process.platform !== 'darwin')('decodes audio through the clean-macOS system component', async () => {
    const directory = temporaryDirectory()
    const input = join(directory, 'input.wav')
    const samples = new Float32Array(16_000)
    for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin((index / 16_000) * Math.PI * 440) * 0.1
    const data = Buffer.from(samples.buffer)
    const wave = Buffer.alloc(44 + data.length)
    wave.write('RIFF', 0)
    wave.writeUInt32LE(wave.length - 8, 4)
    wave.write('WAVE', 8)
    wave.write('fmt ', 12)
    wave.writeUInt32LE(16, 16)
    wave.writeUInt16LE(3, 20)
    wave.writeUInt16LE(1, 22)
    wave.writeUInt32LE(16_000, 24)
    wave.writeUInt32LE(64_000, 28)
    wave.writeUInt16LE(4, 32)
    wave.writeUInt16LE(32, 34)
    wave.write('data', 36)
    wave.writeUInt32LE(data.length, 40)
    data.copy(wave, 44)
    writeFileSync(input, wave)

    const result = await decodeAudioToFloat32(input, {
      audioDecoder: { available: true, kind: 'afconvert', version: 'system' },
    })
    expect(result.pcm).toBeInstanceOf(Float32Array)
    expect(result.durationSeconds).toBeCloseTo(1, 1)
  })

  it('rejects empty model output before it can become a correction reference', () => {
    expect(() => normalizeTranscriptionResult({ text: '   ' }, {
      modelId: 'whisper-large-v3-turbo-q5', modelLabel: 'Whisper large-v3-turbo · Q5', modelVariant: 'whisper-large-v3-turbo',
      backend: 'metal', device: 'Apple GPU', audioSeconds: 1, inferenceMs: 1,
    })).toThrow(/没有生成可用文本/)
  })
})

function fakeAudio(seconds, quiet) {
  const pcm = new Float32Array(seconds * 16_000).fill(0.2)
  if (quiet) pcm.fill(0, Math.round(quiet[0] * 16_000), Math.round(quiet[1] * 16_000))
  return { pcm, durationSeconds: seconds }
}
it('chooses the quiet 200 ms interval in 18–25 s and offsets every chunk timestamp', async () => {
  const decoded = fakeAudio(42, [21.2, 21.4]), lengths = []
  const model = { transcribe: vi.fn(async (pcm) => {
    lengths.push(pcm.length / 16_000)
    return { text: lengths.length === 1 ? 'Le jardin est ouvert.' : 'Les oiseaux arrivent.', segments: [{ text: lengths.length === 1 ? 'Le jardin est ouvert.' : 'Les oiseaux arrivent.', t0Ms: 100, t1Ms: pcm.length / 16 }] }
  }) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => decoded })
  expect(lengths).toHaveLength(2)
  expect(lengths[0]).toBeCloseTo(21.3, 2); expect(lengths[1]).toBeCloseTo(20.7, 2)
  expect(result.segments[1].t0Ms).toBeCloseTo(21_400, 0)
  expect(result.segments[1].t1Ms).toBeCloseTo(42_000, 0)
  expect(result.text).toBe('Le jardin est ouvert. Les oiseaux arrivent.')
  expect(result.segmentation).toBe('chunked-v2')
})
it('uses 25 s / 3 s overlap for continuous speech and removes aligned words across segments', async () => {
  const model = { transcribe: vi.fn()
    .mockResolvedValueOnce({ text: 'Nous allons au jardin bleu.', segments: [{ text: 'Nous allons', t0Ms: 0, t1Ms: 2000 }, { text: 'au jardin bleu.', t0Ms: 22_000, t1Ms: 25_000 }] })
    .mockResolvedValueOnce({ text: 'Au jardin bleu, les oiseaux chantent. Au jardin bleu.', segments: [{ text: 'Au jardin', t0Ms: 0, t1Ms: 2000 }, { text: 'bleu, les oiseaux chantent.', t0Ms: 2000, t1Ms: 5000 }, { text: 'Au jardin bleu.', t0Ms: 6000, t1Ms: 8000 }] }) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(30) })
  expect(model.transcribe.mock.calls.map(([p]) => p.length / 16_000)).toEqual([25, 8])
  expect(result.text).toBe('Nous allons au jardin bleu. les oiseaux chantent. Au jardin bleu.')
  expect(result.segments.at(-1)).toMatchObject({ t0Ms: 28_000, t1Ms: 30_000 })
  expect(result.segments.every((s, i) => s.t0Ms <= s.t1Ms && (!i || s.t0Ms >= result.segments[i - 1].t1Ms))).toBe(true)
})
it('keeps timestamps ordered when an overlapping segment ends before the previous one starts', () => {
  const result = joinChunkTranscriptions([
    { text: 'Un deux', segments: [{ text: 'Un deux', t0Ms: 44_000, t1Ms: 46_000 }], startMs: 0, endMs: 47_000 },
    { text: 'trois quatre', segments: [{ text: 'trois quatre', t0Ms: 0, t1Ms: 640 }], startMs: 43_000, endMs: 60_000 },
  ])
  expect(result.text).toBe('Un deux trois quatre')
  expect(result.segments.every((s, i) => s.t0Ms <= s.t1Ms && (!i || s.t0Ms >= result.segments[i - 1].t1Ms))).toBe(true)
})
it('keeps fully covered short audio in one call, including the 28 s boundary', async () => {
  const model = { transcribe: vi.fn(async () => ({ text: 'Bonjour.', segments: [{ text: 'Bonjour.', t0Ms: 250, t1Ms: 28_050 }] })) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(28) })
  expect(model.transcribe).toHaveBeenCalledTimes(1)
  expect(result.segments[0].t0Ms).toBe(250)
  expect(result.segments[0].t1Ms).toBe(28_000)
})
it('does not deduplicate repeated words across a silence cut, and propagates truncation', async () => {
  const model = { transcribe: vi.fn(async (pcm) => ({ text: 'Encore.', segments: [{ text: 'Encore.', t0Ms: 0, t1Ms: pcm.length / 16 }], truncated: true })) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(40, [20, 20.2]) })
  expect(result.text).toBe('Encore. Encore.')
  expect(result.truncated).toBe(true)
})
it('joins nonempty chunks even when a quiet tail produces no text', async () => {
  const model = { transcribe: vi.fn().mockResolvedValueOnce({ text: 'Bonjour.', segments: [{ text: 'Bonjour.', t0Ms: 0, t1Ms: 1000 }] }).mockResolvedValueOnce({ text: '', segments: [] }) }
  expect((await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(30, [1, 30]) })).text).toBe('Bonjour.')
})

const segmentResult = (text, t0Ms = 0, t1Ms = 2000) => ({ text, segments: [{ text, t0Ms, t1Ms }] })
it('resumes after a title and pause, ignoring empty trailing segments and adding the offset', async () => {
  const decoded = fakeAudio(12, [2, 4])
  const model = { transcribe: vi.fn()
    .mockResolvedValueOnce({ ...segmentResult('Exercice 2, page 14.'), segments: [...segmentResult('Exercice 2, page 14.').segments, { text: ' ', t0Ms: 2000, t1Ms: 12_000 }] })
    .mockResolvedValueOnce(segmentResult('Nous allons au jardin.', 600, 8600)) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => decoded })
  expect(model.transcribe.mock.calls.map(([p]) => p.length / 16_000)).toEqual([12, 8.6])
  expect(result.text).toBe('Exercice 2, page 14. Nous allons au jardin.')
  expect(result.segments[1]).toEqual({ text: 'Nous allons au jardin.', t0Ms: 4000, t1Ms: 12_000 })
  expect(result.continuations).toEqual([{ chunk: 0, pass: 1, startMs: 3400, coveredMs: 2000, newWords: 4, dropped: 0 }])
})
it('does not resume in silence, low energy noise, or the last subsecond of a chunk', async () => {
  for (const decoded of [fakeAudio(12, [2, 12]), { pcm: new Float32Array(12 * 16000).fill(CONTINUATION_RMS / 4), durationSeconds: 12 }, fakeAudio(2.9)]) {
    const model = { transcribe: vi.fn(async () => segmentResult('Bonjour.')) }
    const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => decoded })
    expect(model.transcribe).toHaveBeenCalledTimes(1)
    expect(result.continuations).toEqual([])
  }
  expect(continuationStart(fakeAudio(5).pcm, NaN)).toBeNull()
})
it.each(['Sous-titrage…', 'Sous-titrage Société Radio-Canada', 'Sous-titrage ST’ 501', 'Sous-titres réalisés par la communauté Amara.org', "Merci d'avoir regardé cette vidéo !", "Merci d’avoir visionné cette vidéo.", 'Abonnez-vous à notre chaîne !'])('drops a whole continuation hallucination and records its absolute time: %s', async (phrase) => {
  const model = { transcribe: vi.fn().mockResolvedValueOnce(segmentResult('Bonjour.')).mockResolvedValueOnce(segmentResult(phrase, 300, 1200)) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(10), referenceText: 'Bonjour au jardin.' })
  expect(model.transcribe).toHaveBeenCalledTimes(2)
  expect(result.text).toBe('Bonjour.')
  expect(result.dropped).toEqual([{ text: phrase, t0Ms: 2300, t1Ms: 3200, reason: 'continuation-hallucination-not-in-print', continuation: 1, chunk: 0 }])
})
it('keeps matching printed phrases, embedded phrases and unknown references; screens a whole first-pass credit', async () => {
  const phrase = 'Merci d’avoir regardé.'
  expect(continuationHallucination(phrase, "Le texte dit : Merci d'avoir regardé !")).toBe(false)
  expect(continuationHallucination(`Il dit : ${phrase}`, 'Bonjour.')).toBe(false)
  expect(continuationHallucination(phrase)).toBe(false)
  const model = { transcribe: vi.fn().mockResolvedValueOnce(segmentResult(phrase)).mockResolvedValueOnce(segmentResult('Nous partons. Merci d’avoir regardé.', 300, 8200)) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(10), referenceText: 'Bonjour.' })
  // The first pass is screened too now (transcriptGuard.mjs): a whole-segment credit not in print is dropped;
  // inside a real sentence it stays.
  expect(result.text).toBe('Nous partons. Merci d’avoir regardé.')
  expect(result.dropped).toEqual([expect.objectContaining({ text: phrase, reason: 'known-hallucination', chunk: 0 })])
})
it('stops when continuation is empty or adds only punctuation', async () => {
  for (const retry of [{ text: '', segments: [] }, segmentResult('…', 0, 200)]) {
    const model = { transcribe: vi.fn().mockResolvedValueOnce(segmentResult('Bonjour.', 1800, 2000)).mockResolvedValueOnce(retry) }
    const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(10) })
    expect(model.transcribe).toHaveBeenCalledTimes(2)
    expect(result.text).toBe('Bonjour.')
    expect(result.continuations[0].newWords).toBe(0)
  }
})
it('limits continuations to four per chunk, including nonzero chunk offsets', async () => {
  let count = 0
  const model = { transcribe: vi.fn(async () => segmentResult(`Phrase ${++count}.`, 200, 1000)) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(40, [20, 20.2]) })
  expect(model.transcribe).toHaveBeenCalledTimes(10)
  expect(result.continuations.map((c) => c.pass)).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
  expect(result.continuations[4]).toMatchObject({ chunk: 1, startMs: 21_100, coveredMs: 21_100 })
  expect(result.segments[6].t0Ms).toBe(21_300)
})
it('offsets dropped segments in later chunks and retains real speech from the same continuation', async () => {
  const model = { transcribe: vi.fn()
    .mockResolvedValueOnce(segmentResult('Première partie.', 0, 20_100))
    .mockResolvedValueOnce(segmentResult('Exercice 2.', 0, 2000))
    .mockResolvedValueOnce({ text: "Le jardin est ouvert. Merci d'avoir regardé.", segments: [{ text: 'Le jardin est ouvert.', t0Ms: 200, t1Ms: 4000 }, { text: "Merci d'avoir regardé.", t0Ms: 4000, t1Ms: 8000 }] })
    .mockResolvedValueOnce({ text: '', segments: [] }) }
  const result = await transcribeAudioPath('authored', 'whisper-large-v3-turbo-q5', { model, decodeAudio: () => fakeAudio(40, [20, 20.2]), referenceText: 'Le jardin est ouvert.' })
  expect(result.text).toBe('Première partie. Exercice 2. Le jardin est ouvert.')
  expect(result.segments.at(-1)).toEqual({ text: 'Le jardin est ouvert.', t0Ms: 22_300, t1Ms: 26_100 })
  expect(result.dropped).toEqual([{ text: "Merci d'avoir regardé.", t0Ms: 26_100, t1Ms: 30_100, reason: 'continuation-hallucination-not-in-print', continuation: 1, chunk: 1 }])
  expect(model.transcribe).toHaveBeenCalledTimes(4)
})

it('drops continuation segments beyond the remaining audio or in a script French speech never produces', () => {
  expect(continuationDropReason({ text: 'arabic', t0Ms: 5640, t1Ms: 2019 }, 2020)).toBe('continuation-out-of-range')
  expect(continuationDropReason({ text: 'ou à', t0Ms: 500, t1Ms: 3000 }, 2020)).toBe('continuation-out-of-range')
  expect(continuationDropReason({ text: '南', t0Ms: 0, t1Ms: 3283 }, 3320)).toBe('continuation-not-french-script')
  expect(continuationDropReason({ text: 'rép安全', t0Ms: 0, t1Ms: 900 }, 2020)).toBe('continuation-not-french-script')
  expect(continuationDropReason({ text: '…', t0Ms: 0, t1Ms: 900 }, 2020)).toBe('continuation-not-french-script')
  expect(continuationDropReason({ text: 'Salut Fred !', t0Ms: 0, t1Ms: 2400 }, 2020)).toBeNull()
})
