// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { decodeSpeechWave, encodeWave, speechStatus, synthesizeFrench } from './speech.mjs'

describe('local French speech service', () => {
  it('encodes mono 16-bit PCM as a valid WAVE file', () => {
    const wave = encodeWave(new Float32Array([-1, 0, 1]), 22_050)
    expect(wave.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wave.subarray(8, 12).toString('ascii')).toBe('WAVE')
    expect(wave.readUInt32LE(24)).toBe(22_050)
    expect(wave.readUInt16LE(34)).toBe(16)
    expect(wave.length).toBe(50)
  })

  it('reports the bundled female voice and rejects unsafe requests before inference', () => {
    expect(speechStatus()).toMatchObject({
      voice: { id: 'qwen3-tts-1.7b-fr-8bit', language: 'fr-FR', gender: 'female', sampleRate: 24000 },
    })
    expect(() => synthesizeFrench('')).toThrow(/不能为空/)
    expect(() => synthesizeFrench('bonjour', 2)).toThrow(/0.7 到 1.3/)
    expect(() => synthesizeFrench('x'.repeat(501))).toThrow(/500/)
  })

  it('rejects truncated, empty or wrong-format worker audio before serving it', () => {
    const valid = encodeWave(new Float32Array(2400).fill(0.1), 24000)
    expect(decodeSpeechWave(valid.toString('base64'))).toMatchObject({ sampleRate: 24000, durationSeconds: 0.1 })
    for (const broken of [valid.subarray(0, valid.length - 2), encodeWave(new Float32Array(2400), 22050), Buffer.from('bad')]) {
      expect(() => decodeSpeechWave(broken.toString('base64'))).toThrow(/音频/)
    }
    expect(() => decodeSpeechWave(undefined)).toThrow(/音频/)
    expect(() => decodeSpeechWave('invalid!')).toThrow(/音频/)
  })
})
