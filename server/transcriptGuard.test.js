// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { averageLogprob, compressionRatio, knownHallucination, screenTranscription, SAMPLE_RATE } from './transcriptGuard.mjs'
import { transcribeWaveBuffer, TranscriptionNoSpeechError } from './transcription.mjs'
import { transcribeSpeech } from './speaking.mjs'

const silence = (seconds) => new Float32Array(Math.round(seconds * SAMPLE_RATE))
const tone = (seconds, amplitude = 0.1) => Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => amplitude * Math.sin(2 * Math.PI * 220 * i / SAMPLE_RATE))
const tokens = (count, p) => Array.from({ length: count }, (_, i) => ({ text: ` w${i}`, id: i, p, t0Ms: 0, t1Ms: 0, segIndex: 0, wordIndex: i }))
const segment = (text, t0Ms, t1Ms, firstToken = 0, nTokens = 0) => ({ text, t0Ms, t1Ms, firstWord: 0, nWords: 0, firstToken, nTokens })

describe('screenTranscription', () => {
  it('drops known subtitle hallucinations over silence and music, keeps real speech', () => {
    const pcm = Float32Array.from([...silence(2), ...tone(2)])
    const result = screenTranscription({
      text: ' Sous-titres réalisés par la communauté d\'Amara.org Bonjour, je m\'appelle Nora.',
      segments: [segment(' Sous-titres réalisés par la communauté d\'Amara.org', 0, 2000, 0, 4), segment(' Bonjour, je m\'appelle Nora.', 2000, 4000, 4, 4)],
      tokens: [...tokens(4, 0.6), ...tokens(4, 0.9)],
    }, pcm)
    expect(result.text).toBe('Bonjour, je m\'appelle Nora.')
    expect(result.segments).toHaveLength(1)
    expect(result.screened).toEqual([expect.objectContaining({ reason: 'known-hallucination', t0Ms: 0, t1Ms: 2000 })])
  })

  it('drops text over silence even when the phrase is not in the list', () => {
    const result = screenTranscription({ text: 'Et voilà.', segments: [segment('Et voilà.', 0, 3000, 0, 3)], tokens: tokens(3, 0.8) }, silence(3))
    expect(result.text).toBe('')
    expect(result.screened[0].reason).toBe('no-speech-silence')
  })

  it('uses token log-probability on quiet audio and on very unsure output', () => {
    const quiet = tone(3, 0.008) // RMS ≈ 0.0057: quiet, not silent
    expect(screenTranscription({ text: 'Je pense.', segments: [segment('Je pense.', 0, 3000, 0, 3)], tokens: tokens(3, 0.2) }, quiet).screened[0].reason).toBe('no-speech-low-confidence')
    expect(screenTranscription({ text: 'Je pense.', segments: [segment('Je pense.', 0, 3000, 0, 3)], tokens: tokens(3, 0.9) }, quiet).text).toBe('Je pense.')
    // Loud music: energy says "sound", but the model is guessing.
    expect(screenTranscription({ text: 'La la la.', segments: [segment('La la la.', 0, 3000, 0, 3)], tokens: tokens(3, 0.05) }, tone(3)).screened[0].reason).toBe('low-confidence')
    // A hesitant learner on a normal microphone is kept.
    expect(screenTranscription({ text: 'Euh, je… voudrais.', segments: [segment('Euh, je… voudrais.', 0, 3000, 0, 3)], tokens: tokens(3, 0.3) }, tone(3)).text).toBe('Euh, je… voudrais.')
  })

  it('drops repetition loops by compression ratio', () => {
    const loop = 'merci merci merci merci merci merci merci merci merci merci merci merci'
    const result = screenTranscription({ text: loop, segments: [segment(loop, 0, 3000, 0, 3)], tokens: tokens(3, 0.9) }, tone(3))
    expect(result.screened[0].reason).toBe('repetitive')
    expect(compressionRatio(loop)).toBeGreaterThan(2.4)
    expect(compressionRatio('Je suis arrivée à Lyon hier soir avec ma sœur.')).toBeLessThan(2.4)
  })

  it('handles results without segments or tokens, and keeps a phrase the printed text contains', () => {
    expect(screenTranscription({ text: 'Merci d\'avoir regardé !' }, tone(2)).text).toBe('')
    expect(screenTranscription({ text: 'Merci d\'avoir regardé !' }, tone(2), { referenceText: 'Elle dit : « Merci d’avoir regardé ! »' }).text).toBe('Merci d\'avoir regardé !')
    expect(knownHallucination('Abonnez-vous à la chaîne.')).toBe(true)
    expect(knownHallucination('Merci de ton aide.')).toBe(false)
    expect(averageLogprob([{ text: '[_BEG_]', p: 0.01 }, { text: ' Oui', p: 1 }])).toBe(0)
    expect(averageLogprob([])).toBeUndefined()
    const untouched = { text: ' Oui.', segments: [segment(' Oui.', 0, 1000)], tokens: [] }
    expect(screenTranscription(untouched, tone(1))).toEqual({ ...untouched, screened: [] })
  })
})

function wave(pcm) {
  const buffer = Buffer.alloc(44 + pcm.length * 4)
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + pcm.length * 4, 4); buffer.write('WAVE', 8); buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(3, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(SAMPLE_RATE, 24)
  buffer.writeUInt32LE(SAMPLE_RATE * 4, 28); buffer.writeUInt16LE(4, 32); buffer.writeUInt16LE(32, 34); buffer.write('data', 36); buffer.writeUInt32LE(pcm.length * 4, 40)
  pcm.forEach((value, i) => buffer.writeFloatLE(value, 44 + i * 4))
  return buffer
}

describe('no speech end to end (fake model)', () => {
  const hallucinating = { device: null, transcribe: async () => ({ text: ' Merci d\'avoir regardé cette vidéo.', segments: [segment(' Merci d\'avoir regardé cette vidéo.', 0, 2500, 0, 3)], tokens: tokens(3, 0.7) }) }

  it('reports no speech instead of invented text', async () => {
    await expect(transcribeWaveBuffer(wave(silence(3)), 'whisper-large-v3-turbo-q5', { model: hallucinating })).rejects.toBeInstanceOf(TranscriptionNoSpeechError)
    await expect(transcribeSpeech(wave(silence(3)), { modelId: 'whisper-large-v3-turbo-q5', model: hallucinating }))
      .resolves.toMatchObject({ text: '', segments: [], noSpeech: true })
  })

  it('still returns real speech', async () => {
    const speaking = { device: null, transcribe: async () => ({ text: ' Je voudrais un café.', segments: [segment(' Je voudrais un café.', 0, 2500, 0, 4)], tokens: tokens(4, 0.9) }) }
    const result = await transcribeSpeech(wave(tone(3)), { modelId: 'whisper-large-v3-turbo-q5', model: speaking })
    expect(result).toMatchObject({ text: 'Je voudrais un café.' })
    expect(result.noSpeech).toBeUndefined()
  })
})
