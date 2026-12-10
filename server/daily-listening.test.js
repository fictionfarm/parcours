import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DAILY_LISTENING_SOURCES, buildDailyListening, fetchApprovedFeed, readCachedFeed, selectDailyEpisode, writeCachedFeed } from './daily-listening.mjs'

const episodes = [
  { id: 'one', title: 'Un', duration: '00:03:00', audioUrl: 'https://audio.test/1.mp3', pageUrl: 'https://publisher.test/1' },
  { id: 'one', title: 'Duplicate', duration: '00:03:00', audioUrl: 'https://audio.test/1.mp3', pageUrl: 'https://publisher.test/1' },
  { id: 'trailer', title: 'Bande-annonce', duration: '00:00:30', audioUrl: 'https://audio.test/trailer.mp3', pageUrl: 'https://publisher.test/trailer' },
  { id: 'two', title: 'Deux', duration: '00:04:00', audioUrl: 'https://audio.test/2.mp3', pageUrl: 'https://publisher.test/2' },
]

describe('daily radio and podcast selection', () => {
  it('registers only the seven explicitly approved RFI sources', () => {
    expect(DAILY_LISTENING_SOURCES).toHaveLength(7)
    expect(DAILY_LISTENING_SOURCES.every((source) => source.approved && source.feedType === 'rss')).toBe(true)
    expect(DAILY_LISTENING_SOURCES.map((source) => source.id)).toEqual([
      'rfi-journal-facile', 'rfi-la-puce', 'rfi-un-mot', 'rfi-nouvelles-12-bis',
      'rfi-mots-actualite', 'rfi-voisins-12-bis', 'rfi-regards-droits',
    ])
  })

  it('is stable for a date, deduplicates publisher ids, and can remove trailers', () => {
    expect(selectDailyEpisode(episodes, '2026-07-19', 60)).toEqual(selectDailyEpisode(episodes, '2026-07-19', 60))
    expect(() => selectDailyEpisode(episodes.filter((item) => item.id === 'trailer'), '2026-07-19', 60)).toThrow(/没有可用/)
  })

  it('returns auditable source metadata selected from the approved registry', async () => {
    const result = await buildDailyListening('2026-07-19', { fetchFeed: async () => episodes, validateEpisode: async () => true })
    expect(result.source).toMatchObject({ feedType: 'rss', approved: true, transcriptSource: 'publisher-official' })
    expect(result.selection).toMatchObject({
      mode: 'approved-feed-daily', discoveredBy: 'user-approved-registry',
      deduplicatedBy: 'publisher-guid', fallbackUsed: false, cacheUsed: false, transcriptVerified: false,
    })
    expect(result.episode.transcriptAvailable).toBeUndefined()
    expect(result.selection.fallback).toMatch(/获批来源/)
  })

  it('falls back only to another approved source when the preferred feed fails', async () => {
    const sources = DAILY_LISTENING_SOURCES.slice(0, 2)
    const result = await buildDailyListening('2026-07-19', {
      sources,
      validateEpisode: async () => true,
      fetchFeed: async (source) => {
        if (source.id === sources[Math.abs(Math.floor(Date.parse('2026-07-19T00:00:00Z') / 86_400_000)) % sources.length].id) throw new Error('首选失败')
        return episodes
      },
    })
    expect(result.selection.fallbackUsed).toBe(true)
    expect(result.selection.attemptedSourceIds).toHaveLength(2)
    expect(sources.map((source) => source.id)).toContain(result.source.id)
  })

  it('does not block playable audio on an unavailable transcript page', async () => {
    const sources = DAILY_LISTENING_SOURCES.slice(0, 2)
    const preferredIndex = Math.abs(Math.floor(Date.parse('2026-07-19T00:00:00Z') / 86_400_000)) % sources.length
    const preferredId = sources[preferredIndex].id
    let transcriptChecks = 0
    const result = await buildDailyListening('2026-07-19', {
      sources,
      fetchFeed: async (source) => episodes.map((episode) => ({ ...episode, pageUrl: `https://publisher.test/${source.id}/${episode.id}` })),
      validateEpisode: async () => {
        transcriptChecks += 1
        throw new Error('官方转录页不可用')
      },
    })
    expect(result.source.id).toBe(preferredId)
    expect(result.selection).toMatchObject({ fallbackUsed: false, transcriptVerified: false })
    expect(transcriptChecks).toBe(0)
  })

  it('uses the last successful approved feed when the live source is offline', async () => {
    const [source] = DAILY_LISTENING_SOURCES
    const result = await buildDailyListening('2026-07-19', {
      sources: [source],
      fetchFeed: async () => { throw new Error('fetch failed') },
      readCachedFeed: async () => ({ cachedAt: '2026-07-18T00:00:00.000Z', episodes }),
    })
    expect(result.source.id).toBe(source.id)
    expect(result.selection).toMatchObject({ cacheUsed: true, fallbackUsed: false })
    expect(result.episode.audioUrl).toMatch(/^https:\/\/audio\.test\//)
  })

  it('persists only an approved feed and can read it back', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'parcours-listening-'))
    const [source] = DAILY_LISTENING_SOURCES
    try {
      await writeCachedFeed(source, episodes, directory)
      const cached = await readCachedFeed(source, directory)
      expect(cached?.episodes).toHaveLength(4)
      expect(cached?.episodes[0]).toMatchObject({ id: 'one', title: 'Un' })
      expect(cached?.cachedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  describe('online, then offline, through the real feed request and the on-disk cache', () => {
    const previousCache = process.env.PARCOURS_CACHE_DIR
    afterEach(() => {
      vi.unstubAllGlobals()
      if (previousCache === undefined) delete process.env.PARCOURS_CACHE_DIR; else process.env.PARCOURS_CACHE_DIR = previousCache
    })
    // An invented feed: two episodes today, a third one published the next day.
    const item = (id, title) => `<item><guid>${id}</guid><title>${title}</title><link>https://publisher.test/${id}</link><itunes:duration>00:04:00</itunes:duration><enclosure url="https://audio.test/${id}.mp3" type="audio/mpeg"/></item>`
    const feed = (...items) => `<?xml version="1.0"?><rss><channel><title>Inventé</title>${items.join('')}</channel></rss>`

    it('pulls new episodes while online and falls back to the saved ones offline', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'parcours-listening-'))
      process.env.PARCOURS_CACHE_DIR = directory
      const [source] = DAILY_LISTENING_SOURCES
      try {
        const fetch = vi.fn(async () => new Response(feed(item('ep-1', 'Premier'), item('ep-2', 'Deuxième')), { status: 200 }))
        vi.stubGlobal('fetch', fetch)
        const online = await buildDailyListening('2026-07-19', { sources: [source] })
        expect(fetch).toHaveBeenCalledWith(source.feedUrl, expect.anything())
        expect(online.selection).toMatchObject({ cacheUsed: false })
        expect((await readCachedFeed(source, join(directory, 'daily-listening')))?.episodes.map((episode) => episode.id)).toEqual(['ep-1', 'ep-2'])

        // A newer feed replaces the saved one while the network works.
        fetch.mockImplementation(async () => new Response(feed(item('ep-3', 'Troisième'), item('ep-1', 'Premier'), item('ep-2', 'Deuxième')), { status: 200 }))
        const refreshed = await buildDailyListening('2026-07-20', { sources: [source] })
        expect(refreshed.selection.cacheUsed).toBe(false)
        expect((await readCachedFeed(source, join(directory, 'daily-listening')))?.episodes.map((episode) => episode.id)).toEqual(['ep-3', 'ep-1', 'ep-2'])

        // Offline: the same day's pick comes from the saved list.
        fetch.mockImplementation(async () => { throw new TypeError('fetch failed') })
        const offline = await buildDailyListening('2026-07-20', { sources: [source] })
        expect(offline.selection).toMatchObject({ cacheUsed: true, fallbackUsed: false })
        expect(offline.episode.id).toBe(refreshed.episode.id)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    })

    it('says so when offline with nothing saved yet', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'parcours-listening-'))
      process.env.PARCOURS_CACHE_DIR = directory
      try {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
        await expect(buildDailyListening('2026-07-19', { sources: [DAILY_LISTENING_SOURCES[0]] })).rejects.toThrow(/本机还没有可用缓存.*网络连接失败/)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    })
  })

  it('rejects unapproved feed objects, invalid dates, and empty feeds', async () => {
    await expect(fetchApprovedFeed({ id: 'unknown', feedUrl: 'https://example.test/feed' })).rejects.toThrow(/批准登记表/)
    expect(() => selectDailyEpisode([], '2026-07-19')).toThrow(/没有可用/)
    expect(() => selectDailyEpisode(episodes, 'today')).toThrow(/日期无效/)
  })
})
