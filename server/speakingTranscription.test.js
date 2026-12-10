// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { transcribeSpeech } from './speaking.mjs'
import { transcribeWaveBuffer } from './transcription.mjs'
import { createProductionActions } from './exams/production-store.mjs'
import { silentWav } from '../scripts/phase10b2/fixture.mjs'
vi.mock('./transcription.mjs', () => ({ preferredInstalledModelId: () => 'whisper-fixture', transcribeWaveBuffer: vi.fn() }))
beforeEach(() => { vi.clearAllMocks() })
it.each([
  ['...', ''], ['…', ''], ['. . .', ''], ['  \n\t', ''], ['Sous-titrage MFP. ...', ''],
  ['... Sous-titrage MFP.', ''], ['Bonjour.', 'Bonjour.'], ['é', 'é'], ['123', '123'], ['你好', '你好'],
])('normalizes silence after removing credits in text and segments: %s', async (text, expected) => {
  vi.mocked(transcribeWaveBuffer).mockResolvedValue({ text, segments: [{ start: 0, end: 1, text }], modelId: 'whisper-fixture', audioSeconds: 1 })
  const result = await transcribeSpeech(Buffer.alloc(0))
  expect(result.text).toBe(expected)
  expect(result.segments.map((s) => s.text)).toEqual(expected ? [expected] : [])
  expect(result.modelId).toBe('whisper-fixture')
})
it('exam oral transcription reaches the same filter and does not persist punctuation-only speech', async () => {
  vi.mocked(transcribeWaveBuffer).mockResolvedValue({ text: '...', segments: [], modelId: 'whisper-fixture' })
  const wave = silentWav(); wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28)
  const save = vi.fn()
  const actions = createProductionActions({ context: async () => ({ started: { section: 'po' }, result: { submitted: true, recordings: ['take'] } }),
    recording: async () => wave, save, serial: (fn) => fn(), base: () => ({}) })
  await expect(actions.oralTranscribe({ activityId: 'fixture' })).rejects.toThrow('没有识别到可用的发言内容')
  expect(save).not.toHaveBeenCalled()
})
