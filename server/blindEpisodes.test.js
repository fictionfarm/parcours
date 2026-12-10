import { describe, expect, it } from 'vitest'
import { DAILY_BLIND_IDS, listBlindEpisodes, nextBlindListening } from './blindListening.mjs'

// Invented episodes; no feed is read.
const episode = (id, day) => ({ id, title: `Épisode ${id}`, audioUrl: `https://aod-fle.akamaized.net/${id}.mp3`, pageUrl: `https://francaisfacile.rfi.fr/fr/podcasts/x/${id}`, publishedAt: `2026-12-${day}T10:00:00Z`, duration: '00:03:00' })
const fetchFeed = async () => [episode('a', '01'), episode('c', '09'), episode('b', '05')]
const fetchTranscript = async () => 'Un texte inventé.'

describe('RFI 电台: a programme’s episodes', () => {
  it('lists them newest first and marks the practised ones', async () => {
    const list = await listBlindEpisodes([{ episodeId: 'b', sourceId: 'rfi-un-mot' }], 'rfi-un-mot', { fetchFeed })
    expect(list.map((item) => [item.id, item.practiced])).toEqual([['c', false], ['b', true], ['a', false]])
    await expect(listBlindEpisodes([], 'rfi-inconnu', { fetchFeed })).rejects.toThrow('没有这档盲听节目')
  })
  it('gives the newest unpractised episode, or the one chosen by hand even when practised', async () => {
    const records = [{ episodeId: 'c', sourceId: 'rfi-un-mot', at: '2026-12-09T12:00:00Z' }]
    expect((await nextBlindListening(records, 'rfi-un-mot', { fetchFeed, fetchTranscript, manual: true })).episode.id).toBe('b')
    expect((await nextBlindListening(records, 'rfi-un-mot', { fetchFeed, fetchTranscript, manual: true, episodeId: 'c' })).episode.id).toBe('c')
    await expect(nextBlindListening(records, 'rfi-un-mot', { fetchFeed, fetchTranscript, manual: true, episodeId: 'zz' })).rejects.toThrow('这一期')
  })
  it('starts the daily rotation with a programme that still publishes', () => {
    expect(DAILY_BLIND_IDS[0]).toBe('rfi-la-puce')
    expect(DAILY_BLIND_IDS.at(-1)).toBe('rfi-mots-actualite')
  })
})
