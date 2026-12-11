import { afterEach, expect, it, vi } from 'vitest'
import { frenchSpeech } from '../api'
import { cachedSpeech, clearSpeechCache } from './speechCache'

afterEach(() => { vi.restoreAllMocks(); clearSpeechCache() })
const reply = () => Promise.resolve(new Response(new Blob(['RIFF']), { status: 200 }))
const bodies = (calls: unknown[][]) => calls.map((call) => JSON.parse((call[1] as { body: string }).body) as unknown)

it('marks clicked read-aloud as on demand, and leaves automatic reading unmarked', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(reply)
  await cachedSpeech('Une phrase inventée.')
  await frenchSpeech('Une autre phrase.', 0.75)
  expect(bodies(fetch.mock.calls)).toEqual([{ text: 'Une phrase inventée.', speed: 1, onDemand: true }, { text: 'Une autre phrase.', speed: 0.75 }])
})

it('asks again after the read-aloud service changes', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(reply)
  await cachedSpeech('Bonjour.')
  await cachedSpeech('Bonjour.')
  expect(fetch).toHaveBeenCalledOnce()
  clearSpeechCache()
  await cachedSpeech('Bonjour.')
  expect(fetch).toHaveBeenCalledTimes(2)
})
