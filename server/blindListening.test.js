import { describe, expect, it, vi } from 'vitest'
import { DAILY_BLIND_IDS, nextBlindListening, validateRfiPage } from './blindListening.mjs'

const episode = (id, publishedAt = '2026-10-22T12:00:00Z') => ({ id, title: id, publishedAt, pageUrl: `https://francaisfacile.rfi.fr/fr/${id}`, audioUrl: `https://audio.example/${id}.mp3`, duration: '03:00' })
const record = (sourceId, episodeId, at = '2026-10-22T12:00:00Z') => ({ sourceId, episodeId, at })
const options = () => ({ fetchFeed: vi.fn(async (source) => [episode(`${source.id}-new`)]), fetchTranscript: vi.fn().mockResolvedValue('Un texte officiel.') })

describe('blind listening selection', () => {
  it('starts with Mots, rotates all four programmes, and never chooses the long news for today', async () => {
    const records = []
    const fake = options()
    for (let index = 0; index < 5; index++) {
      const sourceId = DAILY_BLIND_IDS[index % 4]
      fake.fetchFeed.mockImplementation(async (source) => [episode(`${source.id}-${index}`)])
      const result = await nextBlindListening(records, undefined, fake)
      expect(result.source.id).toBe(sourceId)
      expect(result).not.toHaveProperty('transcript')
      records.push(record(sourceId, result.episode.id, `2026-10-${10 + index}T12:00:00Z`))
    }
  })
  it('takes the newest unpracticed episode even when the feed is unordered', async () => {
    const fake = options()
    fake.fetchFeed.mockResolvedValue([episode('old', '2026-10-01'), episode('practiced', '2026-10-23'), episode('new', '2026-10-22')])
    const result = await nextBlindListening([record('rfi-journal-facile', 'practiced')], undefined, fake)
    expect(result.episode.id).toBe('new')
    expect(result.source.id).toBe(DAILY_BLIND_IDS[0])
  })
  it('uses the most recently practiced short source, independently of record order or exam practice', async () => {
    const records = [record(DAILY_BLIND_IDS[1], 'one', '2026-10-22'), record(DAILY_BLIND_IDS[0], 'two', '2026-10-21'), record('rfi-journal-facile', 'three', '2026-10-23')]
    expect((await nextBlindListening(records, undefined, options())).source.id).toBe(DAILY_BLIND_IDS[2])
  })
  it('skips a failed feed, exhausted episodes and unavailable official text', async () => {
    const fake = options()
    fake.fetchFeed.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([episode('done')])
    fake.fetchTranscript.mockRejectedValueOnce(new Error('no official transcript'))
    const result = await nextBlindListening([record('future-source', 'done')], undefined, fake)
    expect(result.source.id).toBe(DAILY_BLIND_IDS[3])
    expect(fake.fetchFeed.mock.calls.map(([source]) => source.id)).toEqual(DAILY_BLIND_IDS)
    expect(fake.fetchTranscript).toHaveBeenCalledTimes(2)
  })
  it('returns a clear fallback after all short sources fail and only fetches the exam source when explicitly selected', async () => {
    const fake = options()
    fake.fetchFeed.mockRejectedValue(new Error('offline'))
    await expect(nextBlindListening([], undefined, fake)).rejects.toMatchObject({ statusCode: 503, message: 'RFI 暂时连不上，今天先精读。' })
    expect(fake.fetchFeed).toHaveBeenCalledTimes(4)
    const exam = options()
    expect((await nextBlindListening([], 'rfi-journal-facile', exam)).source).toMatchObject({ id: 'rfi-journal-facile', minutes: 10 })
    expect(exam.fetchFeed).toHaveBeenCalledOnce()
    await expect(nextBlindListening([], 'unknown', exam)).rejects.toThrow('没有这档')
  })
  it.each(['https://evil.example/a', 'http://francaisfacile.rfi.fr/a', 'https://francaisfacile.rfi.fr.evil.example/a', 'https://user@francaisfacile.rfi.fr/a', 'file:///tmp/a'])('rejects nonofficial URLs: %s', (url) => {
    expect(() => validateRfiPage(url)).toThrow()
  })
})
