// @vitest-environment node
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decodeAudioToFloat32, transcribeAudioPath } from './transcription.mjs'

const directories = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })
/** A stand-in decoder that records its pid and then hangs, like a decoder stuck on a damaged file. */
function hangingDecoder() {
  const directory = mkdtempSync(join(tmpdir(), 'parcours-decode-'))
  directories.push(directory)
  const pidFile = join(directory, 'pid'), script = join(directory, 'decoder.sh')
  writeFileSync(script, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`)
  chmodSync(script, 0o755)
  return { script, pidFile, input: join(directory, 'inventé.m4a') }
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const waitFor = async (check, tries = 200) => { for (let i = 0; i < tries && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10)); return check() }

describe('audio decoding deadline', () => {
  it.each([
    ['ffmpeg', (script) => ({ audioDecoder: { available: true, kind: 'ffmpeg' }, ffmpegPath: script })],
    ['afconvert', (script) => ({ audioDecoder: { available: true, kind: 'afconvert' }, afconvertPath: script })],
  ])('kills a hung %s decoder with SIGKILL and rejects', { timeout: 15_000 }, async (_name, options) => {
    const { script, pidFile, input } = hangingDecoder()
    const started = Date.now()
    const decoding = decodeAudioToFloat32(input, { ...options(script), decodeTimeoutMs: 4_000 })
    // The shell can take a moment to start here; the deadline is long enough for it to write its pid.
    expect(await waitFor(() => existsSync(pidFile), 400)).toBe(true)
    await expect(decoding).rejects.toThrow('音频转换超时')
    expect(Date.now() - started).toBeLessThan(10_000)
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(await waitFor(() => !alive(pid))).toBe(true)
  })
  it('frees the one-at-a-time transcription queue after a hung decode', async () => {
    const { script, input } = hangingDecoder()
    const model = { transcribe: async () => ({ text: 'Bonjour.', language: 'fr', segments: [{ text: 'Bonjour.', t0Ms: 0, t1Ms: 1_000 }], truncated: false }),
      variant: 'whisper-base', backend: 'metal', device: { kind: 'metal', name: 'MTL0', description: 'Apple GPU' } }
    const hung = transcribeAudioPath(input, 'whisper-large-v3-turbo-q5', { model,
      decodeAudio: (path) => decodeAudioToFloat32(path, { audioDecoder: { available: true, kind: 'ffmpeg' }, ffmpegPath: script, decodeTimeoutMs: 150 }) })
    const next = transcribeAudioPath('inventé', 'whisper-large-v3-turbo-q5', { model, decodeAudio: async () => ({ pcm: new Float32Array(16_000).fill(0.2), durationSeconds: 1 }) })
    await expect(hung).rejects.toThrow('音频转换超时')
    await expect(next).resolves.toMatchObject({ text: 'Bonjour.' })
  })
})
