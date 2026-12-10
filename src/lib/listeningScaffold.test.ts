import { describe, expect, it } from 'vitest'
import { buildListeningSegments, buildTimedListeningSegments, paginateListeningTranscript, segmentHint } from '@/lib/listeningScaffold'

describe('listening scaffold', () => {
  it('keeps transcript sentence boundaries and never cuts a word', () => {
    const first = 'Cette première phrase doit rester entière.'
    const second = 'Cette deuxième phrase passe sur la page suivante.'
    expect(paginateListeningTranscript(`${first} ${second}`, Math.max(first.length, second.length) + 1)).toEqual([first, second])

    const longSentence = 'anticonstitutionnellement un deux trois quatre cinq six sept huit neuf dix.'
    const pages = paginateListeningTranscript(longSentence, 18)
    expect(pages.join(' ')).toBe(longSentence)
    expect(pages).toContain('anticonstitutionnellement')
    expect(pages.every((page) => page.length <= 18 || !page.includes(' '))).toBe(true)
  })

  it('turns a long transcript into bounded microdictation segments', () => {
    const transcript = 'Bonjour à toutes et à tous. Voici les informations de ce matin. La circulation reste difficile autour de Paris et plusieurs trains sont retardés. Les voyageurs doivent vérifier leur trajet avant le départ.'
    const segments = buildListeningSegments(transcript, 12)
    expect(segments.length).toBeGreaterThan(1)
    expect(segments.every((segment) => segment.wordCount <= 12)).toBe(true)
    expect(segments.at(-1)?.endRatio).toBe(1)
    expect(segments.every((segment) => segment.alignment === 'estimated')).toBe(true)
  })

  it('keeps natural sentence boundaries instead of merging short sentences', () => {
    const segments = buildListeningSegments('Bonjour et bienvenue. Aujourd’hui nous parlons de la culture.')
    expect(segments.map((segment) => segment.text)).toEqual([
      'Bonjour et bienvenue.',
      'Aujourd’hui nous parlons de la culture.',
    ])
  })

  it('offers bounded hints instead of revealing the answer', () => {
    expect(segmentHint(buildListeningSegments('La circulation reste particulièrement difficile aujourd’hui.', 12)[0])).toMatch(/词.*首字母/)
  })

  it('uses verified timestamps only when they still match the confirmed transcript', () => {
    const json = JSON.stringify([
      { text: 'Bonjour à toutes et à tous.', t0Ms: 500, t1Ms: 3_000 },
      { text: 'Voici les informations de ce matin.', t0Ms: 3_000, t1Ms: 6_000 },
    ])
    const timed = buildTimedListeningSegments(json, 'Bonjour à toutes et à tous. Voici les informations de ce matin.', 4)
    expect(timed).toHaveLength(2)
    expect(timed.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds])).toEqual([[0.5, 3], [3, 6]])
    expect(timed.every((segment) => segment.alignment === 'timed')).toBe(true)
    expect(timed[0]).toMatchObject({ startSeconds: 0.5 })
    expect(timed.at(-1)?.endSeconds).toBe(6)
    expect(buildTimedListeningSegments(json, 'Le texte a été corrigé.', 4)).toEqual([])
    expect(buildTimedListeningSegments('invalid', 'Bonjour', 4)).toEqual([])
  })

  it('splits one overlong sentence and handles empty or very short hints', () => {
    const segments = buildListeningSegments('un deux trois quatre cinq six sept huit neuf dix.', 4)
    expect(segments.map((segment) => segment.wordCount)).toEqual([4, 4, 2])
    expect(buildListeningSegments('', 4)).toEqual([])
    expect(segmentHint({ index: 0, text: 'un mot', wordCount: 2, startRatio: 0, endRatio: 1, alignment: 'estimated' })).toBe('2 词')
  })
})
