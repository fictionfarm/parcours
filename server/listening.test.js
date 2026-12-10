import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractRfiTranscript, fetchRfiFeed, fetchRfiTranscript, parseRfiFeed } from './listening.mjs'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RFI listening source', () => {
  it('parses official podcast items and enclosure audio', () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><guid>episode-1</guid><title>Journal test</title><link>https://francaisfacile.rfi.fr/fr/podcasts/test</link><pubDate>Fri, 17 Jul 2026 12:00:00 GMT</pubDate><itunes:duration>10:00</itunes:duration><enclosure url="https://audio.audiomeans.fr/test.mp3" type="audio/mpeg" /></item></channel></rss>`
    expect(parseRfiFeed(xml)).toEqual([expect.objectContaining({ id: 'episode-1', title: 'Journal test', audioUrl: 'https://audio.audiomeans.fr/test.mp3', duration: '10:00' })])
  })

  it('extracts the official transcription without controls', () => {
    const html = `<main><section class="t-content__transcription"><h2>Transcription</h2><a href="x.pdf">Ouvrir le PDF</a><p>Bonjour à toutes et à tous. Voici le journal en français facile avec une première information suffisamment longue pour la dictée.</p></section></main>`
    const transcript = extractRfiTranscript(html, 'https://francaisfacile.rfi.fr/fr/podcasts/test')
    expect(transcript).toMatch(/^Bonjour à toutes/)
    expect(transcript).not.toContain('PDF')
  })

  it('decodes an entity the page encoded twice, and leaves ordinary text alone', () => {
    const html = `<section class="t-content__transcription"><p>C&#039;est 4&amp;nbsp;euros la galette. Tom &amp; Zerya vont au marché&amp;#8239;! On paie 3 &amp; 4 euros, et R&amp;D reste tel quel pour la dictée.</p></section>`
    const transcript = extractRfiTranscript(html, 'https://francaisfacile.rfi.fr/fr/podcasts/test')
    expect(transcript).toContain("C'est 4 euros la galette.")
    expect(transcript).toContain('Tom & Zerya vont au marché !')
    expect(transcript).toContain('3 & 4 euros, et R&D reste')
    expect(transcript).not.toMatch(/&(?:nbsp|#\d+);/u)
  })

  it('fetches the official feed and rejects an upstream error', async () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><guid>episode-network</guid><title>Journal réseau</title><link>https://francaisfacile.rfi.fr/fr/podcasts/network</link><enclosure url="https://audio.audiomeans.fr/network.mp3" /></item></channel></rss>`
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(xml, { status: 200 })).mockResolvedValueOnce(new Response('', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchRfiFeed()).resolves.toEqual([expect.objectContaining({ id: 'episode-network' })])
    await expect(fetchRfiFeed()).rejects.toThrow('503')
  })

  it('allows only official transcript pages and caches a verified extraction', async () => {
    await expect(fetchRfiTranscript('https://example.com/not-rfi')).rejects.toThrow('只支持 RFI')
    const html = `<section class="m-transcription"><h2>Transcription</h2><p>Bonjour à toutes et à tous. Voici une transcription officielle suffisamment longue pour construire un exercice de compréhension et vérifier le cache local.</p></section>`
    const fetchMock = vi.fn().mockResolvedValue(new Response(html, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const url = 'https://francaisfacile.rfi.fr/fr/podcasts/cache-test-020'
    await expect(fetchRfiTranscript(url)).resolves.toContain('Bonjour à toutes')
    await expect(fetchRfiTranscript(url)).resolves.toContain('cache local')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
